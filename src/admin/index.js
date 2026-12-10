import { admin } from '../lib/api/index.js'
import { createAdminShell } from './shell.js'
import { renderAdminLogin } from './login.js'
import { renderAdminOverview } from './overview.js'
import { renderAdminFeed } from './feed.js'
import { renderAdminPlaceholder } from './placeholder.js'

/**
 * Admin route gate.
 *
 * Reads the persisted admin session, shows the access-key login when there is
 * none, and otherwise mounts the shell with the requested screen. The returned
 * cleanup is called by the router before the next render, so overview timers
 * and listeners never outlive the screen.
 */

const SCREENS = {
  overview: { id: 'overview', render: (region, options) => renderAdminOverview(region, options) },
  teams: {
    id: 'teams',
    render: (region) =>
      renderAdminPlaceholder(region, {
        title: 'Teams',
        copy: 'The team roster, progress and overrides will live here.',
      }),
  },
  content: {
    id: 'content',
    render: (region) =>
      renderAdminPlaceholder(region, {
        title: 'Content',
        copy: 'Sections, questions, story pages and media will be edited here.',
      }),
  },
  feed: {
    id: 'feed',
    render: (region) => renderAdminFeed(region),
  },
  history: {
    id: 'history',
    render: (region) =>
      renderAdminPlaceholder(region, {
        title: 'History',
        copy: 'Every admin action will be listed here, newest first.',
      }),
  },
}

/**
 * @param {HTMLElement} root
 * @param {{screen?: keyof typeof SCREENS, context?: {isCurrent?: () => boolean}}} [options]
 * @returns {() => void} cleanup
 */
export function renderAdmin(root, { screen = 'overview', context = {} } = {}) {
  const isCurrent = context.isCurrent ?? (() => true)
  const config = SCREENS[screen] ?? SCREENS.overview

  let disposed = false
  let screenCleanup = null

  function clearScreen() {
    screenCleanup?.()
    screenCleanup = null
  }

  function mountLogin() {
    clearScreen()
    renderAdminLogin(root, { onAuthenticated: () => safeMountSignedIn() })
  }

  async function mountSignedIn() {
    const session = await admin.getSession()
    if (disposed || !isCurrent()) return
    if (!session) {
      mountLogin()
      return
    }

    clearScreen()
    const shell = createAdminShell({ active: config.id, onLogout: handleLogout })
    root.replaceChildren(shell)
    const region = shell.querySelector('#admin-main .admin-main__inner')
    const cleanup = config.render(region, { session })
    screenCleanup = typeof cleanup === 'function' ? cleanup : null
  }

  function safeMountSignedIn() {
    mountSignedIn().catch(() => {
      if (!disposed && isCurrent()) mountLogin()
    })
  }

  async function handleLogout() {
    try {
      await admin.logout()
    } catch {
      // The session may already be gone; the login screen is the right end
      // state either way.
    }
    if (disposed || !isCurrent()) return
    mountLogin()
  }

  safeMountSignedIn()

  return () => {
    disposed = true
    clearScreen()
  }
}
