/**
 * Session gate for `/` (RF05).
 *
 * On mount the gate resolves the persisted session first and renders a
 * skeleton while it does — signed-in teams never flash the landing page.
 * Signed out, it renders the RF02 landing (with RF05 auth wiring); signed
 * in, it renders a minimal shell: the RF01 site header with the team name
 * and a LOGOUT action, the RF10 header map slot (revealed by the menu
 * when `getTeamState().map` reports revealed points), and the RF07 hunt
 * menu (src/sections/menu.js) in the main.
 *
 * Transitions are driven by `auth.onChange` plus the landing panel's
 * onAuthSuccess callback, so login/logout re-render without a reload even
 * if an adapter resolves before it emits. Mounting returns a cleanup that
 * unsubscribes and tears down whichever view is showing.
 */
import { auth } from '../lib/api/index.js'
import { createButton } from '../components/button.js'
import { createSkeleton } from '../components/skeleton.js'
import { createSiteHeader } from '../components/site-header.js'
import { renderLanding } from './landing.js'
import { renderMenu } from './menu.js'
import { startHeartbeat } from './heartbeat.js'

function userOf(session) {
  return session?.user ?? null
}

function displayNameFor(session) {
  const user = userOf(session)
  return user?.displayName || user?.username || 'Team'
}

function sessionKeyFor(session) {
  const user = userOf(session)
  return user?.id || user?.username || user?.displayName || 'signed-in'
}

function renderLoading(root) {
  const main = document.createElement('main')
  main.setAttribute('id', 'main')
  main.setAttribute('class', 'home-main')
  main.setAttribute('aria-busy', 'true')

  const wrap = document.createElement('div')
  wrap.setAttribute('class', 'wrap home-loading')
  wrap.setAttribute('data-home-loading', '')

  const label = document.createElement('p')
  label.setAttribute('class', 'home-loading__label')
  label.setAttribute('role', 'status')
  label.textContent = 'Acquiring signal…'
  wrap.append(label)
  wrap.append(createSkeleton({ lines: 3, count: 1, label: 'Loading' }))
  main.append(wrap)
  root.append(main)
  return () => {}
}

function renderSignedInShell(root, session, onLogoutComplete) {
  let disposed = false
  let loggingOut = false
  const displayName = displayNameFor(session)
  const stopHeartbeat = startHeartbeat()

  const skipLink = document.createElement('a')
  skipLink.setAttribute('class', 'skip-link')
  skipLink.setAttribute('href', '#main')
  skipLink.textContent = 'Skip to content'
  root.append(skipLink)

  const logoutButtons = []

  async function handleLogout() {
    if (disposed || loggingOut) return
    loggingOut = true
    setStatus('')
    for (const button of logoutButtons) {
      try { button.disabled = true } catch { /* detached control */ }
    }
    try {
      await auth.logout()
    } catch {
      loggingOut = false
      if (!disposed) {
        for (const button of logoutButtons) {
          try { button.disabled = false } catch { /* detached control */ }
        }
        setStatus('Could not sign out. Try again.')
      }
      return
    }
    // If the adapter emitted onChange, the gate has already swapped this
    // shell for the landing and `disposed` is true. Otherwise ask the gate
    // to fall back to the landing ourselves.
    if (!disposed && typeof onLogoutComplete === 'function') onLogoutComplete()
  }

  const headerLogoutButton = createButton({
    label: 'LOGOUT',
    variant: 'secondary',
    size: 'nav',
    className: 'site-header__action-btn home-menu__logout-btn',
    attrs: { 'data-action': 'logout' },
    onClick: () => { void handleLogout() },
  })
  logoutButtons.push(headerLogoutButton)

  const header = createSiteHeader({
    teamName: displayName,
    action: headerLogoutButton,
    showMap: true,
  })
  root.append(header)

  const main = document.createElement('main')
  main.setAttribute('id', 'main')
  main.setAttribute('class', 'home-main')
  root.append(main)

  const menu = document.createElement('div')
  menu.setAttribute('class', 'wrap home-menu')
  menu.setAttribute('data-home-menu', '')
  main.append(menu)

  const eyebrow = document.createElement('p')
  eyebrow.setAttribute('class', 'home-menu__eyebrow')
  eyebrow.textContent = 'Hunting the Heavens'
  menu.append(eyebrow)

  const title = document.createElement('h1')
  title.setAttribute('class', 'home-menu__title')
  title.textContent = displayName
  menu.append(title)

  // RF07 hunt menu replaces the RF05 placeholder note. The gate, header
  // and logout actions around it are unchanged. RF10: the menu reports
  // map state from `getTeamState().map`; the header map button (the
  // `[data-map-slot]` wrapper) is ALWAYS visible for signed-in teams
  // (user-directed: opening it before any point is revealed shows the
  // empty state) and its handler opens the menu's merged-map overlay.
  const menuSlot = document.createElement('div')
  menuSlot.setAttribute('class', 'home-menu__slot')
  menuSlot.setAttribute('data-menu-slot', '')
  menu.append(menuSlot)
  let menuCleanup = null
  try {
    menuCleanup = renderMenu(menuSlot, {
      // RF12: the session user id keys the team realtime channel; the
      // home gate resolved the session, so thread it through here.
      teamId: session?.user?.id ?? null,
      onMapAvailableChange: ({ openMap }) => {
        if (disposed) return
        try { header.setMapVisible?.(true, openMap ?? null) } catch { /* header gone */ }
      },
    })
  } catch {
    menuCleanup = null
  }

  const status = document.createElement('p')
  status.setAttribute('id', 'home-status')
  status.setAttribute('class', 'home-menu__status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.hidden = true
  menu.append(status)

  function setStatus(message) {
    status.textContent = message || ''
    status.hidden = !message
  }

  const actions = document.createElement('div')
  actions.setAttribute('class', 'home-menu__actions')
  const mainLogoutButton = createButton({
    label: 'LOGOUT',
    variant: 'secondary',
    className: 'home-menu__logout',
    attrs: { 'data-action': 'logout' },
    onClick: () => { void handleLogout() },
  })
  logoutButtons.push(mainLogoutButton)
  actions.append(mainLogoutButton)
  menu.append(actions)

  // The map slot is the header's `[data-map-slot]` wrapper (RF10); the
  // menu toggles it via the callback above. No second slot lives here.

  return () => {
    if (disposed) return
    disposed = true
    try { stopHeartbeat() } catch { /* already stopped */ }
    try { menuCleanup?.() } catch { /* menu already gone */ }
    header.destroy()
  }
}

export function renderHome(root) {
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
    if (currentView === view && (view !== 'signed-in' || currentKey === key)) return
    runCleanup()
    root.replaceChildren()
    currentView = view
    currentKey = key || null
    const cleanup = mount()
    currentCleanup = typeof cleanup === 'function' ? cleanup : null
  }

  function showLoading() {
    replaceWith('loading', null, () => renderLoading(root))
  }

  function showLanding() {
    replaceWith('landing', null, () => renderLanding(root, {
      onAuthSuccess: (session) => showSignedIn(session),
    }))
  }

  function showSignedIn(session) {
    replaceWith('signed-in', sessionKeyFor(session), () => (
      renderSignedInShell(root, session, () => showLanding())
    ))
  }

  try {
    const maybeUnsubscribe = auth.onChange((session) => {
      if (disposed) return
      if (session) showSignedIn(session)
      else showLanding()
    })
    unsubscribe = typeof maybeUnsubscribe === 'function' ? maybeUnsubscribe : null
  } catch {
    unsubscribe = null
  }

  showLoading()

  let initialSession
  try {
    initialSession = auth.getSession()
  } catch {
    initialSession = null
  }
  Promise.resolve(initialSession)
    .then((session) => {
      if (disposed || currentView !== 'loading') return
      if (session) showSignedIn(session)
      else showLanding()
    })
    .catch(() => {
      if (disposed || currentView !== 'loading') return
      showLanding()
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

export const renderHomeGate = renderHome
