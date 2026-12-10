/**
 * Admin gate and screens (RF14).
 *
 * `renderAdmin(root, { screen, context })` mirrors the contestant home
 * gate: it resolves the persisted admin session first (skeleton while it
 * resolves, so signed-in organizers never flash the login screen), then
 * renders either the access-key login or the RF01 admin shell with the
 * requested screen inside it. The admin adapter has no `onChange` today,
 * so transitions are driven by the login/logout callbacks (with an
 * `admin.onChange` subscription honoured if an adapter ever gains one);
 * mounting returns a cleanup that unsubscribes and tears down the view.
 *
 * A session only counts as signed in when the adapter normalized it with
 * `user.isAdmin === true` — a team session on the same browser is treated
 * as signed out. The access key is exchanged by the adapter and cleared
 * from the input on success; it is never persisted, logged or put in a URL.
 *
 * `SCREENS` is the extension point for screens:
 * replace a placeholder `mount` with the real screen renderer —
 * `mount(slot, context)` returns a cleanup function. RF15 (verification
 * feed, in this file), RF16 (teams, in ./teams.js), RF17 (history,
 * in ./history.js), T19 (content, in ./content.js) and T21 (game
 * settings, in ./settings.js) swapped their placeholders in this way.
 */
import { admin, getMockAdminKeyHint, isMockMode, realtime } from '../lib/api/index.js'
import {
  ADMIN_FEED_CHANNEL,
  ADMIN_OVERVIEW_CHANNEL,
  wireRealtimeRefetch,
} from '../lib/api/realtime.js'
import markUrl from '../assets/ibac-mark.png'
import { createBadge } from '../components/badge.js'
import { createButton } from '../components/button.js'
import { createIcon } from '../components/icon.js'
import { createInput } from '../components/input.js'
import { createDialog } from '../components/dialog.js'
import { createPanel } from '../components/panel.js'
import { createSkeleton } from '../components/skeleton.js'
import { createTable } from '../components/table.js'
import { showToast } from '../components/toast.js'
import { createAdminShell } from './shell.js'
import { renderTeamDetail, renderTeamsList, TEAMS_REFRESH_MS, TEAM_REFRESH_MS } from './teams.js'
import { renderHistory, HISTORY_REFRESH_MS, HISTORY_PAGE_SIZE } from './history.js'
import { renderContent, CONTENT_REFRESH_MS } from './content.js'
import { renderSettings, SETTINGS_REFRESH_MS } from './settings.js'

export { TEAMS_REFRESH_MS, TEAM_REFRESH_MS, HISTORY_REFRESH_MS, HISTORY_PAGE_SIZE, CONTENT_REFRESH_MS, SETTINGS_REFRESH_MS }
export { renderHistory, renderHistoryScreen } from './history.js'
export { renderContent, renderContentScreen } from './content.js'
export { renderSettings, renderSettingsScreen } from './settings.js'

/** Generic sign-in failure copy — identical for every failed attempt. */
export const ADMIN_LOGIN_ERROR =
  'Admin sign-in failed. Check your access key and try again.'

/**
 * Overview/feed fallback period (RF12): the realtime channel makes
 * updates instant, but the 30s interval + focus refetch always keeps
 * running alongside it as the fallback when a channel is down.
 */
export const OVERVIEW_REFRESH_MS = 30_000

/** Feed fallback period; see OVERVIEW_REFRESH_MS. */
export const FEED_REFRESH_MS = 30_000

let feedSequence = 0

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.setAttribute('class', className)
  if (text != null) node.textContent = String(text)
  return node
}

function isAdminSession(session) {
  return session?.user?.isAdmin === true
}

function sessionKeyFor(session) {
  const user = session?.user
  return user?.id || user?.username || user?.displayName || 'admin'
}

function mockModeEnabled() {
  try {
    return typeof isMockMode === 'function' && Boolean(isMockMode())
  } catch {
    return false
  }
}

/** Demo-key hint via the facade's lazy mock loader; a partial facade (tests) degrades to no hint. */
function mockAdminKeyHint() {
  try {
    return typeof getMockAdminKeyHint === 'function'
      ? getMockAdminKeyHint()
      : Promise.resolve(null)
  } catch {
    return Promise.resolve(null)
  }
}

/* ------------------------------------------------------------------ */
/* Access-key login                                                    */
/* ------------------------------------------------------------------ */

function renderLogin(root, { onSuccess } = {}) {
  let disposed = false
  let busy = false

  const skipLink = el('a', 'skip-link', 'Skip to content')
  skipLink.setAttribute('href', '#main')
  root.append(skipLink)

  const main = el('main', 'admin-login')
  main.setAttribute('id', 'main')
  main.setAttribute('data-admin-login', '')
  root.append(main)

  const column = el('div', 'admin-login__column')
  main.append(column)

  const brand = el('a', 'admin-login__brand')
  brand.setAttribute('href', '/')
  brand.setAttribute('data-link', '')
  const mark = el('img', 'admin-login__mark')
  mark.setAttribute('src', markUrl)
  mark.setAttribute('alt', '')
  mark.setAttribute('width', '336')
  mark.setAttribute('height', '221')
  const brandText = el('span', 'admin-login__brand-text')
  brandText.append(
    el('span', 'admin-login__brand-name', 'Hunting the Heavens'),
    el('span', 'admin-login__brand-sub', 'Control Room'),
  )
  brand.append(mark, brandText)
  column.append(brand)

  column.append(el('p', 'admin-login__eyebrow', 'IBAC — 2027'))
  const heading = el('h1', 'admin-login__title', 'Admin sign-in')
  column.append(heading)
  column.append(
    el(
      'p',
      'admin-login__lead',
      'Organizers only. Enter the shared access key to open the control room.',
    ),
  )

  const status = el('p', 'admin-login__status')
  status.setAttribute('id', 'admin-login-status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('data-admin-login-status', '')
  status.hidden = true

  const field = createInput({
    label: 'Access key',
    name: 'accessKey',
    type: 'password',
    autocomplete: 'off',
    required: true,
    attrs: { 'data-admin-access-key': '' },
  })
  const input = field.input

  const submit = createButton({
    label: 'Sign in',
    variant: 'primary',
    type: 'submit',
    className: 'admin-login__submit',
    attrs: { 'data-action': 'admin-login' },
  })

  const form = el('form', 'admin-login__form')
  form.setAttribute('id', 'admin-login-form')
  form.setAttribute('data-admin-login-form', '')
  form.setAttribute('aria-busy', 'false')
  form.setAttribute('novalidate', '')
  form.append(field, submit)

  const panel = createPanel({ children: [status, form] })
  panel.classList.add('admin-login__panel')
  column.append(panel)

  // Mock mode only: naming the demo key here is safe because the mock
  // adapter is the only backend that accepts it. The key comes from the
  // facade's lazy mock loader (T23) - never a static import of the mock
  // fixtures, which would put demo secrets in the production bundle.
  const note = el(
    'p',
    'admin-login__note',
    'The access key is exchanged for a session and never stored on this device.',
  )
  if (mockModeEnabled()) {
    let noteAppended = false
    const appendNote = () => {
      if (!noteAppended) {
        noteAppended = true
        column.append(note)
      }
    }
    mockAdminKeyHint()
      .then((demoKey) => {
        if (disposed) return
        if (demoKey) {
          const hint = el('p', 'admin-login__mock-hint')
          hint.setAttribute('data-admin-mock-hint', '')
          const code = el('code', null, demoKey)
          hint.append('Mock mode demo access key: ', code)
          column.append(hint)
        }
        appendNote()
      })
      .catch(() => {
        /* no hint outside mock mode */
        if (!disposed) appendNote()
      })
  } else {
    column.append(note)
  }

  function setLoginError(message) {
    status.textContent = message || ''
    status.hidden = !message
    status.classList.toggle('is-error', Boolean(message))
    if (message) {
      input.setAttribute('aria-invalid', 'true')
      input.setAttribute('aria-describedby', status.id)
      field.classList.add('is-error')
    } else {
      input.removeAttribute('aria-invalid')
      input.removeAttribute('aria-describedby')
      field.classList.remove('is-error')
    }
  }

  function setBusy(next) {
    busy = next
    form.setAttribute('aria-busy', String(next))
    input.disabled = next
    submit.disabled = next
    submit.textContent = next ? 'Signing in…' : 'Sign in'
  }

  async function onSubmit(event) {
    event.preventDefault()
    if (disposed || busy) return
    const accessKey = input.value
    setLoginError('')
    setBusy(true)

    let session
    try {
      session = await admin.login({ accessKey })
    } catch {
      if (disposed) return
      setBusy(false)
      setLoginError(ADMIN_LOGIN_ERROR)
      try { input.focus() } catch { /* detached control */ }
      return
    }
    if (disposed) return

    // The key's only job is done: clear it before any transition so it
    // cannot linger in the DOM, autofill state or a later screenshot.
    input.value = ''

    if (!isAdminSession(session)) {
      setBusy(false)
      setLoginError(ADMIN_LOGIN_ERROR)
      return
    }

    setLoginError('')
    if (typeof onSuccess === 'function') onSuccess(session)
  }

  form.addEventListener('submit', onSubmit)

  return () => {
    disposed = true
  }
}

/* ------------------------------------------------------------------ */
/* Gate loading skeleton                                               */
/* ------------------------------------------------------------------ */

function renderAdminLoading(root) {
  const main = el('main', 'admin-loading')
  main.setAttribute('id', 'main')
  main.setAttribute('aria-busy', 'true')

  const wrap = el('div', 'wrap admin-loading__wrap')
  wrap.setAttribute('data-admin-loading', '')

  const label = el('p', 'admin-loading__label', 'Acquiring signal…')
  label.setAttribute('role', 'status')
  wrap.append(label, createSkeleton({ lines: 3, count: 1, label: 'Loading' }))
  main.append(wrap)
  root.append(main)
  return () => {}
}

/* ------------------------------------------------------------------ */
/* Overview                                                            */
/* ------------------------------------------------------------------ */

const STAT_DEFS = [
  { key: 'team_count', label: 'Registered teams', hint: 'Teams that have joined the hunt' },
  { key: 'total_solves', label: 'Total solves', hint: 'Questions solved across all teams' },
  { key: 'pending_count', label: 'Pending verifications', hint: 'Submissions waiting for review', pending: true },
  { key: 'active_teams', label: 'Active teams', hint: 'Seen in the last 5 minutes' },
]

function countOf(payload, key) {
  const value = Number(payload?.[key] ?? 0)
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0
}

function renderOverview(container) {
  let disposed = false
  let loadVersion = 0
  let inFlight = null
  let lastGood = null

  container.replaceChildren()

  const section = el('section', 'admin-overview')
  section.setAttribute('data-admin-overview', '')
  container.append(section)

  const live = el('p', 'sr-only')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('data-overview-live', '')

  const head = el('div', 'admin-overview__head')
  const headings = el('div', 'admin-overview__headings')
  headings.append(el('p', 'admin-overview__eyebrow', 'Control Room'))
  headings.append(el('h1', 'admin-overview__title', 'Overview'))
  headings.append(
    el('p', 'admin-overview__lead', 'Live counts for the hunt, refreshed automatically.'),
  )
  head.append(headings)

  const refreshButton = createButton({
    label: 'Refresh',
    variant: 'secondary',
    attrs: { 'data-action': 'refresh-overview' },
    onClick: () => { void load() },
  })
  const actions = el('div', 'admin-overview__actions')
  actions.append(refreshButton)
  head.append(actions)

  const status = el('p', 'admin-overview__status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('data-overview-status', '')
  status.hidden = true

  const body = el('div', 'admin-overview__body')
  body.setAttribute('data-overview-body', '')

  section.append(live, head, status, body)

  function setLive(message) {
    live.textContent = message || ''
  }

  function setStatus(message, { error = false } = {}) {
    status.textContent = message || ''
    status.hidden = !message
    status.classList.toggle('is-error', error)
  }

  function setBusy(next) {
    refreshButton.disabled = next
    refreshButton.textContent = next ? 'Refreshing…' : 'Refresh'
    section.setAttribute('aria-busy', String(next))
  }

  function statCard(def, payload) {
    const value = countOf(payload, def.key)
    const needsAttention = Boolean(def.pending) && value > 0

    const card = el(
      'article',
      `hth-panel admin-stat-card${needsAttention ? ' admin-stat-card--attention' : ''}`,
    )
    card.setAttribute('data-stat-card', def.key)
    if (def.pending) {
      card.setAttribute('data-pending-card', '')
      card.classList.toggle('is-attention', needsAttention)
    }

    card.append(el('p', 'admin-stat-card__label', def.label))
    const figure = el('p', 'admin-stat-card__value', String(value))
    figure.setAttribute('data-stat', def.key)
    card.append(figure)
    card.append(el('p', 'admin-stat-card__hint', def.hint))

    if (def.pending && needsAttention) {
      const meta = el('div', 'admin-stat-card__meta')
      meta.append(createBadge({ status: 'pending', label: 'Needs review' }))
      const feedLink = el('a', 'admin-stat-card__feed-link')
      feedLink.setAttribute('href', '/admin/feed')
      feedLink.setAttribute('data-link', '')
      feedLink.setAttribute('data-action', 'open-feed')
      feedLink.append('Open feed', createIcon('arrow-right', { className: 'admin-stat-card__feed-icon' }))
      meta.append(feedLink)
      card.append(meta)
    }
    return card
  }

  function renderLoading() {
    body.replaceChildren()
    const wrap = el('div', 'admin-overview__loading')
    wrap.setAttribute('data-overview-loading', '')
    wrap.setAttribute('aria-busy', 'true')
    const label = el('p', 'admin-overview__loading-label', 'Acquiring signal…')
    label.setAttribute('role', 'status')
    wrap.append(
      label,
      createSkeleton({
        lines: 2,
        count: 4,
        label: 'Loading overview',
        className: 'admin-overview__skeleton',
      }),
    )
    body.append(wrap)
    setLive('Loading overview…')
  }

  function renderError() {
    body.replaceChildren()
    const panel = el('article', 'hth-panel admin-overview__error')
    panel.setAttribute('data-overview-error', '')
    const glyph = el('span', 'admin-overview__error-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('info'))
    panel.append(glyph, el('h2', 'admin-overview__error-title', 'Signal lost'))
    panel.append(
      el('p', 'admin-overview__error-body', 'Signal lost. Check your connection and retry.'),
    )
    const row = el('div', 'admin-overview__error-actions')
    row.append(createButton({
      label: 'Retry',
      variant: 'primary',
      attrs: { 'data-action': 'retry-overview' },
      onClick: () => { void load() },
    }))
    panel.append(row)
    body.append(panel)
    setStatus('Could not load the overview. Check your connection and retry.', { error: true })
    setLive('Signal lost. Check your connection and retry.')
  }

  function renderPayload(payload) {
    lastGood = payload
    body.replaceChildren()

    const grid = el('div', 'admin-overview__grid')
    grid.setAttribute('data-overview-grid', '')
    for (const def of STAT_DEFS) grid.append(statCard(def, payload))
    body.append(grid)

    if (countOf(payload, 'team_count') === 0) {
      const empty = el('article', 'hth-panel admin-overview__empty')
      empty.setAttribute('data-overview-empty', '')
      const glyph = el('span', 'admin-overview__empty-glyph')
      glyph.setAttribute('aria-hidden', 'true')
      glyph.append(createIcon('star'))
      empty.append(glyph, el('h2', 'admin-overview__empty-title', 'No teams yet'))
      empty.append(
        el(
          'p',
          'admin-overview__empty-body',
          'Registered teams will appear here as soon as they join with the join code.',
        ),
      )
      body.append(empty)
    }

    setStatus('Overview updated.')
    setLive(
      `Overview updated. ${countOf(payload, 'team_count')} registered teams, `
      + `${countOf(payload, 'total_solves')} total solves, `
      + `${countOf(payload, 'pending_count')} pending verifications, `
      + `${countOf(payload, 'active_teams')} active teams.`,
    )
  }

  async function load({ silent = false } = {}) {
    if (disposed) return
    if (inFlight) return inFlight

    const version = ++loadVersion
    if (!silent && !lastGood) renderLoading()
    setBusy(true)

    inFlight = (async () => {
      try {
        const payload = await admin.getOverview()
        if (disposed || version !== loadVersion) return
        renderPayload(payload)
      } catch {
        if (disposed || version !== loadVersion) return
        if (lastGood) {
          // Keep the last reading on screen; only the status line changes.
          setStatus('Refresh failed. Showing the last reading.', { error: true })
          setLive('Refresh failed. Showing the last reading.')
        } else {
          renderError()
        }
      } finally {
        if (version === loadVersion) {
          inFlight = null
          setBusy(false)
        }
      }
    })()
    return inFlight
  }

  /*
   * RF12 realtime (admin:overview): hints are debounced and call the
   * silent refetch; payloads are never rendered directly. The 30s
   * interval + focus fallback always runs alongside realtime (see
   * OVERVIEW_REFRESH_MS) via the wiring helper. The cleanup below tears
   * the subscription down with the timers.
   */
  function refetchOverviewSilent() {
    return load({ silent: true })
  }
  container.refetchOverviewSilent = refetchOverviewSilent

  const disposeRealtime = wireRealtimeRefetch({
    // `realtime` is accessed inside the closure so a partial facade
    // degrades to fallback-only (the helper catches) instead of throwing.
    subscribe: (handlers) =>
      typeof realtime?.subscribeAdmin === 'function'
        ? realtime.subscribeAdmin(ADMIN_OVERVIEW_CHANNEL, handlers)
        : null,
    refetch: () => refetchOverviewSilent(),
    fallbackIntervalMs: OVERVIEW_REFRESH_MS,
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

/* ------------------------------------------------------------------ */
/* Verification feed (RF15)                                            */
/* ------------------------------------------------------------------ */

/**
 * Pending-row accessors. The kept adapter contract
 * (`pending_submissions_view` / mock `getMockPendingSubmissions`) returns
 * `submission_id, team_id, display_name, question_id, question_title,
 * kind, answer_text, check_source, created_at`; the accessors also accept
 * the camelCase spellings so a future adapter tweak cannot blank a column.
 * `answer_text` is the team's own submitted answer — shown exactly as the
 * pre-redo feed showed it; accepted answers never arrive in this payload.
 */
function feedKindOf(row) {
  const kind = String(row?.kind ?? '').trim().toLowerCase()
  if (kind === 'pointing') return 'pointing'
  if (kind === 'answer' || kind === 'answers') return 'answer'
  return kind || 'answer'
}

function feedSubmissionId(row) {
  return row?.submission_id ?? row?.submissionId ?? row?.id ?? ''
}

function feedTeamName(row) {
  return String(row?.display_name ?? row?.team_name ?? row?.teamName ?? row?.displayName ?? 'Unknown team')
}

function feedQuestionTitle(row) {
  return String(row?.question_title ?? row?.questionTitle ?? row?.title ?? 'Unknown question')
}

function feedAnswerText(row) {
  const value = row?.answer_text ?? row?.answerText ?? row?.answer ?? null
  return value == null || value === '' ? null : String(value)
}

function feedSubmittedAt(row) {
  return row?.created_at ?? row?.submitted_at ?? row?.submittedAt ?? null
}

function feedAttemptsLabel(row) {
  const usedRaw =
    row?.attempts_used ?? row?.attemptsUsed ?? row?.attempt_number ?? row?.attempts ?? row?.attempt
  if (usedRaw == null || usedRaw === '') return null
  const used = Number(usedRaw)
  if (!Number.isFinite(used)) return null
  const maxRaw = row?.max_attempts ?? row?.maxAttempts
  const max = maxRaw == null || maxRaw === '' ? null : Number(maxRaw)
  return max != null && Number.isFinite(max) ? `${used} of ${max}` : `${used}`
}

function formatFeedTime(value) {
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

function feedSuccessMessage(result, kind, decision) {
  const fromAdapter = typeof result?.message === 'string' ? result.message.trim() : ''
  if (fromAdapter) return fromAdapter
  if (decision === 'approve') {
    return kind === 'pointing'
      ? 'Pointing approved. The bonus was awarded once.'
      : 'Answer approved. The question is solved and its points awarded.'
  }
  return kind === 'pointing'
    ? 'Pointing rejected. The team can request another check.'
    : 'Answer rejected. The note was sent to the team.'
}

function renderFeed(container) {
  let disposed = false
  let loadVersion = 0
  let inFlight = null
  let hasLoaded = false
  let rows = []
  let dialog = null
  let dialogOpen = false
  let reviewInFlight = false
  let busyBlockers = null
  const filterState = { kind: 'all', query: '' }

  container.replaceChildren()

  const section = el('section', 'admin-feed')
  section.setAttribute('data-admin-feed', '')
  section.setAttribute('aria-busy', 'false')
  container.append(section)

  const live = el('p', 'sr-only')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('data-feed-live', '')

  const head = el('div', 'admin-feed__head')
  const headings = el('div', 'admin-feed__headings')
  headings.append(el('p', 'admin-feed__eyebrow', 'Control Room'))
  const heading = el('h1', 'admin-feed__title', 'Verification feed')
  heading.setAttribute('tabindex', '-1')
  headings.append(heading)
  headings.append(
    el(
      'p',
      'admin-feed__lead',
      'Pending answers and pointing checks, oldest first. Approve to solve or award the bonus, or reject with a note for the team.',
    ),
  )
  head.append(headings)

  const refreshButton = createButton({
    label: 'Refresh',
    variant: 'secondary',
    attrs: { 'data-action': 'refresh-feed' },
    onClick: () => { void load() },
  })
  const headActions = el('div', 'admin-feed__actions')
  headActions.append(refreshButton)
  head.append(headActions)

  const status = el('p', 'admin-feed__status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('data-feed-status', '')
  status.hidden = true

  /* Filters: kind select + team/question search, applied client-side
     over the loaded list (no refetch while typing). */
  feedSequence += 1
  const kindSelectId = `admin-feed-kind-${feedSequence}`
  const kindField = el('div', 'admin-feed__kind-field')
  const kindLabel = el('label', 'admin-feed__kind-label', 'Kind')
  kindLabel.setAttribute('for', kindSelectId)
  const kindSelect = el('select', 'admin-feed__kind-select')
  kindSelect.setAttribute('id', kindSelectId)
  kindSelect.setAttribute('name', 'feedKind')
  kindSelect.setAttribute('data-feed-kind-filter', '')
  for (const [value, label] of [
    ['all', 'All submissions'],
    ['answer', 'Answers'],
    ['pointing', 'Pointing checks'],
  ]) {
    const option = el('option', null, label)
    option.setAttribute('value', value)
    kindSelect.append(option)
  }
  kindField.append(kindLabel, kindSelect)

  const searchField = createInput({
    label: 'Search teams or questions',
    name: 'feedSearch',
    type: 'search',
    placeholder: 'Team or question',
    className: 'admin-feed__search-field',
    attrs: { 'data-feed-search': '' },
  })
  const searchInput = searchField.input

  const count = el('p', 'admin-feed__count')
  count.setAttribute('data-feed-count', '')

  const filters = el('div', 'admin-feed__filters')
  filters.setAttribute('data-feed-filters', '')
  filters.append(kindField, searchField, count)

  const body = el('div', 'admin-feed__body')
  body.setAttribute('data-feed-body', '')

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
    return rows.filter((row) => {
      if (filterState.kind !== 'all' && feedKindOf(row) !== filterState.kind) return false
      if (!query) return true
      return (
        feedTeamName(row).toLowerCase().includes(query) ||
        feedQuestionTitle(row).toLowerCase().includes(query)
      )
    })
  }

  function updateCount(shown) {
    if (!hasLoaded) {
      count.textContent = ''
      return
    }
    count.textContent =
      shown === rows.length
        ? `${rows.length} waiting for review`
        : `Showing ${shown} of ${rows.length} waiting`
  }

  function applyFilters() {
    if (disposed || !hasLoaded) return
    renderList()
    setLive(`${filteredRows().length} of ${rows.length} submissions shown.`)
  }

  function kindCell(row) {
    const kind = feedKindOf(row)
    const wrap = el('span', 'admin-feed__kind')
    wrap.setAttribute('data-feed-kind', kind)
    wrap.append(
      kind === 'pointing'
        ? createBadge({ status: 'solved', label: 'Pointing', icon: 'star' })
        : createBadge({ status: 'pending', label: 'Answer' }),
    )
    return wrap
  }

  function submissionCell(row) {
    if (feedKindOf(row) === 'pointing') {
      return el('span', 'admin-feed__pointing-note', 'Pointing check requested')
    }
    const answer = feedAnswerText(row)
    const cell = el('span', 'admin-feed__answer')
    cell.textContent = answer ? `"${answer}"` : '—'
    return cell
  }

  function submittedCell(row) {
    const raw = feedSubmittedAt(row)
    const cell = el('time', 'admin-feed__submitted')
    if (raw == null || raw === '') {
      cell.textContent = '—'
      return cell
    }
    cell.setAttribute('datetime', String(raw))
    cell.textContent = formatFeedTime(raw)
    return cell
  }

  function rowActions(row) {
    const kind = feedKindOf(row)
    const id = String(feedSubmissionId(row))
    const team = feedTeamName(row)
    const question = feedQuestionTitle(row)
    const wrap = el('div', 'admin-feed__row-actions')
    wrap.append(
      createButton({
        label: 'Approve',
        variant: 'primary',
        className: 'admin-feed__approve',
        ariaLabel: `Approve submission from ${team} for ${question}`,
        attrs: { 'data-action': 'approve-submission', 'data-submission-id': id, 'data-kind': kind },
        onClick: () => openReview(row, 'approve'),
      }),
      createButton({
        label: 'Reject',
        variant: 'destructive',
        className: 'admin-feed__reject',
        ariaLabel: `Reject submission from ${team} for ${question}`,
        attrs: { 'data-action': 'reject-submission', 'data-submission-id': id, 'data-kind': kind },
        onClick: () => openReview(row, 'reject'),
      }),
    )
    return wrap
  }

  function renderLoading() {
    body.replaceChildren()
    const wrap = el('div', 'admin-feed__loading')
    wrap.setAttribute('data-feed-loading', '')
    wrap.setAttribute('aria-busy', 'true')
    const label = el('p', 'admin-feed__loading-label', 'Acquiring signal…')
    label.setAttribute('role', 'status')
    wrap.append(
      label,
      createSkeleton({
        lines: 3,
        count: 3,
        label: 'Loading verification feed',
        className: 'admin-feed__skeleton',
      }),
    )
    body.append(wrap)
    updateCount(0)
    setLive('Loading verification feed…')
  }

  function renderError() {
    body.replaceChildren()
    const panel = el('article', 'hth-panel admin-feed__error')
    panel.setAttribute('data-feed-error', '')
    const glyph = el('span', 'admin-feed__error-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('info'))
    panel.append(glyph, el('h2', 'admin-feed__error-title', 'Signal lost'))
    panel.append(
      el('p', 'admin-feed__error-body', 'Signal lost. Check your connection and retry.'),
    )
    const row = el('div', 'admin-feed__error-actions')
    row.append(createButton({
      label: 'Retry',
      variant: 'primary',
      attrs: { 'data-action': 'retry-feed' },
      onClick: () => { void load() },
    }))
    panel.append(row)
    body.append(panel)
    setStatus('Could not load the verification feed. Check your connection and retry.', { error: true })
    setLive('Signal lost. Check your connection and retry.')
  }

  function renderEmpty() {
    body.replaceChildren()
    const panel = el('article', 'hth-panel admin-feed__empty')
    panel.setAttribute('data-feed-empty', '')
    const glyph = el('span', 'admin-feed__empty-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('star'))
    panel.append(glyph)
    panel.append(el('p', 'admin-feed__empty-message', 'All clear. No submissions waiting.'))
    panel.append(
      el(
        'p',
        'admin-feed__empty-hint',
        'New answers and pointing checks will appear here as teams submit them.',
      ),
    )
    body.append(panel)
    updateCount(0)
  }

  function renderFilteredEmpty() {
    body.replaceChildren()
    const panel = el('article', 'hth-panel admin-feed__filtered-empty')
    panel.setAttribute('data-feed-filtered-empty', '')
    const glyph = el('span', 'admin-feed__empty-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('star'))
    panel.append(glyph)
    panel.append(el('p', 'admin-feed__empty-message', 'No submissions match these filters.'))
    panel.append(
      el('p', 'admin-feed__empty-hint', 'Try a different kind, or clear the search.'),
    )
    const row = el('div', 'admin-feed__error-actions')
    row.append(createButton({
      label: 'Clear filters',
      variant: 'secondary',
      attrs: { 'data-action': 'clear-feed-filters' },
      onClick: () => {
        filterState.kind = 'all'
        filterState.query = ''
        kindSelect.value = 'all'
        searchInput.value = ''
        if (hasLoaded && !disposed) renderList()
        setLive(`${rows.length} submissions shown.`)
        try { kindSelect.focus() } catch { /* detached control */ }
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
    const columns = [
      { key: 'display_name', label: 'Team', render: (row) => {
        const cell = el('span', 'admin-feed__team')
        cell.textContent = feedTeamName(row)
        return cell
      } },
      { key: 'question_title', label: 'Question', render: (row) => {
        const cell = el('span', 'admin-feed__question')
        cell.textContent = feedQuestionTitle(row)
        return cell
      } },
      { key: 'kind', label: 'Type', render: (row) => kindCell(row) },
      { key: 'answer_text', label: 'Submission', render: (row) => submissionCell(row) },
      { key: 'created_at', label: 'Submitted', render: (row) => submittedCell(row) },
    ]
    // Attempts are only in some payloads; the column appears when any
    // loaded row carries them, instead of a column of dashes.
    if (rows.some((row) => feedAttemptsLabel(row) != null)) {
      columns.push({ key: 'attempts', label: 'Attempts', render: (row) => {
        const labelText = feedAttemptsLabel(row)
        const cell = el('span', 'admin-feed__attempts')
        cell.textContent = labelText ?? '—'
        return cell
      } })
    }
    columns.push({ key: 'actions', label: 'Actions', render: (row) => rowActions(row) })

    body.append(createTable({
      caption: 'Pending submissions — oldest first',
      columns,
      rows: shown,
      className: 'admin-feed__table',
    }))
  }

  function renderPayload(payload) {
    hasLoaded = true
    rows = Array.isArray(payload) ? payload : []
    renderList()
    const shown = rows.length === 0 ? 0 : filteredRows().length
    setStatus(
      rows.length === 0
        ? 'Feed updated. All clear — no submissions waiting.'
        : `Feed updated. ${rows.length} waiting for review.`,
    )
    setLive(
      rows.length === 0
        ? 'Verification feed updated. All clear. No submissions waiting.'
        : `Verification feed updated. Showing ${shown} of ${rows.length} submissions waiting.`,
    )
  }

  async function load({ silent = false, force = false } = {}) {
    if (disposed) return false
    if (inFlight && !force) return inFlight

    const version = ++loadVersion
    if (!silent && !hasLoaded) renderLoading()
    setBusyLoad(true)

    inFlight = (async () => {
      try {
        const payload = await admin.listPendingSubmissions()
        if (disposed || version !== loadVersion) return false
        renderPayload(payload)
        return true
      } catch {
        if (disposed || version !== loadVersion) return false
        if (hasLoaded) {
          // Keep the last reading on screen; only the status line changes.
          setStatus('Refresh failed. Showing the last reading.', { error: true })
          setLive('Refresh failed. Showing the last reading.')
        } else {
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

  /* --- Review dialogs (approve / reject with a required note) --- */

  function removeBusyBlockers() {
    if (!busyBlockers) return
    document.removeEventListener('keydown', busyBlockers.onKeydown, true)
    busyBlockers.dialog.removeEventListener('click', busyBlockers.onClick, true)
    busyBlockers = null
  }

  function installBusyBlockers(currentDialog) {
    if (busyBlockers) return
    const onKeydown = (event) => {
      // While a review is in flight the dialog must not close under it:
      // the primitive's Escape would otherwise hide the panel mid-call.
      if (reviewInFlight && event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    const onClick = (event) => {
      if (!reviewInFlight) return
      event.preventDefault()
      event.stopPropagation()
    }
    document.addEventListener('keydown', onKeydown, true)
    currentDialog.addEventListener('click', onClick, true)
    busyBlockers = { dialog: currentDialog, onKeydown, onClick }
  }

  function openReview(row, decision) {
    if (disposed || reviewInFlight || dialogOpen) return

    const kind = feedKindOf(row)
    const team = feedTeamName(row)
    const question = feedQuestionTitle(row)
    const submissionId = String(feedSubmissionId(row))
    const isApprove = decision === 'approve'

    const wrap = el('div', 'admin-feed-review')
    const summary = el('p', 'admin-feed-review__summary')
    const teamStrong = el('strong', 'admin-feed-review__team', team)
    summary.append(teamStrong, ` — ${question}`)
    wrap.append(summary)

    if (kind === 'pointing') {
      wrap.append(el('p', 'admin-feed-review__meta', 'Pointing check requested for a solved question.'))
    } else {
      const answerLine = el('p', 'admin-feed-review__meta')
      const answer = feedAnswerText(row)
      const answerSpan = el('span', 'admin-feed-review__answer')
      answerSpan.textContent = answer ? `"${answer}"` : '—'
      answerLine.append('Submitted answer: ', answerSpan)
      wrap.append(answerLine)
    }

    const submittedRaw = feedSubmittedAt(row)
    const attempts = feedAttemptsLabel(row)
    const metaBits = []
    if (submittedRaw != null && submittedRaw !== '') metaBits.push(formatFeedTime(submittedRaw))
    if (attempts) metaBits.push(`Attempts: ${attempts}`)
    if (metaBits.length) {
      wrap.append(el('p', 'admin-feed-review__meta admin-feed-review__meta--dim', metaBits.join(' · ')))
    }

    const consequence = isApprove
      ? kind === 'pointing'
        ? `Approving awards the pointing bonus to ${team} once for “${question}”.`
        : `Approving solves “${question}” for ${team} and awards its points once.`
      : kind === 'pointing'
        ? `Rejecting means no bonus is awarded for “${question}”. ${team} can request another pointing check.`
        : `Rejecting returns this to ${team} with your note. The attempt is already consumed: the question reopens if attempts remain, or fails if none are left.`
    wrap.append(el('p', 'admin-feed-review__consequence', consequence))

    let noteField = null
    let noteInput = null
    if (!isApprove) {
      noteField = createInput({
        label: 'Note for the team (required)',
        name: 'rejectNote',
        type: 'textarea',
        rows: 3,
        required: true,
        placeholder: 'Explain what to try next…',
        hint: 'Required. The team will see this note.',
        className: 'admin-feed-review__note-field',
        attrs: { 'data-feed-reject-note': '' },
      })
      noteInput = noteField.input
      noteInput.addEventListener('input', () => {
        if (noteInput.value.trim()) noteField.clearError()
      })
      wrap.append(noteField)
    }

    const reviewError = el('p', 'admin-feed-review__error')
    reviewError.setAttribute('role', 'alert')
    reviewError.setAttribute('data-feed-review-error', '')
    reviewError.hidden = true
    wrap.append(reviewError)

    let confirmButton = null
    let cancelButton = null

    function setReviewBusy(next) {
      if (confirmButton) {
        confirmButton.disabled = next
        confirmButton.textContent = next
          ? (isApprove ? 'Approving…' : 'Rejecting…')
          : (isApprove ? 'Approve' : 'Reject')
      }
      if (cancelButton) cancelButton.disabled = next
      if (noteInput) noteInput.disabled = next
      const current = dialog
      if (current) {
        try { current.closeButton.disabled = next } catch { /* detached control */ }
        try { current.panel.setAttribute('aria-busy', String(next)) } catch { /* detached panel */ }
      }
      if (next && current) installBusyBlockers(current)
      else removeBusyBlockers()
    }

    async function confirmReview() {
      if (disposed || reviewInFlight || !dialog) return

      let note = null
      if (!isApprove) {
        note = noteInput.value.trim()
        if (!note) {
          noteField.setError('Add a note for the team before rejecting.')
          try { noteInput.focus() } catch { /* detached control */ }
          return
        }
      }

      const currentDialog = dialog
      reviewInFlight = true
      reviewError.textContent = ''
      reviewError.hidden = true
      setReviewBusy(true)

      let result
      try {
        result = isApprove
          ? await admin.reviewSubmission(submissionId, { decision: 'approve' })
          : await admin.reviewSubmission(submissionId, { decision: 'reject', note })
      } catch {
        if (disposed) return
        reviewInFlight = false
        setReviewBusy(false)
        reviewError.textContent =
          'Could not review this submission. Refresh the feed and try again.'
        reviewError.hidden = false
        setLive('Could not review this submission. Refresh the feed and try again.')
        try { confirmButton.focus() } catch { /* detached control */ }
        return
      }

      if (disposed) return
      reviewInFlight = false
      setReviewBusy(false)
      try { currentDialog.hide() } catch { /* dialog already gone */ }

      // Refetch so the reviewed row leaves the queue from the adapter's
      // own reading, not from an optimistic local edit.
      await load({ silent: true, force: true })
      if (disposed) return

      const message = feedSuccessMessage(result, kind, decision)
      setStatus(message)
      setLive(message)
      showToast(message)
      try { heading.focus() } catch { /* detached control */ }
    }

    cancelButton = createButton({
      label: 'Cancel',
      variant: 'secondary',
      attrs: { 'data-action': 'cancel-review' },
      onClick: () => {
        if (reviewInFlight) return
        dialog?.hide()
      },
    })
    confirmButton = createButton({
      label: isApprove ? 'Approve' : 'Reject',
      variant: isApprove ? 'primary' : 'destructive',
      className: 'admin-feed-review__confirm',
      attrs: {
        'data-action': isApprove ? 'confirm-approve' : 'confirm-reject',
        'data-submission-id': submissionId,
      },
      onClick: () => { void confirmReview() },
    })
    const actions = el('div', 'admin-feed-review__actions')
    actions.append(cancelButton, confirmButton)
    wrap.append(actions)

    const created = createDialog({
      title: isApprove ? 'Approve submission' : 'Reject submission',
      children: wrap,
      className: 'admin-feed-dialog-scrim',
      panelClassName: 'admin-feed-dialog',
      onClose: () => {
        dialogOpen = false
        if (dialog === created) dialog = null
        removeBusyBlockers()
      },
    })
    created.setAttribute('data-feed-review-dialog', '')
    if (isApprove) created.setAttribute('data-feed-approve-dialog', '')
    else created.setAttribute('data-feed-reject-dialog', '')
    dialog = created

    section.append(created)
    dialogOpen = true
    created.show()
    try {
      if (!isApprove && noteInput) noteInput.focus()
      else confirmButton.focus()
    } catch { /* detached control */ }
  }

  kindSelect.addEventListener('change', () => {
    filterState.kind = kindSelect.value || 'all'
    applyFilters()
  })
  kindSelect.addEventListener('input', () => {
    filterState.kind = kindSelect.value || 'all'
    applyFilters()
  })
  searchInput.addEventListener('input', () => {
    filterState.query = searchInput.value
    applyFilters()
  })

  /*
   * RF12 realtime (admin:feed): hints are debounced and call
   * `refetchFeedSilent`, which still skips while a review dialog is open
   * or a review is in flight, so the list cannot swap under the modal.
   * The 30s interval + focus fallback always runs alongside realtime
   * via the wiring helper; the cleanup below tears the subscription
   * down with the timers.
   */
  function refetchFeedSilent() {
    if (disposed || document.hidden || dialogOpen || reviewInFlight) {
      return Promise.resolve(false)
    }
    return load({ silent: true })
  }
  container.refetchFeedSilent = refetchFeedSilent

  const disposeRealtime = wireRealtimeRefetch({
    subscribe: (handlers) =>
      typeof realtime?.subscribeAdmin === 'function'
        ? realtime.subscribeAdmin(ADMIN_FEED_CHANNEL, handlers)
        : null,
    refetch: () => refetchFeedSilent(),
    fallbackIntervalMs: FEED_REFRESH_MS,
    fallbackWhileDisconnectedOnly: false,
  })

  void load()

  return () => {
    if (disposed) return
    disposed = true
    loadVersion += 1
    disposeRealtime()
    removeBusyBlockers()
    reviewInFlight = false
    dialogOpen = false
    if (dialog) {
      const current = dialog
      dialog = null
      try { current.hide() } catch { /* dialog already gone */ }
      try { current.remove() } catch { /* dialog already gone */ }
    }
  }
}

export const renderFeedScreen = renderFeed

/* ------------------------------------------------------------------ */
/* Placeholder screens (RF16/RF17/T19 replace these mounts)            */
/* ------------------------------------------------------------------ */

function placeholderMount({ id, title, lead }) {
  return (container, context = {}) => {
    container.replaceChildren()
    const panel = el('article', 'hth-panel admin-placeholder-screen')
    panel.setAttribute('data-admin-placeholder', id)
    panel.setAttribute('data-screen', id)

    const glyph = el('span', 'admin-placeholder-screen__glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('star'))
    panel.append(glyph, el('h2', 'admin-placeholder-screen__title', title))

    if (context?.id) {
      panel.append(el('p', 'admin-placeholder-screen__context', `Team ${context.id}`))
    }
    panel.append(el('p', 'admin-placeholder-screen__lead', lead))
    panel.append(
      el(
        'p',
        'admin-placeholder-screen__note',
        'This screen arrives next — the shell, navigation and sign-in are live.',
      ),
    )
    container.append(panel)
    return () => {}
  }
}

/**
 * Screen registry. RF15–RF17/T19: swap a placeholder `mount` for the real
 * renderer; the gate, shell and routes around it stay unchanged.
 */
export const SCREENS = {
  overview: {
    id: 'overview',
    label: 'Overview',
    nav: 'overview',
    mount: renderOverview,
  },
  teams: {
    id: 'teams',
    label: 'Teams',
    nav: 'teams',
    mount: renderTeamsList,
  },
  'team-detail': {
    id: 'team-detail',
    label: 'Team progress',
    nav: 'teams',
    mount: renderTeamDetail,
  },
  content: {
    id: 'content',
    label: 'Content',
    nav: 'content',
    mount: renderContent,
  },
  settings: {
    id: 'settings',
    label: 'Game settings',
    nav: 'settings',
    mount: renderSettings,
  },
  feed: {
    id: 'feed',
    label: 'Feed',
    nav: 'feed',
    mount: renderFeed,
  },
  history: {
    id: 'history',
    label: 'History',
    nav: 'history',
    mount: renderHistory,
  },
}

export const ADMIN_SCREENS = SCREENS
export const renderOverviewScreen = renderOverview

/* ------------------------------------------------------------------ */
/* Signed-in shell                                                     */
/* ------------------------------------------------------------------ */

function renderSignedIn(root, session, { screen, context, onLogoutComplete }) {
  let disposed = false
  let loggingOut = false

  const screenDef = SCREENS[screen] ?? SCREENS.overview

  const slot = el('div', 'admin-screen-slot')
  slot.setAttribute('data-admin-screen-slot', '')
  slot.dataset.screen = screenDef.id
  if (context?.id) slot.dataset.teamId = String(context.id)

  async function handleLogout() {
    if (disposed || loggingOut) return
    loggingOut = true
    logoutStatus.textContent = ''
    try { shell.logoutButton.disabled = true } catch { /* detached control */ }
    try {
      await admin.logout()
    } catch {
      loggingOut = false
      if (!disposed) {
        try { shell.logoutButton.disabled = false } catch { /* detached control */ }
        logoutStatus.textContent = 'Could not sign out. Try again.'
      }
      return
    }
    // If the adapter emitted onChange, the gate has already swapped this
    // shell for the login screen and `disposed` is true. Otherwise the
    // logout callback asks the gate to fall back to login ourselves.
    if (!disposed && typeof onLogoutComplete === 'function') onLogoutComplete()
  }

  const shell = createAdminShell({
    active: screenDef.nav,
    onLogout: () => { void handleLogout() },
    children: slot,
  })
  root.append(shell)

  const logoutStatus = el('p', 'sr-only')
  logoutStatus.setAttribute('role', 'status')
  logoutStatus.setAttribute('aria-live', 'polite')
  logoutStatus.setAttribute('data-admin-logout-status', '')
  shell.content.append(logoutStatus)

  let screenCleanup = null
  try {
    screenCleanup = screenDef.mount(slot, context ?? {})
  } catch {
    screenCleanup = null
  }

  return () => {
    if (disposed) return
    disposed = true
    try { screenCleanup?.() } catch { /* screen already gone */ }
    try { shell.destroy() } catch { /* shell already gone */ }
  }
}

/* ------------------------------------------------------------------ */
/* Gate                                                                */
/* ------------------------------------------------------------------ */

export function renderAdmin(root, { screen = 'overview', context = {} } = {}) {
  const resolvedScreen = SCREENS[screen] ? screen : 'overview'

  let disposed = false
  let unsubscribe = null
  let currentCleanup = null
  let currentView = null
  let currentKey = null

  function runCleanup() {
    const cleanup = currentCleanup
    currentCleanup = null
    try { cleanup?.() } catch { /* view already gone */ }
  }

  function replaceWith(view, key, mount) {
    if (disposed) return
    if (currentView === view && (view !== 'shell' || currentKey === key)) return
    runCleanup()
    root.replaceChildren()
    currentView = view
    currentKey = key || null
    const cleanup = mount()
    currentCleanup = typeof cleanup === 'function' ? cleanup : null
  }

  function showLoading() {
    replaceWith('loading', null, () => renderAdminLoading(root))
  }

  function showLogin() {
    replaceWith('login', null, () => renderLogin(root, {
      onSuccess: (session) => showShell(session),
    }))
  }

  function showShell(session) {
    if (!isAdminSession(session)) {
      showLogin()
      return
    }
    replaceWith('shell', sessionKeyFor(session), () => renderSignedIn(root, session, {
      screen: resolvedScreen,
      context,
      onLogoutComplete: () => showLogin(),
    }))
  }

  // Honour an adapter-level session subscription when one exists; both
  // current adapters omit it, so the callbacks above drive transitions.
  try {
    if (typeof admin.onChange === 'function') {
      const maybeUnsubscribe = admin.onChange((session) => {
        if (disposed) return
        if (isAdminSession(session)) showShell(session)
        else showLogin()
      })
      unsubscribe = typeof maybeUnsubscribe === 'function' ? maybeUnsubscribe : null
    }
  } catch {
    unsubscribe = null
  }

  showLoading()

  let initialSession
  try {
    initialSession = admin.getSession()
  } catch {
    initialSession = null
  }
  Promise.resolve(initialSession)
    .then((session) => {
      if (disposed || currentView !== 'loading') return
      if (isAdminSession(session)) showShell(session)
      else showLogin()
    })
    .catch(() => {
      if (disposed || currentView !== 'loading') return
      showLogin()
    })

  let cleaned = false
  return () => {
    if (cleaned) return
    cleaned = true
    disposed = true
    try { unsubscribe?.() } catch { /* already unsubscribed */ }
    runCleanup()
  }
}
