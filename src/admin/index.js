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
 * `SCREENS` is the extension point for RF15 (feed), RF16 (teams), RF17
 * (history) and T19 (content): replace a placeholder `mount` with the real
 * screen renderer — `mount(slot, context)` returns a cleanup function.
 */
import { admin, isMockMode } from '../lib/api/index.js'
import { MOCK_ADMIN_KEY } from '../lib/api/mock/fixtures.js'
import markUrl from '../assets/ibac-mark.png'
import { createBadge } from '../components/badge.js'
import { createButton } from '../components/button.js'
import { createIcon } from '../components/icon.js'
import { createInput } from '../components/input.js'
import { createPanel } from '../components/panel.js'
import { createSkeleton } from '../components/skeleton.js'
import { createAdminShell } from './shell.js'

/** Generic sign-in failure copy — identical for every failed attempt. */
export const ADMIN_LOGIN_ERROR =
  'Admin sign-in failed. Check your access key and try again.'

/** Overview auto-refresh period until the RF12 realtime hook replaces it. */
export const OVERVIEW_REFRESH_MS = 30_000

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
  // adapter is the only backend that accepts it (see fixtures.js).
  if (mockModeEnabled()) {
    const hint = el('p', 'admin-login__mock-hint')
    hint.setAttribute('data-admin-mock-hint', '')
    const code = el('code', null, MOCK_ADMIN_KEY)
    hint.append('Mock mode demo access key: ', code)
    column.append(hint)
  }

  column.append(
    el(
      'p',
      'admin-login__note',
      'The access key is exchanged for a session and never stored on this device.',
    ),
  )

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
   * RF12 realtime hook: this 30s interval + focus refetch is the fallback
   * until RF12 wires `realtime.subscribeAdmin('admin:overview', …)` to call
   * `load({ silent: true })` on changes. The cleanup below is where the
   * subscription will be torn down alongside the timers.
   */
  function refetchOverviewSilent() {
    return load({ silent: true })
  }
  container.refetchOverviewSilent = refetchOverviewSilent

  function onFocus() {
    if (disposed || document.hidden) return
    void load({ silent: true })
  }

  const intervalId = setInterval(() => {
    if (disposed || document.hidden) return
    void load({ silent: true })
  }, OVERVIEW_REFRESH_MS)
  window.addEventListener('focus', onFocus)

  void load()

  return () => {
    if (disposed) return
    disposed = true
    loadVersion += 1
    clearInterval(intervalId)
    window.removeEventListener('focus', onFocus)
  }
}

/* ------------------------------------------------------------------ */
/* Placeholder screens (RF15/RF16/RF17/T19 replace these mounts)       */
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
    mount: placeholderMount({
      id: 'teams',
      title: 'Teams',
      lead: 'Every team with its current section, solves, attempts and points — plus the reset and unlock controls.',
    }),
  },
  'team-detail': {
    id: 'team-detail',
    label: 'Team progress',
    nav: 'teams',
    mount: placeholderMount({
      id: 'team-detail',
      title: 'Team progress',
      lead: 'One team at a time: current section, solved questions, attempts, points and session state.',
    }),
  },
  content: {
    id: 'content',
    label: 'Content',
    nav: 'content',
    mount: placeholderMount({
      id: 'content',
      title: 'Content',
      lead: 'Sections, questions, story pages and accepted answers, edited live from the database.',
    }),
  },
  feed: {
    id: 'feed',
    label: 'Feed',
    nav: 'feed',
    mount: placeholderMount({
      id: 'feed',
      title: 'Feed',
      lead: 'Pending answers and pointing checks, approved or rejected with a note for the team.',
    }),
  },
  history: {
    id: 'history',
    label: 'History',
    nav: 'history',
    mount: placeholderMount({
      id: 'history',
      title: 'History',
      lead: 'A log of every admin action: who did what, to which target, and when.',
    }),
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
