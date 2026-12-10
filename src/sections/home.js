import { auth } from '../lib/api/index.js'
import { createFooter, createHeader, createPanel, createSkeleton } from '../components/index.js'
import { disposeCleanup } from '../lib/lifecycle.js'
import { renderLanding } from './landing.js'
import { renderMenu } from './menu.js'

/**
 * Auth-gated contestant home at `/`.
 *
 * Shows a loading shell while the persisted session is read, then the menu
 * when signed in or the public landing when signed out. T07 replaces the menu
 * placeholder; the session gate stays here.
 */

function createShell(main) {
  const shell = document.createElement('div')
  shell.className = 'site-shell'

  const skip = document.createElement('a')
  skip.className = 'skip-link'
  skip.href = '#main'
  skip.textContent = 'Skip to content'

  main.id = 'main'
  main.tabIndex = -1
  shell.append(skip, createHeader(), main, createFooter())
  return shell
}

function renderLoading(root) {
  const main = document.createElement('main')
  main.className = 'site-main'
  const page = document.createElement('div')
  page.className = 'page home-loading'
  page.append(
    createPanel({
      title: 'Team access',
      children: [createSkeleton({ lines: 3, label: 'Acquiring signal' })],
    }),
  )
  main.append(page)
  root.replaceChildren(createShell(main))
}

function showLanding(root, context) {
  renderLanding(root, {
    onAuthenticated: () => renderHome(root, undefined, context),
  })
}

async function logout(root, context) {
  try {
    await auth.logout()
  } catch {
    // Nothing to retry locally: the session may already be gone.
  }
  if (context.isCurrent?.() ?? true) renderHome(root, undefined, context)
}

/**
 * Route mount for `/`.
 * @param {HTMLElement} root
 * @param {object} [_params]
 * @param {{isCurrent?: () => boolean}} [context]
 */
export function renderHome(root, _params, context = {}) {
  const isCurrent = context.isCurrent ?? (() => true)
  // A later render (e.g. the auth change fired by login) owns the screen now.
  if (!isCurrent()) return
  // Leaving the menu for the landing (logout) also has to drop its live feed.
  disposeCleanup(root)
  renderLoading(root)

  auth
    .getSession()
    .then((session) => {
      if (!isCurrent()) return
      if (session) {
        renderMenu(root, session, { onLogout: () => logout(root, context) })
      } else {
        showLanding(root, context)
      }
    })
    .catch(() => {
      if (isCurrent()) showLanding(root, context)
    })

  // The router runs this before the next screen; menu subscriptions live here.
  return () => disposeCleanup(root)
}
