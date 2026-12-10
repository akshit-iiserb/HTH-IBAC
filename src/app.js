import { auth } from './lib/api/index.js'
import { renderHome } from './sections/home.js'
import { renderSectionIntro } from './sections/section-intro.js'
import { renderPlay } from './sections/play.js'
import { renderAdmin } from './admin/index.js'

/**
 * Minimal history-API router.
 *
 * Routes are registered as path patterns with `:param` segments, e.g.
 * `/section/:id/play`. Unknown paths redirect to `/`. Internal navigation uses
 * `<a data-link href="...">` so the router can intercept it.
 *
 * Mounts receive `(root, params, context)`; `context.isCurrent()` is false once
 * another route render has started, so async screens can drop stale results.
 */

const routes = []
let root = null
let started = false
let renderVersion = 0
let disposeRoute = null

export function registerRoute(pattern, mount) {
  routes.push({ segments: pattern.split('/').filter(Boolean), mount })
}

export function navigate(path, { replace = false } = {}) {
  if (replace) history.replaceState({}, '', path)
  else history.pushState({}, '', path)
  renderRoute()
}

function matchRoute(pathname) {
  const parts = pathname.split('/').filter(Boolean)
  for (const route of routes) {
    if (route.segments.length !== parts.length) continue
    const params = {}
    let matched = true
    for (let i = 0; i < route.segments.length; i += 1) {
      const segment = route.segments[i]
      if (segment.startsWith(':')) params[segment.slice(1)] = decodeURIComponent(parts[i])
      else if (segment !== parts[i]) {
        matched = false
        break
      }
    }
    if (matched) return { route, params }
  }
  return null
}

export function renderRoute() {
  const version = ++renderVersion
  const found = matchRoute(window.location.pathname)
  if (!found) {
    history.replaceState({}, '', '/')
    return renderRoute()
  }
  // A mount may return a cleanup function (timers, subscriptions); run it
  // before the screen is replaced so nothing outlives its DOM.
  disposeRoute?.()
  disposeRoute = null
  root.replaceChildren()
  const cleanup = found.route.mount(root, found.params, {
    version,
    isCurrent: () => version === renderVersion,
  })
  if (typeof cleanup === 'function') disposeRoute = cleanup
}

function onClick(event) {
  if (event.defaultPrevented || event.button !== 0) return
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const link = event.target.closest('a[data-link]')
  if (!link) return
  const url = new URL(link.href, window.location.origin)
  if (url.origin !== window.location.origin) return
  event.preventDefault()
  navigate(url.pathname + url.search + url.hash)
}

export function startApp(element) {
  root = element
  if (!started) {
    registerRoute('/', renderHome)
    registerRoute('/section/:id', renderSectionIntro)
    registerRoute('/section/:id/play', renderPlay)
    registerRoute('/admin', (root, _params, context) =>
      renderAdmin(root, { screen: 'overview', context }),
    )
    registerRoute('/admin/teams', (root, _params, context) =>
      renderAdmin(root, { screen: 'teams', context }),
    )
    registerRoute('/admin/content', (root, _params, context) =>
      renderAdmin(root, { screen: 'content', context }),
    )
    registerRoute('/admin/feed', (root, _params, context) =>
      renderAdmin(root, { screen: 'feed', context }),
    )
    registerRoute('/admin/history', (root, _params, context) =>
      renderAdmin(root, { screen: 'history', context }),
    )
    document.addEventListener('click', onClick)
    window.addEventListener('popstate', renderRoute)
    // Session changes outside a form (another tab, expiry) re-render the
    // contestant home. The admin app owns its own auth flow (T14).
    auth.onChange(() => {
      if (window.location.pathname === '/') renderRoute()
    })
    started = true
  }
  renderRoute()
}
