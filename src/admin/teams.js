/**
 * Team progress and overrides (RF16, SPEC.md 7, DESIGN.md 4.3/5/9/10).
 *
 * The list reads every roster row from the admin adapter and links each
 * team to its detail; the detail reads one team, its section unlocks and
 * its progress rows, then offers the T13 overrides - unlock/lock a section,
 * reset a stuck question, reset the password or revoke sessions - each
 * behind a confirmation dialog that states its consequence. Every action
 * refetches the detail through the adapter so what is on screen is what
 * the server now holds.
 *
 * Both screens copy the RF15 feed pattern: silent/forced loads with a
 * last-good reading kept on screen, dual aria-live status (visible status
 * line + screen-reader live region), skeleton/empty/error states, and a
 * busy-guarded dialog whose Escape and scrim close are blocked while an
 * action is in flight.
 *
 * Session state is derived from `last_seen_at`: the admin browser cannot
 * read `auth.sessions`, so "active" means seen within five minutes and
 * "offline" means nothing for a day. The adapters already attach a
 * `session_state` computed the same way; the screen re-derives it when a
 * payload does not carry one.
 *
 * RF12 realtime: hints (debounced, payloads never rendered) call the
 * `refetch*Silent` hooks on the mount container — the detail watches
 * `admin:team:<id>`, the list watches `admin:overview` (the unfiltered
 * teams/progress/submissions/unlocks channel; the T11 contract has no
 * separate list channel). The 30s interval + focus fallback always runs
 * alongside realtime, and refetches skip while a dialog is open so the
 * screens cannot swap out from under the modal.
 */
import { admin, realtime } from '../lib/api/index.js'
import {
  ADMIN_OVERVIEW_CHANNEL,
  adminTeamChannelName,
  wireRealtimeRefetch,
} from '../lib/api/realtime.js'
import { createBadge } from '../components/badge.js'
import { createButton } from '../components/button.js'
import { createDialog } from '../components/dialog.js'
import { createIcon } from '../components/icon.js'
import { createInput } from '../components/input.js'
import { createSkeleton } from '../components/skeleton.js'
import { createTable } from '../components/table.js'
import { showToast } from '../components/toast.js'

/** Fallback period for both screens; realtime (RF12) makes updates instant alongside it. */
export const TEAMS_REFRESH_MS = 30_000
export const TEAM_REFRESH_MS = 30_000

const ACTIVE_WINDOW_MS = 5 * 60_000
const IDLE_WINDOW_MS = 24 * 60 * 60_000

const SESSION_LABELS = {
  active: 'Active',
  idle: 'Idle',
  offline: 'Offline',
}

const SESSION_BADGES = {
  active: 'solved',
  idle: 'pending',
  offline: 'locked',
}

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.setAttribute('class', className)
  if (text != null) node.textContent = String(text)
  return node
}

function countOf(value) {
  const number = Number(value ?? 0)
  return Number.isFinite(number) ? Math.max(0, Math.trunc(number)) : 0
}

/** Heartbeat-derived session state used when a payload carries none. */
export function sessionStateFromLastSeen(lastSeenAt, now = Date.now()) {
  const then = Date.parse(lastSeenAt ?? '')
  if (!Number.isFinite(then)) return 'offline'
  const age = Math.max(0, now - then)
  if (age <= ACTIVE_WINDOW_MS) return 'active'
  if (age <= IDLE_WINDOW_MS) return 'idle'
  return 'offline'
}

/**
 * Session descriptor for display. A payload `session_state` wins when it
 * is one of the known states; otherwise the state is derived from
 * `last_seen_at` (the admin browser cannot read `auth.sessions`).
 */
export function describeSession(lastSeenAt, sessionState, now = Date.now()) {
  const supplied = String(sessionState ?? '').trim().toLowerCase()
  const state = SESSION_LABELS[supplied]
    ? supplied
    : sessionStateFromLastSeen(lastSeenAt, now)
  return {
    state,
    label: SESSION_LABELS[state],
    badgeStatus: SESSION_BADGES[state],
  }
}

function formatTeamTime(value) {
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

function timeCell(raw, className) {
  const cell = el('time', className)
  if (raw == null || raw === '') {
    cell.textContent = 'Never'
    return cell
  }
  cell.setAttribute('datetime', String(raw))
  cell.textContent = formatTeamTime(raw) ?? '—'
  return cell
}

/* Payload accessors accept snake_case (adapter contract) and camelCase. */

function teamIdOf(row) {
  return String(row?.team_id ?? row?.teamId ?? row?.id ?? '')
}

function displayNameOf(row) {
  return String(row?.display_name ?? row?.displayName ?? row?.team_name ?? 'Unknown team')
}

function usernameOf(row) {
  return String(row?.username ?? '')
}

function currentSectionOf(row) {
  const value = row?.current_section ?? row?.currentSection ?? null
  return value == null || value === '' ? null : String(value)
}

function lastSeenOf(row) {
  return row?.last_seen_at ?? row?.lastSeenAt ?? null
}

function sessionOf(row) {
  return describeSession(lastSeenOf(row), row?.session_state ?? row?.sessionState)
}

function attemptsLabel(usedRaw, maxRaw) {
  const used = countOf(usedRaw)
  if (maxRaw == null || maxRaw === '') return `${used} used`
  const max = Number(maxRaw)
  return Number.isFinite(max) ? `${used} of ${max}` : `${used} used`
}

function pointingLabel(status) {
  const normalized = String(status ?? 'none').trim().toLowerCase()
  if (normalized === 'approved') return 'Approved'
  if (normalized === 'requested') return 'Requested'
  if (normalized === 'rejected') return 'Rejected'
  if (normalized === 'none' || normalized === '') return 'None'
  return normalized.charAt(0).toUpperCase() + normalized.slice(1)
}

function sessionBadge(row) {
  const session = sessionOf(row)
  const wrap = el('span', 'admin-teams__session')
  wrap.setAttribute('data-session-state', session.state)
  wrap.append(createBadge({ status: session.badgeStatus, label: session.label }))
  return wrap
}

function renderLoadingInto(body, statusLive, { label, skeletonLabel, dataAttr }) {
  body.replaceChildren()
  const wrap = el('div', 'admin-teams__loading')
  wrap.setAttribute(dataAttr, '')
  wrap.setAttribute('aria-busy', 'true')
  const loadingLabel = el('p', 'admin-teams__loading-label', 'Acquiring signal…')
  loadingLabel.setAttribute('role', 'status')
  wrap.append(
    loadingLabel,
    createSkeleton({ lines: 3, count: 3, label: skeletonLabel, className: 'admin-teams__skeleton' }),
  )
  body.append(wrap)
  if (statusLive) statusLive.textContent = label
}

function renderErrorInto(body, { dataAttr, retryAction, onRetry }) {
  body.replaceChildren()
  const panel = el('article', 'hth-panel admin-teams__error')
  panel.setAttribute(dataAttr, '')
  const glyph = el('span', 'admin-teams__error-glyph')
  glyph.setAttribute('aria-hidden', 'true')
  glyph.append(createIcon('info'))
  panel.append(glyph, el('h2', 'admin-teams__error-title', 'Signal lost'))
  panel.append(el('p', 'admin-teams__error-body', 'Signal lost. Check your connection and retry.'))
  const row = el('div', 'admin-teams__error-actions')
  row.append(createButton({
    label: 'Retry',
    variant: 'primary',
    attrs: { 'data-action': retryAction },
    onClick: onRetry,
  }))
  panel.append(row)
  body.append(panel)
}

/* ------------------------------------------------------------------ */
/* Team list                                                           */
/* ------------------------------------------------------------------ */

export function renderTeamsList(container) {
  let disposed = false
  let loadVersion = 0
  let inFlight = null
  let hasLoaded = false
  let rows = []
  const filterState = { query: '' }

  container.replaceChildren()

  const section = el('section', 'admin-teams')
  section.setAttribute('data-admin-teams', '')
  section.setAttribute('aria-busy', 'false')
  container.append(section)

  const live = el('p', 'sr-only')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('data-teams-live', '')

  const head = el('div', 'admin-teams__head')
  const headings = el('div', 'admin-teams__headings')
  headings.append(el('p', 'admin-teams__eyebrow', 'Control Room'))
  const heading = el('h1', 'admin-teams__title', 'Teams')
  heading.setAttribute('tabindex', '-1')
  headings.append(heading)
  headings.append(
    el(
      'p',
      'admin-teams__lead',
      'Every registered team with its current section, solves and points. Open a team to unlock sections, reset a stuck question, or reset its sign-in.',
    ),
  )
  head.append(headings)

  const refreshButton = createButton({
    label: 'Refresh',
    variant: 'secondary',
    attrs: { 'data-action': 'refresh-teams' },
    onClick: () => { void load() },
  })
  const headActions = el('div', 'admin-teams__actions')
  headActions.append(refreshButton)
  head.append(headActions)

  const status = el('p', 'admin-teams__status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('data-teams-status', '')
  status.hidden = true

  const searchField = createInput({
    label: 'Search teams',
    name: 'teamsSearch',
    type: 'search',
    placeholder: 'Team name or username',
    className: 'admin-teams__search-field',
    attrs: { 'data-teams-search': '' },
  })
  const searchInput = searchField.input

  const count = el('p', 'admin-teams__count')
  count.setAttribute('data-teams-count', '')

  const filters = el('div', 'admin-teams__filters')
  filters.setAttribute('data-teams-filters', '')
  filters.append(searchField, count)

  const body = el('div', 'admin-teams__body')
  body.setAttribute('data-teams-body', '')

  section.append(live, head, status, filters, body)

  function setLive(message) {
    live.textContent = message || ''
  }

  function setStatus(message, { error = false } = {}) {
    status.textContent = message || ''
    status.hidden = !message
    status.classList.toggle('is-error', error)
  }

  function setBusyLoad(next) {
    refreshButton.disabled = next
    refreshButton.textContent = next ? 'Refreshing…' : 'Refresh'
    section.setAttribute('aria-busy', String(next))
  }

  function filteredRows() {
    const query = filterState.query.trim().toLowerCase()
    if (!query) return rows
    return rows.filter(
      (row) =>
        displayNameOf(row).toLowerCase().includes(query) ||
        usernameOf(row).toLowerCase().includes(query),
    )
  }

  function updateCount(shown) {
    if (!hasLoaded) {
      count.textContent = ''
      return
    }
    count.textContent =
      shown === rows.length ? `${rows.length} teams` : `Showing ${shown} of ${rows.length} teams`
  }

  function teamCell(row) {
    const wrap = el('span', 'admin-teams__team')
    const link = el('a', 'admin-teams__team-link', displayNameOf(row))
    link.setAttribute('href', `/admin/teams/${encodeURIComponent(teamIdOf(row))}`)
    link.setAttribute('data-link', '')
    link.setAttribute('data-action', 'open-team')
    link.setAttribute('data-team-id', teamIdOf(row))
    link.setAttribute('aria-label', `Open ${displayNameOf(row)}`)
    const username = usernameOf(row)
    wrap.append(link)
    if (username) wrap.append(el('span', 'admin-teams__username', `@${username}`))
    return wrap
  }

  function renderEmpty() {
    body.replaceChildren()
    const panel = el('article', 'hth-panel admin-teams__empty')
    panel.setAttribute('data-teams-empty', '')
    const glyph = el('span', 'admin-teams__empty-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('star'))
    panel.append(glyph)
    panel.append(el('p', 'admin-teams__empty-message', 'No teams yet.'))
    panel.append(
      el(
        'p',
        'admin-teams__empty-hint',
        'Teams will appear here as soon as they register with the join code.',
      ),
    )
    body.append(panel)
    updateCount(0)
  }

  function renderFilteredEmpty() {
    body.replaceChildren()
    const panel = el('article', 'hth-panel admin-teams__filtered-empty')
    panel.setAttribute('data-teams-filtered-empty', '')
    const glyph = el('span', 'admin-teams__empty-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('star'))
    panel.append(glyph)
    panel.append(el('p', 'admin-teams__empty-message', 'No teams match this search.'))
    panel.append(el('p', 'admin-teams__empty-hint', 'Try a different name or username.'))
    const row = el('div', 'admin-teams__error-actions')
    row.append(createButton({
      label: 'Clear search',
      variant: 'secondary',
      attrs: { 'data-action': 'clear-teams-search' },
      onClick: () => {
        filterState.query = ''
        searchInput.value = ''
        if (hasLoaded && !disposed) renderList()
        setLive(`${rows.length} teams shown.`)
        try { searchInput.focus() } catch { /* detached control */ }
      },
    }))
    panel.append(row)
    body.append(panel)
  }

  function renderList() {
    if (rows.length === 0) {
      renderEmpty()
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
      caption: 'Registered teams',
      className: 'admin-teams__table',
      columns: [
        { key: 'display_name', label: 'Team', render: (row) => teamCell(row) },
        {
          key: 'current_section',
          label: 'Current section',
          render: (row) => {
            const cell = el('span', 'admin-teams__section')
            cell.textContent = currentSectionOf(row) ?? '—'
            return cell
          },
        },
        {
          key: 'solved_count',
          label: 'Solved',
          render: (row) => {
            const cell = el('span', 'admin-teams__solved')
            cell.textContent = String(countOf(row?.solved_count ?? row?.solvedCount))
            return cell
          },
        },
        {
          key: 'total_points',
          label: 'Points',
          render: (row) => {
            const cell = el('span', 'admin-teams__points')
            cell.textContent = String(countOf(row?.total_points ?? row?.totalPoints ?? row?.points))
            return cell
          },
        },
        { key: 'session_state', label: 'Session', render: (row) => sessionBadge(row) },
        {
          key: 'last_seen_at',
          label: 'Last seen',
          render: (row) => timeCell(lastSeenOf(row), 'admin-teams__last-seen'),
        },
      ],
      rows: shown,
    }))
  }

  function renderPayload(payload) {
    hasLoaded = true
    rows = Array.isArray(payload) ? payload : []
    renderList()
    const shown = rows.length === 0 ? 0 : filteredRows().length
    setStatus(rows.length === 0 ? 'Teams updated. No teams yet.' : `Teams updated. ${rows.length} teams.`)
    setLive(
      rows.length === 0
        ? 'Teams updated. No teams yet.'
        : `Teams updated. Showing ${shown} of ${rows.length} teams.`,
    )
  }

  async function load({ silent = false, force = false } = {}) {
    if (disposed) return false
    if (inFlight && !force) return inFlight

    const version = ++loadVersion
    if (!silent && !hasLoaded) {
      renderLoadingInto(body, live, {
        label: 'Loading teams…',
        skeletonLabel: 'Loading teams',
        dataAttr: 'data-teams-loading',
      })
    }
    setBusyLoad(true)

    inFlight = (async () => {
      try {
        const payload = await admin.listTeams()
        if (disposed || version !== loadVersion) return false
        renderPayload(payload)
        return true
      } catch {
        if (disposed || version !== loadVersion) return false
        if (hasLoaded) {
          setStatus('Refresh failed. Showing the last reading.', { error: true })
          setLive('Refresh failed. Showing the last reading.')
        } else {
          renderErrorInto(body, {
            dataAttr: 'data-teams-error',
            retryAction: 'retry-teams',
            onRetry: () => { void load() },
          })
          setStatus('Could not load the team list. Check your connection and retry.', { error: true })
          setLive('Signal lost. Check your connection and retry.')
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

  searchInput.addEventListener('input', () => {
    filterState.query = searchInput.value
    if (disposed || !hasLoaded) return
    renderList()
    setLive(`${filteredRows().length} of ${rows.length} teams shown.`)
  })

  /*
   * RF12 realtime: the list watches `admin:overview` (unfiltered
   * teams/progress/submissions/section_unlocks — the T11 contract's
   * list-grade channel) with debounced hints to `refetchTeamsSilent()`.
   * The 30s interval + focus fallback always runs alongside realtime
   * via the wiring helper; cleanup tears the subscription down.
   */
  function refetchTeamsSilent() {
    if (disposed || document.hidden) return Promise.resolve(false)
    return load({ silent: true })
  }
  container.refetchTeamsSilent = refetchTeamsSilent

  const disposeRealtime = wireRealtimeRefetch({
    subscribe: (handlers) =>
      typeof realtime?.subscribeAdmin === 'function'
        ? realtime.subscribeAdmin(ADMIN_OVERVIEW_CHANNEL, handlers)
        : null,
    refetch: () => refetchTeamsSilent(),
    fallbackIntervalMs: TEAMS_REFRESH_MS,
    fallbackWhileDisconnectedOnly: false,
  })

  void load()

  return () => {
    if (disposed) return
    disposed = true
    loadVersion += 1
    disposeRealtime()
  }
}

export const renderTeamsScreen = renderTeamsList

/* ------------------------------------------------------------------ */
/* Team detail                                                         */
/* ------------------------------------------------------------------ */

export function renderTeamDetail(container, context = {}) {
  const teamId = String(context?.id ?? context?.teamId ?? '')

  let disposed = false
  let loadVersion = 0
  let inFlight = null
  let hasLoaded = false
  let detail = null
  let dialog = null
  let dialogOpen = false
  let actionInFlight = false
  let busyBlockers = null

  container.replaceChildren()

  const section = el('section', 'admin-team')
  section.setAttribute('data-admin-team-detail', '')
  section.setAttribute('data-team-id', teamId)
  section.setAttribute('aria-busy', 'false')
  container.append(section)

  const live = el('p', 'sr-only')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('data-team-live', '')

  const backLink = el('a', 'admin-team__back')
  backLink.setAttribute('href', '/admin/teams')
  backLink.setAttribute('data-link', '')
  backLink.setAttribute('data-action', 'back-to-teams')
  backLink.append(createIcon('arrow-right', { className: 'admin-team__back-icon' }), 'All teams')

  const headings = el('div', 'admin-team__headings')
  headings.append(backLink)
  const heading = el('h1', 'admin-team__title', 'Team progress')
  heading.setAttribute('tabindex', '-1')
  headings.append(heading)
  const subline = el('p', 'admin-team__subline')
  subline.setAttribute('data-team-subline', '')
  headings.append(subline)

  const head = el('div', 'admin-team__head')
  head.append(headings)
  const refreshButton = createButton({
    label: 'Refresh',
    variant: 'secondary',
    attrs: { 'data-action': 'refresh-team' },
    onClick: () => { void load() },
  })
  const headActions = el('div', 'admin-team__actions')
  headActions.append(refreshButton)
  head.append(headActions)

  const status = el('p', 'admin-team__status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('data-team-status', '')
  status.hidden = true

  const body = el('div', 'admin-team__body')
  body.setAttribute('data-team-body', '')

  section.append(live, head, status, body)

  function setLive(message) {
    live.textContent = message || ''
  }

  function setStatus(message, { error = false } = {}) {
    status.textContent = message || ''
    status.hidden = !message
    status.classList.toggle('is-error', error)
  }

  function setBusyLoad(next) {
    refreshButton.disabled = next
    refreshButton.textContent = next ? 'Refreshing…' : 'Refresh'
    section.setAttribute('aria-busy', String(next))
  }

  function teamOf(current) {
    return current?.team ?? {}
  }

  function progressOf(current) {
    const progress = current?.progress ?? {}
    const team = teamOf(current)
    // Tolerate payloads that only carry the roster/view row.
    return {
      current_section: progress.current_section ?? current?.current_section ?? team.current_section ?? null,
      solved_count: progress.solved_count ?? current?.solved_count ?? 0,
      attempts_used: progress.attempts_used ?? current?.attempts_used ?? 0,
      total_points: progress.total_points ?? current?.total_points ?? current?.points ?? 0,
      last_seen_at: progress.last_seen_at ?? team.last_seen_at ?? current?.last_seen_at ?? null,
      session_state: progress.session_state ?? team.session_state ?? current?.session_state ?? null,
    }
  }

  function fact(label, key, valueNode) {
    const wrap = el('div', 'admin-team__fact')
    wrap.append(el('dt', 'admin-team__fact-label', label))
    // Always a real <dd>: a bare <time> would not be valid inside the <dl>,
    // and the <dd> carries the fact key its tests/readers look up.
    const value = valueNode?.tagName === 'DD'
      ? valueNode
      : el('dd', 'admin-team__fact-value')
    if (value !== valueNode) {
      if (valueNode instanceof Node) value.append(valueNode)
      else value.textContent = String(valueNode ?? '')
    }
    value.setAttribute('data-team-fact', key)
    wrap.append(value)
    return wrap
  }

  function renderFacts(current) {
    const progress = progressOf(current)
    const session = describeSession(progress.last_seen_at, progress.session_state)
    const sessionWrap = el('dd', 'admin-team__fact-value')
    sessionWrap.setAttribute('data-session-state', session.state)
    sessionWrap.append(createBadge({ status: session.badgeStatus, label: session.label }))

    const facts = el('dl', 'admin-team__facts')
    facts.setAttribute('data-team-facts', '')
    facts.setAttribute('aria-label', 'Team summary')
    facts.append(
      fact('Current section', 'current_section', currentSectionOf(progress) ?? '—'),
      fact('Solved', 'solved_count', String(countOf(progress.solved_count))),
      fact('Attempts used', 'attempts_used', String(countOf(progress.attempts_used))),
      fact('Points', 'total_points', String(countOf(progress.total_points))),
      fact('Session', 'session_state', sessionWrap),
      fact('Last seen', 'last_seen_at', timeCell(progress.last_seen_at, 'admin-team__fact-value')),
    )
    return facts
  }

  function renderSections(current) {
    const team = displayNameOf(teamOf(current))
    const panel = el('article', 'hth-panel admin-team__sections')
    panel.setAttribute('data-team-sections', '')
    panel.append(el('h2', 'admin-team__panel-title', 'Sections'))
    panel.append(
      el(
        'p',
        'admin-team__panel-lead',
        'Unlock or lock a section for this team. The change applies immediately; progress already earned is kept.',
      ),
    )

    const sections = Array.isArray(current?.sections) ? current.sections : []
    if (sections.length === 0) {
      panel.append(el('p', 'admin-team__panel-empty', 'No active sections to show.'))
      return panel
    }

    const list = el('ul', 'admin-team__section-list')
    for (const item of sections) {
      const sectionId = String(item?.id ?? item?.section_id ?? item?.sectionId ?? '')
      const title = String(item?.title ?? 'Unknown section')
      const unlocked = Boolean(item?.unlocked)
      const row = el('li', 'admin-team__section-row')
      row.setAttribute('data-section-id', sectionId)
      row.setAttribute('data-section-unlocked', String(unlocked))

      const meta = el('div', 'admin-team__section-meta')
      meta.append(el('span', 'admin-team__section-title', title))
      meta.append(
        createBadge(
          unlocked
            ? { status: 'open', label: 'Unlocked' }
            : { status: 'locked', label: 'Locked' },
        ),
      )
      const unlockedAt = item?.unlocked_at ?? item?.unlockedAt ?? null
      if (unlocked && unlockedAt) {
        const formatted = formatTeamTime(unlockedAt)
        if (formatted) meta.append(el('span', 'admin-team__section-note', `Unlocked ${formatted}`))
      }
      row.append(meta)
      row.append(createButton({
        label: unlocked ? 'Lock' : 'Unlock',
        variant: unlocked ? 'destructive' : 'secondary',
        className: 'admin-team__section-toggle',
        ariaLabel: `${unlocked ? 'Lock' : 'Unlock'} ${title} for ${team}`,
        attrs: {
          'data-action': 'toggle-section-unlock',
          'data-section-id': sectionId,
          'data-section-title': title,
          'data-unlocked': String(unlocked),
        },
        onClick: () => openSectionToggleDialog({ sectionId, title, unlocked }),
      }))
      list.append(row)
    }
    panel.append(list)
    return panel
  }

  function questionStatusBadge(row) {
    const status = String(row?.status ?? 'available').trim().toLowerCase()
    const pending = Boolean(row?.pending) || status === 'pending'
    if (pending) return createBadge({ status: 'pending', label: 'Pending review' })
    if (status === 'solved') return createBadge({ status: 'solved', label: 'Solved' })
    if (status === 'failed') return createBadge({ status: 'failed', label: 'Failed' })
    return createBadge({ status: 'open', label: 'Available' })
  }

  function renderQuestions(current) {
    const panel = el('article', 'hth-panel admin-team__questions-panel')
    panel.setAttribute('data-team-questions', '')
    panel.append(el('h2', 'admin-team__panel-title', 'Questions'))
    panel.append(
      el(
        'p',
        'admin-team__panel-lead',
        'Attempts and points per question. Reset reopens a stuck question; solved questions are final.',
      ),
    )

    const questions = Array.isArray(current?.questions) ? current.questions : []
    if (questions.length === 0) {
      panel.append(el('p', 'admin-team__panel-empty', 'No progress recorded for this team yet.'))
      return panel
    }

    panel.append(createTable({
      caption: 'Question progress',
      className: 'admin-team__questions-table',
      columns: [
        {
          key: 'title',
          label: 'Question',
          render: (row) => {
            const wrap = el('span', 'admin-team__question')
            wrap.append(el('span', 'admin-team__question-title', String(row?.title ?? 'Unknown question')))
            const sectionTitle = row?.section_title ?? row?.sectionTitle ?? null
            if (sectionTitle) wrap.append(el('span', 'admin-team__question-section', String(sectionTitle)))
            return wrap
          },
        },
        { key: 'status', label: 'Status', render: (row) => questionStatusBadge(row) },
        {
          key: 'attempts_used',
          label: 'Attempts',
          render: (row) => {
            const cell = el('span', 'admin-team__attempts')
            cell.textContent = attemptsLabel(row?.attempts_used, row?.max_attempts)
            return cell
          },
        },
        {
          key: 'points_awarded',
          label: 'Points',
          render: (row) => {
            const cell = el('span', 'admin-team__points')
            cell.textContent = String(countOf(row?.points_awarded))
            return cell
          },
        },
        {
          key: 'pointing_status',
          label: 'Pointing',
          render: (row) => {
            const cell = el('span', 'admin-team__pointing')
            cell.textContent = pointingLabel(row?.pointing_status)
            return cell
          },
        },
        {
          key: 'solved_at',
          label: 'Solved at',
          render: (row) => {
            const raw = row?.solved_at ?? row?.solvedAt ?? null
            if (raw == null || raw === '') {
              const cell = el('span', 'admin-team__solved-at')
              cell.textContent = '—'
              return cell
            }
            return timeCell(raw, 'admin-team__solved-at')
          },
        },
        {
          key: 'actions',
          label: 'Actions',
          render: (row) => {
            const questionId = String(row?.question_id ?? row?.questionId ?? row?.id ?? '')
            const title = String(row?.title ?? 'Unknown question')
            const solved = String(row?.status ?? '').trim().toLowerCase() === 'solved'
            const button = createButton({
              label: 'Reset',
              variant: 'secondary',
              className: 'admin-team__reset-question',
              ariaLabel: solved
                ? `${title} is solved and cannot be reset`
                : `Reset ${title}`,
              attrs: {
                'data-action': 'reset-question',
                'data-question-id': questionId,
                'data-question-title': title,
              },
              onClick: () => openResetQuestionDialog({ questionId, title, row }),
            })
            if (solved) {
              button.disabled = true
              button.setAttribute('title', 'Solved questions cannot be reset')
            }
            return button
          },
        },
      ],
      rows: questions,
    }))
    return panel
  }

  function renderAccess(current) {
    const team = displayNameOf(teamOf(current))
    const panel = el('article', 'hth-panel admin-team__access')
    panel.setAttribute('data-team-access', '')
    panel.append(el('h2', 'admin-team__panel-title', 'Team sign-in'))
    panel.append(
      el(
        'p',
        'admin-team__panel-lead',
        'A password reset replaces the password. Revoking sessions signs the team out everywhere. Neither touches progress, points or unlocks.',
      ),
    )
    const actions = el('div', 'admin-team__access-actions')
    actions.append(
      createButton({
        label: 'Reset password',
        variant: 'secondary',
        attrs: { 'data-action': 'open-reset-password' },
        onClick: () => openResetPasswordDialog(),
      }),
      createButton({
        label: 'Revoke sessions',
        variant: 'destructive',
        attrs: { 'data-action': 'open-revoke-sessions' },
        onClick: () => openRevokeSessionsDialog(),
      }),
    )
    panel.append(actions)
    // The team name is read from the last render when dialogs open.
    panel.setAttribute('data-team-name', team)
    return panel
  }

  function renderPayload(payload) {
    hasLoaded = true
    detail = payload && typeof payload === 'object' ? payload : {}
    const team = teamOf(detail)
    heading.textContent = displayNameOf(team)
    const username = usernameOf(team)
    subline.textContent = username ? `@${username}` : ''

    body.replaceChildren()
    body.append(
      renderFacts(detail),
      renderSections(detail),
      renderQuestions(detail),
      renderAccess(detail),
    )

    const progress = progressOf(detail)
    setStatus(`Team updated. ${displayNameOf(team)}: ${countOf(progress.solved_count)} solved, ${countOf(progress.total_points)} points.`)
    setLive(
      `Team updated. ${displayNameOf(team)}, current section ${currentSectionOf(progress) ?? 'none'}, `
      + `${countOf(progress.solved_count)} solved, ${countOf(progress.attempts_used)} attempts used, `
      + `${countOf(progress.total_points)} points.`,
    )
  }

  async function load({ silent = false, force = false } = {}) {
    if (disposed) return false
    if (inFlight && !force) return inFlight

    const version = ++loadVersion
    if (!silent && !hasLoaded) {
      renderLoadingInto(body, live, {
        label: 'Loading team…',
        skeletonLabel: 'Loading team',
        dataAttr: 'data-team-loading',
      })
    }
    setBusyLoad(true)

    inFlight = (async () => {
      try {
        const payload = await admin.getTeam(teamId)
        if (disposed || version !== loadVersion) return false
        renderPayload(payload)
        return true
      } catch {
        if (disposed || version !== loadVersion) return false
        if (hasLoaded) {
          setStatus('Refresh failed. Showing the last reading.', { error: true })
          setLive('Refresh failed. Showing the last reading.')
        } else {
          renderErrorInto(body, {
            dataAttr: 'data-team-error',
            retryAction: 'retry-team',
            onRetry: () => { void load() },
          })
          setStatus('Could not load this team. Check your connection and retry.', { error: true })
          setLive('Signal lost. Check your connection and retry.')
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

  /* --- Confirmation dialogs (RF15 busy-guard pattern) --- */

  function removeBusyBlockers() {
    if (!busyBlockers) return
    document.removeEventListener('keydown', busyBlockers.onKeydown, true)
    busyBlockers.dialog.removeEventListener('click', busyBlockers.onClick, true)
    busyBlockers = null
  }

  function installBusyBlockers(currentDialog) {
    if (busyBlockers) return
    const onKeydown = (event) => {
      // While an action is in flight the dialog must not close under it:
      // the primitive's Escape would otherwise hide the panel mid-call.
      if (actionInFlight && event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    const onClick = (event) => {
      if (!actionInFlight) return
      event.preventDefault()
      event.stopPropagation()
    }
    document.addEventListener('keydown', onKeydown, true)
    currentDialog.addEventListener('click', onClick, true)
    busyBlockers = { dialog: currentDialog, onKeydown, onClick }
  }

  function currentTeamName() {
    const named = section.querySelector('[data-team-name]')?.getAttribute('data-team-name')
    if (named) return named
    return displayNameOf(teamOf(detail))
  }

  /**
   * Shared confirmation dialog. `beforeConfirm` may veto the call (inline
   * validation) without showing the generic error; `onConfirm` performs the
   * adapter call and returns the success message. Adapter failures keep the
   * dialog open with `errorMessage` and re-enable it for a retry.
   */
  function openConfirmDialog({
    title,
    consequence,
    extraChildren = [],
    confirmLabel,
    busyLabel,
    variant = 'primary',
    errorMessage,
    dialogAttr,
    actionKind,
    initialFocus = null,
    beforeConfirm = null,
    onConfirm,
    onCloseDialog = null,
  }) {
    if (disposed || actionInFlight || dialogOpen) return

    const wrap = el('div', 'admin-team-action')
    wrap.append(el('p', 'admin-team-action__consequence', consequence))
    for (const child of extraChildren) {
      if (child) wrap.append(child)
    }

    const actionError = el('p', 'admin-team-action__error')
    actionError.setAttribute('role', 'alert')
    actionError.setAttribute('data-team-dialog-error', '')
    actionError.hidden = true
    wrap.append(actionError)

    let confirmButton = null
    let cancelButton = null

    function setActionBusy(next) {
      const current = dialog
      if (current) {
        const controls = current.panel.querySelectorAll('input, textarea, select, button')
        for (const control of controls) control.disabled = next
        try { current.panel.setAttribute('aria-busy', String(next)) } catch { /* detached panel */ }
      }
      if (confirmButton) confirmButton.textContent = next ? busyLabel : confirmLabel
      if (next && current) installBusyBlockers(current)
      else removeBusyBlockers()
    }

    async function confirmAction() {
      if (disposed || actionInFlight || !dialog) return
      if (beforeConfirm && beforeConfirm() === false) return

      const currentDialog = dialog
      actionInFlight = true
      actionError.textContent = ''
      actionError.hidden = true
      setActionBusy(true)

      let message
      try {
        message = await onConfirm()
      } catch {
        if (disposed) return
        actionInFlight = false
        setActionBusy(false)
        actionError.textContent = errorMessage
        actionError.hidden = false
        setLive(errorMessage)
        try { confirmButton.focus() } catch { /* detached control */ }
        return
      }

      if (disposed) return
      actionInFlight = false
      setActionBusy(false)
      try { currentDialog.hide() } catch { /* dialog already gone */ }

      // Refetch so the screen reflects the adapter's own reading.
      await load({ silent: true, force: true })
      if (disposed) return

      const text = typeof message === 'string' && message ? message : 'Done.'
      setStatus(text)
      setLive(text)
      showToast(text)
      try { heading.focus() } catch { /* detached control */ }
    }

    cancelButton = createButton({
      label: 'Cancel',
      variant: 'secondary',
      attrs: { 'data-action': 'cancel-team-action' },
      onClick: () => {
        if (actionInFlight) return
        dialog?.hide()
      },
    })
    confirmButton = createButton({
      label: confirmLabel,
      variant,
      className: 'admin-team-action__confirm',
      attrs: {
        'data-action': 'confirm-team-action',
        'data-team-action': actionKind,
      },
      onClick: () => { void confirmAction() },
    })
    const actions = el('div', 'admin-team-action__actions')
    actions.append(cancelButton, confirmButton)
    wrap.append(actions)

    const created = createDialog({
      title,
      children: wrap,
      className: 'admin-team-dialog-scrim',
      panelClassName: 'admin-team-dialog',
      onClose: () => {
        dialogOpen = false
        if (dialog === created) dialog = null
        removeBusyBlockers()
        if (onCloseDialog) {
          try { onCloseDialog() } catch { /* cleanup already gone */ }
        }
      },
    })
    created.setAttribute('data-team-action-dialog', '')
    created.setAttribute(dialogAttr, '')
    dialog = created

    section.append(created)
    dialogOpen = true
    created.show()
    try {
      const target = typeof initialFocus === 'function' ? initialFocus() : initialFocus
      ;(target ?? confirmButton).focus()
    } catch { /* detached control */ }
  }

  function openSectionToggleDialog({ sectionId, title, unlocked }) {
    const team = currentTeamName()
    const nextUnlocked = !unlocked
    openConfirmDialog({
      title: nextUnlocked ? 'Unlock this section?' : 'Lock this section?',
      consequence: nextUnlocked
        ? `Unlock “${title}” for ${team}. The team can open this section immediately; solving the earlier sections is no longer required for it.`
        : `Lock “${title}” for ${team}. The team loses access to this section until it is unlocked again. Progress and points already earned are kept.`,
      confirmLabel: nextUnlocked ? 'Unlock section' : 'Lock section',
      busyLabel: nextUnlocked ? 'Unlocking…' : 'Locking…',
      variant: nextUnlocked ? 'primary' : 'destructive',
      errorMessage: 'Could not change the section lock. Refresh the team and try again.',
      dialogAttr: nextUnlocked ? 'data-team-unlock-dialog' : 'data-team-lock-dialog',
      actionKind: nextUnlocked ? 'unlock-section' : 'lock-section',
      onConfirm: async () => {
        await admin.setSectionUnlock(teamId, sectionId, nextUnlocked)
        return nextUnlocked
          ? `Section unlocked for ${team}.`
          : `Section locked for ${team}.`
      },
    })
  }

  function openResetQuestionDialog({ questionId, title, row }) {
    const team = currentTeamName()
    const attempts = countOf(row?.attempts_used)
    openConfirmDialog({
      title: 'Reset this question?',
      consequence:
        `Reset “${title}” for ${team}? This clears ${attempts} attempt${attempts === 1 ? '' : 's'} `
        + 'and the failed state. Any pending submission is rejected with the note '
        + '“Question reset by an organizer.” The team can try again.',
      confirmLabel: 'Reset question',
      busyLabel: 'Resetting…',
      variant: 'destructive',
      errorMessage: 'Could not reset this question. Refresh the team and try again.',
      dialogAttr: 'data-team-reset-question-dialog',
      actionKind: 'reset-question',
      onConfirm: async () => {
        await admin.resetQuestion(teamId, questionId)
        return 'Question reset. The team can try again.'
      },
    })
  }

  function openResetPasswordDialog() {
    const team = currentTeamName()

    const field = createInput({
      label: 'New password',
      name: 'newPassword',
      type: 'password',
      autocomplete: 'new-password',
      hint: 'At least 8 characters. Share it with the team out of band.',
      required: true,
      attrs: { 'data-team-new-password': '' },
    })
    const passwordInput = field.input
    passwordInput.addEventListener('input', () => {
      if (passwordInput.value.length >= 8) field.clearError()
    })

    const revokeLabel = el('label', 'admin-team-action__check')
    const revokeInput = el('input', 'admin-team-action__check-input')
    revokeInput.setAttribute('type', 'checkbox')
    revokeInput.setAttribute('data-team-revoke-sessions', '')
    revokeInput.checked = true
    revokeLabel.append(revokeInput, el('span', null, 'Also revoke the team’s current sessions'))

    openConfirmDialog({
      title: 'Reset password',
      consequence:
        `Replace the password for ${team}. The team signs in with the new password on its next visit. `
        + 'Progress, points and unlocks are untouched.',
      extraChildren: [field, revokeLabel],
      confirmLabel: 'Reset password',
      busyLabel: 'Resetting…',
      variant: 'primary',
      errorMessage: 'Could not reset this team. Check the details and try again.',
      dialogAttr: 'data-team-reset-password-dialog',
      actionKind: 'reset-password',
      initialFocus: () => passwordInput,
      beforeConfirm: () => {
        if (passwordInput.value.length < 8) {
          field.setError('Use at least 8 characters for the new password.')
          try { passwordInput.focus() } catch { /* detached control */ }
          return false
        }
        field.clearError()
        return true
      },
      onConfirm: async () => {
        const newPassword = passwordInput.value
        const revokeSessions = revokeInput.checked
        await admin.resetTeamCredentials({
          teamId,
          newPassword,
          revokeSessions,
        })
        // The new password must not linger in a hidden dialog.
        passwordInput.value = ''
        return revokeSessions
          ? 'Password reset and sessions revoked.'
          : 'Password reset.'
      },
      onCloseDialog: () => {
        passwordInput.value = ''
      },
    })
  }

  function openRevokeSessionsDialog() {
    const team = currentTeamName()
    openConfirmDialog({
      title: 'Revoke sessions',
      consequence:
        `${team} is signed out everywhere and must sign in again. `
        + 'Progress, points and unlocks are kept. The password does not change.',
      confirmLabel: 'Revoke sessions',
      busyLabel: 'Revoking…',
      variant: 'destructive',
      errorMessage: 'Could not reset this team. Check the details and try again.',
      dialogAttr: 'data-team-revoke-dialog',
      actionKind: 'revoke-sessions',
      onConfirm: async () => {
        await admin.resetTeamCredentials({ teamId, revokeSessions: true })
        return 'Team sessions revoked.'
      },
    })
  }

  /*
   * RF12 realtime: the detail watches `admin:team:<id>` with debounced
   * hints to `refetchTeamSilent()`, which still skips while an action
   * dialog is open or an action is in flight. The 30s interval + focus
   * fallback always runs alongside realtime via the wiring helper;
   * cleanup tears the subscription down with the timers.
   */
  function refetchTeamSilent() {
    if (disposed || document.hidden || dialogOpen || actionInFlight) {
      return Promise.resolve(false)
    }
    return load({ silent: true })
  }
  container.refetchTeamSilent = refetchTeamSilent

  const disposeRealtime = wireRealtimeRefetch({
    subscribe: (handlers) =>
      typeof realtime?.subscribeAdmin === 'function'
        ? realtime.subscribeAdmin(adminTeamChannelName(teamId), handlers)
        : null,
    refetch: () => refetchTeamSilent(),
    fallbackIntervalMs: TEAM_REFRESH_MS,
    fallbackWhileDisconnectedOnly: false,
  })

  void load()

  return () => {
    if (disposed) return
    disposed = true
    loadVersion += 1
    disposeRealtime()
    removeBusyBlockers()
    actionInFlight = false
    dialogOpen = false
    if (dialog) {
      const current = dialog
      dialog = null
      try { current.hide() } catch { /* dialog already gone */ }
      try { current.remove() } catch { /* dialog already gone */ }
    }
  }
}

export const renderTeamDetailScreen = renderTeamDetail
