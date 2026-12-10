/**
 * Admin action history (RF17, SPEC.md 7, ACCEPTANCE 3).
 *
 * One paginated page of `admin_actions` at a time, newest first: who
 * (admin id), what (action, badged by family), target (type + short id,
 * with the team/question/content name when the audit details carry
 * one) and when. The adapter predicates stay PostgREST-expressible —
 * exact action, an action-prefix like-filter for the T18 content
 * families (`create_*` / `update_*` / `delete_*`), admin id and a
 * `created_at` range — while the free-text search filters the loaded
 * page client-side over sanitized fields only. Pagination asks the
 * adapter for one extra row so "there is a next page" is known without
 * a count query; the extra row is never rendered.
 *
 * Details render through an explicit allowlist
 * (`sanitizeHistoryDetails`): only known scalar keys are shown, and any
 * key that smells like a secret is dropped even then, so a details
 * payload that somehow contained a join code, password or token could
 * never reach the DOM. (The SQL writers never store those values —
 * T13/T18 — but the screen does not rely on that.)
 *
 * Load pattern copies RF14/RF16: silent/forced loads with a last-good
 * reading kept on screen, dual aria-live (visible status line +
 * screen-reader live region), skeleton/empty/error states.
 *
 * RF12 realtime: debounced hints on `admin:overview` call the
 * `refetchHistorySilent` hook on the mount container (audit rows are
 * not a realtime table; the underlying review/unlock/reset/team changes
 * hint on overview, and the refetch re-reads `admin_actions`). The 30s
 * interval + focus fallback always runs alongside realtime. History has
 * no dialogs, so refetches are unguarded by modal state; expanded detail
 * rows are remembered and re-opened after a refetch.
 */
import { admin, realtime } from '../lib/api/index.js'
import { ADMIN_OVERVIEW_CHANNEL, wireRealtimeRefetch } from '../lib/api/realtime.js'
import { createBadge } from '../components/badge.js'
import { createButton } from '../components/button.js'
import { createIcon } from '../components/icon.js'
import { createInput } from '../components/input.js'
import { createSkeleton } from '../components/skeleton.js'
import { createTable } from '../components/table.js'

/** Fallback period; realtime (RF12) makes updates instant alongside it. */
export const HISTORY_REFRESH_MS = 30_000

/** Rows per page; the adapter is asked for one extra to detect a next page. */
export const HISTORY_PAGE_SIZE = 25

let historySequence = 0

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.setAttribute('class', className)
  if (text != null) node.textContent = String(text)
  return node
}

/* ------------------------------------------------------------------ */
/* Action families and badges                                          */
/* ------------------------------------------------------------------ */

/** Exact actions the family filter passes to the adapter as `action`. */
const EXACT_ACTIONS = new Set([
  'review_submission',
  'set_section_unlock',
  'reset_question',
  'team_reset',
  'rotate_join_code',
  'set_config',
])

/** Family filter options: exact actions plus the T18 content prefixes. */
export const HISTORY_FILTER_OPTIONS = [
  ['all', 'All actions'],
  ['review_submission', 'Reviews'],
  ['set_section_unlock', 'Section unlocks & locks'],
  ['reset_question', 'Question resets'],
  ['team_reset', 'Credential resets'],
  ['rotate_join_code', 'Join code rotations'],
  ['set_config', 'Config changes'],
  ['create_', 'Content created'],
  ['update_', 'Content updated'],
  ['delete_', 'Content deleted'],
]

/** Coarse family for an audit action name (badge + filter grouping). */
export function historyActionFamily(action) {
  const name = String(action ?? '').trim().toLowerCase()
  if (name.startsWith('review_')) return 'review'
  if (name === 'set_section_unlock') return 'section_unlock'
  if (name === 'team_reset') return 'team_reset'
  if (name.startsWith('reset_')) return 'reset'
  if (name === 'rotate_join_code') return 'rotate_join_code'
  if (name === 'set_config') return 'set_config'
  if (name.startsWith('create_')) return 'create'
  if (name.startsWith('update_')) return 'update'
  if (name.startsWith('delete_')) return 'delete'
  return 'other'
}

function humanizeKey(key) {
  const words = String(key ?? '')
    .split('_')
    .filter(Boolean)
    .join(' ')
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Admin action'
}

/**
 * Badge descriptor for one audit row. Statuses stay inside the shared
 * badge set (open/locked/solved/pending/failed); the label names the
 * family, and content families name the singular target
 * (`update_story_page` -> "Story page updated").
 */
export function describeHistoryAction(row) {
  const action = String(row?.action ?? '').trim()
  const family = historyActionFamily(action)
  const details = row?.details && typeof row.details === 'object' ? row.details : {}

  switch (family) {
    case 'review':
      return { family, status: 'pending', label: 'Review submission' }
    case 'section_unlock':
      if (details.unlocked === false) return { family, status: 'locked', label: 'Section locked' }
      if (details.unlocked === true) return { family, status: 'solved', label: 'Section unlocked' }
      return { family, status: 'open', label: 'Section unlock' }
    case 'reset':
      return { family, status: 'pending', label: action === 'reset_question' ? 'Question reset' : humanizeKey(action) }
    case 'rotate_join_code':
      return { family, status: 'pending', label: 'Join code rotated' }
    case 'set_config':
      return { family, status: 'open', label: 'Config updated' }
    case 'team_reset':
      return { family, status: 'locked', label: 'Team reset' }
    case 'create':
    case 'update':
    case 'delete': {
      const verb = family === 'create' ? 'created' : family === 'update' ? 'updated' : 'deleted'
      const status = family === 'create' ? 'solved' : family === 'update' ? 'pending' : 'failed'
      const target = humanizeKey(action.slice(family.length + 1))
      return { family, status, label: `${target} ${verb}` }
    }
    default:
      return { family, status: 'open', label: action ? humanizeKey(action) : 'Admin action' }
  }
}

/* ------------------------------------------------------------------ */
/* Details allowlist (never render a secret, even if one sneaked in)   */
/* ------------------------------------------------------------------ */

/**
 * Detail keys the screen may show. Everything the SQL audit writers
 * record (T13 RPCs, the `admin-team-reset` Edge Function, T18 content
 * triggers) is here; anything else — and any non-scalar value — is
 * dropped. `value` (the `set_config` payload) is only allowed for
 * `set_config` rows whose target is not a secret-bearing key.
 */
export const HISTORY_DETAIL_ALLOWLIST = [
  'decision',
  'kind',
  'note',
  'review_note',
  'team_id',
  'question_id',
  'section_id',
  'story_page_id',
  'parent_id',
  'submission_id',
  'unlocked',
  'points_awarded',
  'progress_status',
  'pointing_status',
  'rejected_submissions',
  'password_reset',
  'sessions_revoked',
  'rotated',
  'slug',
  'title',
  'team_name',
  'display_name',
  'question_title',
  'sort_order',
  'progression',
  'is_active',
  'previous_is_active',
  'check_mode',
  'requires_answer',
  'has_pointing_task',
  'pointing_bonus',
  'url',
  'alt',
]

const SENSITIVE_KEY = /password|passwd|secret|token|join.?code|access.?key|api.?key|authorization|cookie|credential|hash|answer|auth/i

/**
 * Allowlisted keys the sensitive-key denylist would otherwise catch:
 * `password_reset` is the SQL boolean recording that a reset happened
 * (the `team_reset` details), never a password value.
 */
const SENSITIVE_EXCEPTIONS = new Set(['password_reset'])

function formatDetailValue(value) {
  if (value == null) return '—'
  return String(value)
}

/**
 * Sanitized `[key, formattedValue]` entries for one row's details, in
 * allowlist order. Only scalar values survive; denylisted keys are
 * dropped even if a future allowlist entry matched them.
 * @param {object|null|undefined} details
 * @param {{action?: string|null, targetId?: string|null}} [context]
 * @returns {Array<[string, string]>}
 */
export function sanitizeHistoryDetails(details, context = {}) {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return []
  const action = String(context.action ?? '')
  const targetId = String(context.targetId ?? '').toLowerCase()
  const allowValue =
    action === 'set_config' &&
    !/join_code|hash|password|secret|token/.test(targetId)

  const entries = []
  for (const key of HISTORY_DETAIL_ALLOWLIST) {
    if (!(key in details)) continue
    if (SENSITIVE_KEY.test(key) && !SENSITIVE_EXCEPTIONS.has(key)) continue
    const value = details[key]
    if (value != null && !['string', 'number', 'boolean'].includes(typeof value)) continue
    entries.push([key, formatDetailValue(value)])
  }
  if (allowValue && 'value' in details && !SENSITIVE_KEY.test('value')) {
    const value = details.value
    if (value == null || ['string', 'number', 'boolean'].includes(typeof value)) {
      entries.push(['value', formatDetailValue(value)])
    }
  }
  return entries
}

/* ------------------------------------------------------------------ */
/* Row accessors (snake_case contract, camelCase tolerated)            */
/* ------------------------------------------------------------------ */

function rowIdOf(row) {
  return row?.id == null ? '' : String(row.id)
}

function adminIdOf(row) {
  const value = row?.admin_id ?? row?.adminId ?? null
  return value == null || value === '' ? null : String(value)
}

/** Short display id: long ids keep an 8-char head so UUIDs stay scannable. */
export function shortHistoryId(value) {
  if (value == null || value === '') return ''
  const text = String(value)
  return text.length > 18 ? `${text.slice(0, 8)}…` : text
}

function adminLabelOf(row) {
  const details = row?.details && typeof row.details === 'object' ? row.details : {}
  const named = details.admin_name ?? details.admin_display_name ?? null
  if (named) return String(named)
  return shortHistoryId(adminIdOf(row)) || 'Unknown admin'
}

function targetNameOf(row) {
  const details = row?.details && typeof row.details === 'object' ? row.details : {}
  const family = historyActionFamily(row?.action)
  const teamName = details.team_name ?? details.display_name ?? details.team_display_name ?? null
  const questionName = details.question_title ?? details.questionTitle ?? null
  if (teamName) return String(teamName)
  if (questionName) return String(questionName)
  if (details.title && ['create', 'update', 'delete'].includes(family)) {
    return String(details.title)
  }
  return null
}

function formatHistoryTime(value) {
  if (value == null || value === '') return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  try {
    return new Intl.DateTimeFormat(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date)
  } catch {
    return String(value)
  }
}

/** Lowercase haystack for the client-side search (sanitized fields only). */
function searchTextOf(row) {
  const parts = [
    row?.action ?? '',
    historyActionFamily(row?.action),
    adminIdOf(row) ?? '',
    adminLabelOf(row),
    row?.target_type ?? '',
    row?.target_id ?? '',
    targetNameOf(row) ?? '',
    row?.created_at ?? '',
    ...sanitizeHistoryDetails(row?.details, {
      action: row?.action,
      targetId: row?.target_id,
    }).flatMap(([key, value]) => [key, value]),
  ]
  return parts.join(' ').toLowerCase()
}

/* ------------------------------------------------------------------ */
/* Screen                                                              */
/* ------------------------------------------------------------------ */

export function renderHistory(container) {
  let disposed = false
  let loadVersion = 0
  let inFlight = null
  let hasLoaded = false
  let loading = false
  let rows = []
  let page = 1
  let loadedPage = 1
  let hasNext = false
  const filterState = { family: 'all', query: '', from: '', to: '' }
  const expandedIds = new Set()

  container.replaceChildren()

  const section = el('section', 'admin-history')
  section.setAttribute('data-admin-history', '')
  section.setAttribute('aria-busy', 'false')
  container.append(section)

  const live = el('p', 'sr-only')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('data-history-live', '')

  const head = el('div', 'admin-history__head')
  const headings = el('div', 'admin-history__headings')
  headings.append(el('p', 'admin-history__eyebrow', 'Control Room'))
  const heading = el('h1', 'admin-history__title', 'History')
  heading.setAttribute('tabindex', '-1')
  headings.append(heading)
  headings.append(
    el(
      'p',
      'admin-history__lead',
      'A log of every admin action: who did what, to which target, and when. Newest first.',
    ),
  )
  head.append(headings)

  const refreshButton = createButton({
    label: 'Refresh',
    variant: 'secondary',
    attrs: { 'data-action': 'refresh-history' },
    onClick: () => { void load() },
  })
  const headActions = el('div', 'admin-history__actions')
  headActions.append(refreshButton)
  head.append(headActions)

  const status = el('p', 'admin-history__status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('data-history-status', '')
  status.hidden = true

  /* Filters: action family (server predicate), free-text search
     (client-side over the loaded page) and a from/to day range
     (server range). Any server-side change resets to page 1. */
  historySequence += 1
  const familySelectId = `admin-history-family-${historySequence}`
  const familyField = el('div', 'admin-history__family-field')
  const familyLabel = el('label', 'admin-history__family-label', 'Action')
  familyLabel.setAttribute('for', familySelectId)
  const familySelect = el('select', 'admin-history__family-select')
  familySelect.setAttribute('id', familySelectId)
  familySelect.setAttribute('name', 'historyAction')
  familySelect.setAttribute('data-history-action-filter', '')
  familySelect.setAttribute('aria-label', 'Filter by action')
  for (const [value, label] of HISTORY_FILTER_OPTIONS) {
    const option = el('option', null, label)
    option.setAttribute('value', value)
    familySelect.append(option)
  }
  familyField.append(familyLabel, familySelect)

  const searchField = createInput({
    label: 'Search history',
    name: 'historySearch',
    type: 'search',
    placeholder: 'Action, target or admin',
    className: 'admin-history__search-field',
    attrs: { 'data-history-search': '' },
  })
  const searchInput = searchField.input

  const fromField = createInput({
    label: 'From',
    name: 'historyFrom',
    type: 'date',
    className: 'admin-history__date-field',
    attrs: { 'data-history-from': '' },
  })
  const fromInput = fromField.input

  const toField = createInput({
    label: 'To',
    name: 'historyTo',
    type: 'date',
    className: 'admin-history__date-field',
    attrs: { 'data-history-to': '' },
  })
  const toInput = toField.input

  const clearFiltersButton = createButton({
    label: 'Clear filters',
    variant: 'secondary',
    className: 'admin-history__clear',
    attrs: { 'data-action': 'clear-history-filters' },
    onClick: () => clearFilters(),
  })

  const count = el('p', 'admin-history__count')
  count.setAttribute('data-history-count', '')

  const filters = el('div', 'admin-history__filters')
  filters.setAttribute('data-history-filters', '')
  filters.append(familyField, searchField, fromField, toField, clearFiltersButton, count)

  const body = el('div', 'admin-history__body')
  body.setAttribute('data-history-body', '')

  const pagination = el('nav', 'admin-history__pagination')
  pagination.setAttribute('aria-label', 'History pages')
  pagination.setAttribute('data-history-pagination', '')
  const prevButton = createButton({
    label: 'Previous',
    variant: 'secondary',
    ariaLabel: 'Previous page',
    attrs: { 'data-action': 'history-prev-page' },
    onClick: () => {
      if (disposed || loading || page <= 1) return
      page -= 1
      void load()
    },
  })
  const pageReadout = el('p', 'admin-history__page', 'Page 1')
  pageReadout.setAttribute('data-history-page', '')
  const nextButton = createButton({
    label: 'Next',
    variant: 'secondary',
    ariaLabel: 'Next page',
    attrs: { 'data-action': 'history-next-page' },
    onClick: () => {
      if (disposed || loading || !hasNext) return
      page += 1
      void load()
    },
  })
  pagination.append(prevButton, pageReadout, nextButton)

  section.append(live, head, status, filters, body, pagination)

  function setLive(message) {
    live.textContent = message || ''
  }

  function setStatus(message, { error = false } = {}) {
    status.textContent = message || ''
    status.hidden = !message
    status.classList.toggle('is-error', error)
  }

  function updatePagination() {
    pageReadout.textContent = `Page ${page}`
    prevButton.disabled = loading || page <= 1
    nextButton.disabled = loading || !hasNext
  }

  function setBusyLoad(next) {
    loading = next
    refreshButton.disabled = next
    refreshButton.textContent = next ? 'Refreshing…' : 'Refresh'
    section.setAttribute('aria-busy', String(next))
    updatePagination()
  }

  /** Adapter params for the current page + server-side filters. */
  function adapterParams() {
    const params = {
      limit: HISTORY_PAGE_SIZE + 1,
      offset: (page - 1) * HISTORY_PAGE_SIZE,
    }
    if (filterState.family !== 'all') {
      if (EXACT_ACTIONS.has(filterState.family)) params.action = filterState.family
      else params.actionPrefix = filterState.family
    }
    if (filterState.from) params.from = `${filterState.from}T00:00:00.000Z`
    if (filterState.to) params.to = `${filterState.to}T23:59:59.999Z`
    return params
  }

  function hasActiveFilters() {
    return (
      filterState.family !== 'all' ||
      filterState.query.trim() !== '' ||
      filterState.from !== '' ||
      filterState.to !== ''
    )
  }

  /** Client-side text search over the loaded page (sanitized fields). */
  function filteredRows() {
    const query = filterState.query.trim().toLowerCase()
    if (!query) return rows
    return rows.filter((row) => searchTextOf(row).includes(query))
  }

  function actionWord(total) {
    return total === 1 ? 'action' : 'actions'
  }

  function updateCount(shown) {
    if (!hasLoaded) {
      count.textContent = ''
      return
    }
    const query = filterState.query.trim()
    count.textContent = query
      ? `Showing ${shown} of ${rows.length} on this page`
      : `${rows.length} ${actionWord(rows.length)}`
  }

  function clearFilters() {
    if (disposed) return
    filterState.family = 'all'
    filterState.query = ''
    filterState.from = ''
    filterState.to = ''
    familySelect.value = 'all'
    searchInput.value = ''
    fromInput.value = ''
    toInput.value = ''
    page = 1
    void load({ force: true })
    try { familySelect.focus() } catch { /* detached control */ }
  }

  function whenCell(row) {
    const raw = row?.created_at ?? row?.createdAt ?? null
    const cell = el('time', 'admin-history__when')
    if (raw == null || raw === '') {
      cell.textContent = '—'
      return cell
    }
    cell.setAttribute('datetime', String(raw))
    cell.textContent = formatHistoryTime(raw) ?? '—'
    return cell
  }

  function adminCell(row) {
    const cell = el('span', 'admin-history__admin')
    cell.setAttribute('data-history-admin', adminIdOf(row) ?? '')
    cell.textContent = adminLabelOf(row)
    return cell
  }

  function actionCell(row) {
    const described = describeHistoryAction(row)
    const wrap = el('span', 'admin-history__action')
    wrap.setAttribute('data-history-action', String(row?.action ?? ''))
    wrap.setAttribute('data-history-family', described.family)
    wrap.append(createBadge({ status: described.status, label: described.label }))
    if (row?.action) {
      wrap.append(el('span', 'admin-history__action-raw', String(row.action)))
    }
    return wrap
  }

  function targetCell(row) {
    const wrap = el('span', 'admin-history__target')
    const type = row?.target_type == null || row.target_type === '' ? null : String(row.target_type)
    const id = row?.target_id == null || row.target_id === '' ? null : String(row.target_id)
    const shortId = shortHistoryId(id)
    const name = targetNameOf(row)
    const secondary = type && shortId ? `${type} · ${shortId}` : type || shortId || null
    if (name) {
      wrap.append(el('span', 'admin-history__target-name', name))
      if (secondary) wrap.append(el('span', 'admin-history__target-id', secondary))
    } else {
      wrap.append(el('span', 'admin-history__target-name', secondary ?? '—'))
    }
    if (id) wrap.setAttribute('title', id)
    return wrap
  }

  function detailsCell(row) {
    const entries = sanitizeHistoryDetails(row?.details, {
      action: row?.action,
      targetId: row?.target_id,
    })
    if (entries.length === 0) {
      const empty = el('span', 'admin-history__details-empty', '—')
      empty.setAttribute('data-history-details-empty', '')
      return empty
    }

    const detailsEl = el('details', 'admin-history__details')
    detailsEl.setAttribute('data-history-details', '')
    const id = rowIdOf(row)
    if (id) detailsEl.setAttribute('data-history-details-id', id)
    if (id && expandedIds.has(id)) detailsEl.open = true
    detailsEl.addEventListener('toggle', () => {
      if (!id) return
      if (detailsEl.open) expandedIds.add(id)
      else expandedIds.delete(id)
    })

    const summary = el('summary', 'admin-history__details-summary', 'Details')
    summary.setAttribute('data-history-details-summary', '')
    detailsEl.append(summary)

    const list = el('dl', 'admin-history__details-list')
    for (const [key, value] of entries) {
      list.append(el('dt', 'admin-history__detail-key', humanizeKey(key)))
      const dd = el('dd', 'admin-history__detail-value', value)
      dd.setAttribute('data-history-detail-key', key)
      list.append(dd)
    }
    detailsEl.append(list)
    return detailsEl
  }

  function renderLoading() {
    body.replaceChildren()
    const wrap = el('div', 'admin-history__loading')
    wrap.setAttribute('data-history-loading', '')
    wrap.setAttribute('aria-busy', 'true')
    const label = el('p', 'admin-history__loading-label', 'Acquiring signal…')
    label.setAttribute('role', 'status')
    wrap.append(
      label,
      createSkeleton({
        lines: 3,
        count: 3,
        label: 'Loading history',
        className: 'admin-history__skeleton',
      }),
    )
    body.append(wrap)
    updateCount(0)
    setLive('Loading history…')
  }

  function renderError() {
    body.replaceChildren()
    const panel = el('article', 'hth-panel admin-history__error')
    panel.setAttribute('data-history-error', '')
    const glyph = el('span', 'admin-history__error-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('info'))
    panel.append(glyph, el('h2', 'admin-history__error-title', 'Signal lost'))
    panel.append(
      el('p', 'admin-history__error-body', 'Signal lost. Check your connection and retry.'),
    )
    const row = el('div', 'admin-history__error-actions')
    row.append(createButton({
      label: 'Retry',
      variant: 'primary',
      attrs: { 'data-action': 'retry-history' },
      onClick: () => { void load() },
    }))
    panel.append(row)
    body.append(panel)
    setStatus('Could not load the history. Check your connection and retry.', { error: true })
    setLive('Signal lost. Check your connection and retry.')
  }

  function renderEmpty() {
    body.replaceChildren()
    const panel = el('article', 'hth-panel admin-history__empty')
    panel.setAttribute('data-history-empty', '')
    const glyph = el('span', 'admin-history__empty-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('star'))
    panel.append(glyph)
    panel.append(el('p', 'admin-history__empty-message', 'No admin actions recorded yet.'))
    panel.append(
      el(
        'p',
        'admin-history__empty-hint',
        'Reviews, unlocks, resets and content changes will appear here as organizers act.',
      ),
    )
    body.append(panel)
    updateCount(0)
  }

  function renderFilteredEmpty() {
    body.replaceChildren()
    const panel = el('article', 'hth-panel admin-history__filtered-empty')
    panel.setAttribute('data-history-filtered-empty', '')
    const glyph = el('span', 'admin-history__empty-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('star'))
    panel.append(glyph)
    panel.append(el('p', 'admin-history__empty-message', 'No admin actions match these filters.'))
    panel.append(
      el('p', 'admin-history__empty-hint', 'Try a different action or date range, or clear the filters.'),
    )
    const row = el('div', 'admin-history__error-actions')
    row.append(createButton({
      label: 'Clear filters',
      variant: 'secondary',
      attrs: { 'data-action': 'clear-history-filters-empty' },
      onClick: () => clearFilters(),
    }))
    panel.append(row)
    body.append(panel)
  }

  function renderList() {
    if (rows.length === 0) {
      updateCount(0)
      if (hasActiveFilters()) renderFilteredEmpty()
      else renderEmpty()
      return
    }
    const shown = filteredRows()
    updateCount(shown.length)
    if (shown.length === 0) {
      renderFilteredEmpty()
      return
    }

    body.replaceChildren()
    body.append(createTable({
      caption: 'Admin actions — newest first',
      className: 'admin-history__table',
      columns: [
        { key: 'created_at', label: 'When', render: (row) => whenCell(row) },
        { key: 'admin_id', label: 'Admin', render: (row) => adminCell(row) },
        { key: 'action', label: 'Action', render: (row) => actionCell(row) },
        { key: 'target', label: 'Target', render: (row) => targetCell(row) },
        { key: 'details', label: 'Details', render: (row) => detailsCell(row) },
      ],
      rows: shown,
    }))
  }

  function renderPayload(payload) {
    hasLoaded = true
    loadedPage = page
    const raw = Array.isArray(payload) ? payload : []
    hasNext = raw.length > HISTORY_PAGE_SIZE
    rows = raw.slice(0, HISTORY_PAGE_SIZE)
    renderList()
    updatePagination()
    const shown = rows.length === 0 ? 0 : filteredRows().length
    setStatus(
      rows.length === 0
        ? 'History updated. No admin actions recorded yet.'
        : `History updated. ${rows.length} ${actionWord(rows.length)} on page ${page}.`,
    )
    setLive(
      rows.length === 0
        ? 'History updated. No admin actions recorded yet.'
        : `History updated. Showing ${shown} of ${rows.length} ${actionWord(rows.length)} on page ${page}.`,
    )
  }

  async function load({ silent = false, force = false } = {}) {
    if (disposed) return false
    if (inFlight && !force) return inFlight

    const version = ++loadVersion
    const requestedPage = page
    if (!silent && !hasLoaded) renderLoading()
    setBusyLoad(true)

    inFlight = (async () => {
      try {
        const payload = await admin.listHistory(adapterParams())
        if (disposed || version !== loadVersion) return false
        page = requestedPage
        renderPayload(payload)
        return true
      } catch {
        if (disposed || version !== loadVersion) return false
        if (hasLoaded) {
          // Keep the last reading on screen; only the status line changes.
          page = loadedPage
          updatePagination()
          setStatus('Refresh failed. Showing the last reading.', { error: true })
          setLive('Refresh failed. Showing the last reading.')
        } else {
          page = 1
          hasNext = false
          updatePagination()
          renderError()
        }
        return false
      } finally {
        if (version === loadVersion) {
          inFlight = null
          setBusyLoad(false)
        }
      }
    })()
    return inFlight
  }

  familySelect.addEventListener('change', () => {
    filterState.family = familySelect.value || 'all'
    page = 1
    void load({ force: true })
  })

  searchInput.addEventListener('input', () => {
    filterState.query = searchInput.value
    if (disposed || !hasLoaded) return
    renderList()
    setLive(`${filteredRows().length} of ${rows.length} ${actionWord(rows.length)} on this page shown.`)
  })

  for (const [input, key] of [
    [fromInput, 'from'],
    [toInput, 'to'],
  ]) {
    input.addEventListener('change', () => {
      filterState[key] = input.value || ''
      page = 1
      void load({ force: true })
    })
  }

  /*
   * RF12 realtime: debounced `admin:overview` hints call
   * `refetchHistorySilent()`; the refetch re-reads the audit log through
   * the adapter, so new rows appear live. History has no dialogs, so
   * (unlike the feed) refetches need no modal guard; expanded detail
   * rows survive the re-render via `expandedIds`. The 30s interval +
   * focus fallback always runs alongside realtime via the wiring
   * helper; cleanup tears the subscription down with the timers.
   */
  function refetchHistorySilent() {
    if (disposed || document.hidden) return Promise.resolve(false)
    return load({ silent: true })
  }
  container.refetchHistorySilent = refetchHistorySilent

  const disposeRealtime = wireRealtimeRefetch({
    subscribe: (handlers) =>
      typeof realtime?.subscribeAdmin === 'function'
        ? realtime.subscribeAdmin(ADMIN_OVERVIEW_CHANNEL, handlers)
        : null,
    refetch: () => refetchHistorySilent(),
    fallbackIntervalMs: HISTORY_REFRESH_MS,
    fallbackWhileDisconnectedOnly: false,
  })

  updatePagination()
  void load()

  return () => {
    if (disposed) return
    disposed = true
    loadVersion += 1
    disposeRealtime()
  }
}

export const renderHistoryScreen = renderHistory
