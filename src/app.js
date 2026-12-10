import { renderHome } from './sections/home.js'
import { renderSectionIntro, renderSectionPlay } from './sections/section.js'
import { renderAdmin } from './admin/index.js'

/**
 * Minimal history-API router (frontend redo base).
 *
 * Routes are registered as path patterns with `:param` segments, e.g.
 * `/section/:id/play`. A mount may return a cleanup function (timers,
 * subscriptions, canvas loops) which runs before the next screen replaces it.
 * Unknown paths redirect to `/`. Internal navigation uses
 * `<a data-link href="...">` so the router can intercept it.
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
  const found = matchRoute(window.location.pathname)
  if (!found) {
    history.replaceState({}, '', '/')
    return renderRoute()
  }
  // A mount may return a cleanup function (timers, subscriptions, loops);
  // run it before the screen is replaced so nothing outlives its DOM.
  disposeRoute?.()
  disposeRoute = null
  renderVersion += 1
  const version = renderVersion
  root.replaceChildren()
  const cleanup = found.route.mount(root, found.params, {
    version,
    isCurrent: () => version === renderVersion,
  })
  if (typeof cleanup === 'function') disposeRoute = cleanup
}

function onClick(event) {
  if (event.defaultPrevented || event.button !== 0) return
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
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
    registerRoute('/section/:id/play', renderSectionPlay)
    registerRoute('/section/:id', renderSectionIntro)
    registerRoute('/admin', (root) => renderAdmin(root, { screen: 'overview' }))
    registerRoute('/admin/teams', (root) => renderAdmin(root, { screen: 'teams' }))
    registerRoute('/admin/teams/:id', (root, params) => renderAdmin(root, {
      screen: 'team-detail',
      context: { id: params.id },
    }))
    registerRoute('/admin/content', (root) => renderAdmin(root, { screen: 'content' }))
    registerRoute('/admin/settings', (root) => renderAdmin(root, { screen: 'settings' }))
    registerRoute('/admin/feed', (root) => renderAdmin(root, { screen: 'feed' }))
    registerRoute('/admin/history', (root) => renderAdmin(root, { screen: 'history' }))
    document.addEventListener('click', onClick)
    window.addEventListener('popstate', renderRoute)
    started = true
  }
  renderRoute()
}
