import { auth } from '../lib/api/index.js'
import {
  createFooter,
  createHeader,
  createPanel,
  createSkeleton,
  createButton,
} from '../components/index.js'

/**
 * Shared plumbing for team-authenticated screens (`/section/:id`,
 * `/section/:id/play`): session gate, app shell and logout.
 *
 * `goHome` uses the history API plus a `popstate` event instead of importing
 * the router, so screens stay independent from `app.js`.
 */

function goHome() {
  history.replaceState({}, '', '/')
  window.dispatchEvent(new PopStateEvent('popstate'))
}

/**
 * Build the contestant shell around a main element.
 * @param {HTMLElement} main
 * @param {{teamName?: string|null, onLogout?: (() => void)|null, showMap?: boolean, onMap?: (() => void)|null}} [options]
 * @returns {HTMLDivElement}
 */
export function createTeamShell(main, { teamName = null, onLogout = null, showMap = false, onMap = null } = {}) {
  const shell = document.createElement('div')
  shell.className = 'site-shell'

  const skip = document.createElement('a')
  skip.className = 'skip-link'
  skip.href = '#main'
  skip.textContent = 'Skip to content'

  main.id = 'main'
  main.tabIndex = -1

  shell.append(skip, createHeader({ teamName, showMap, onMap, onLogout }), main, createFooter())
  return shell
}

/** Sign out, then return to the public landing. */
export async function endSession() {
  try {
    await auth.logout()
  } catch {
    // The session may already be gone; returning home is still correct.
  }
  goHome()
}

/**
 * Loading shell shown while the persisted session is read.
 * @param {HTMLElement} root
 */
export function renderTeamLoading(root) {
  const main = document.createElement('main')
  main.className = 'site-main'
  const page = document.createElement('div')
  page.className = 'page team-loading'
  page.append(
    createPanel({
      title: 'Team access',
      children: [createSkeleton({ lines: 3, label: 'Acquiring signal' })],
    }),
  )
  main.append(page)
  root.replaceChildren(createTeamShell(main))
}

function renderTeamSessionError(root, retry) {
  const main = document.createElement('main')
  main.className = 'site-main'
  const page = document.createElement('div')
  page.className = 'page team-loading'
  page.append(
    createPanel({
      eyebrow: 'Error',
      title: 'Signal lost',
      variant: 'error',
      children: ['Could not restore your team session. Check your connection and retry.'],
      actions: [createButton({ label: 'Retry', variant: 'ghost', onClick: retry })],
    }),
  )
  main.append(page)
  root.replaceChildren(createTeamShell(main))
}

/**
 * Run `render(session)` only when a team session exists; otherwise return to
 * the landing. Stale renders (a newer route took over) are dropped.
 * @param {HTMLElement} root
 * @param {{isCurrent?: () => boolean}} [context]
 * @param {(session: object) => void} render
 */
export function withTeamSession(root, context, render) {
  const isCurrent = context?.isCurrent ?? (() => true)
  if (!isCurrent()) return

  renderTeamLoading(root)
  auth
    .getSession()
    .then((session) => {
      if (!isCurrent()) return
      if (!session) {
        goHome()
        return
      }
      render(session)
    })
    .catch(() => {
      if (!isCurrent()) return
      renderTeamSessionError(root, () => withTeamSession(root, context, render))
    })
}
