import { appendChildren } from '../components/dom.js'
import { createButton } from '../components/button.js'
import { createIbacMark } from '../components/ibac-mark.js'
import { createIcon } from '../components/icon.js'

/**
 * Admin shell (DESIGN.md 4.3): fixed 220 px sidebar on lg, a top bar with a
 * keyboard-operable drawer below it. Nav items are real links; the screens
 * behind them land in later tickets.
 */

export const ADMIN_NAV = [
  { id: 'overview', label: 'Overview', href: '/admin' },
  { id: 'teams', label: 'Teams', href: '/admin/teams' },
  { id: 'content', label: 'Content', href: '/admin/content' },
  { id: 'feed', label: 'Feed', href: '/admin/feed' },
  { id: 'history', label: 'History', href: '/admin/history' },
]

/** Label of a nav item, used by the top bar title. */
export function adminNavLabel(activeId) {
  return ADMIN_NAV.find((item) => item.id === activeId)?.label ?? 'Control room'
}

function createAdminSidebar(activeId, { onLogout = null } = {}) {
  const sidebar = document.createElement('aside')
  sidebar.className = 'admin-sidebar'
  sidebar.id = 'admin-nav'
  sidebar.dataset.open = 'false'

  const brand = document.createElement('div')
  brand.className = 'admin-sidebar__brand'
  brand.append(createIbacMark({ size: 32 }))
  const brandText = document.createElement('div')
  brandText.className = 'admin-sidebar__brand-text'
  const title = document.createElement('p')
  title.className = 'admin-sidebar__title'
  title.textContent = 'HTH 2027'
  const sub = document.createElement('p')
  sub.className = 'admin-sidebar__sub'
  sub.textContent = 'Control room'
  brandText.append(title, sub)
  brand.append(brandText)
  sidebar.append(brand)

  const nav = document.createElement('nav')
  nav.className = 'admin-nav'
  nav.setAttribute('aria-label', 'Admin')
  const list = document.createElement('ul')
  list.className = 'admin-nav__list'
  ADMIN_NAV.forEach((item, index) => {
    const li = document.createElement('li')
    const indexEl = document.createElement('span')
    indexEl.className = 'admin-nav__index'
    indexEl.setAttribute('aria-hidden', 'true')
    indexEl.textContent = String(index + 1).padStart(2, '0')

    const link = document.createElement('a')
    link.className = 'admin-nav__item'
    link.href = item.href
    link.dataset.link = ''
    link.dataset.nav = item.id
    if (item.id === activeId) link.setAttribute('aria-current', 'page')
    link.append(indexEl, document.createTextNode(item.label))

    li.append(link)
    list.append(li)
  })
  nav.append(list)
  sidebar.append(nav)

  const foot = document.createElement('div')
  foot.className = 'admin-sidebar__foot'
  const stamp = document.createElement('p')
  stamp.className = 'admin-sidebar__stamp'
  stamp.textContent = 'IBAC - 2027'
  const logout = createButton({
    label: 'Log out',
    variant: 'ghost',
    onClick: () => onLogout?.(),
  })
  logout.classList.add('admin-sidebar__logout')
  foot.append(stamp, logout)
  sidebar.append(foot)
  return sidebar
}

function createAdminTopbar(activeId, { onLogout = null } = {}) {
  const topbar = document.createElement('header')
  topbar.className = 'admin-topbar'

  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.className = 'admin-topbar__toggle'
  toggle.setAttribute('aria-controls', 'admin-nav')
  toggle.setAttribute('aria-expanded', 'false')
  toggle.setAttribute('aria-label', 'Open navigation')
  toggle.append(createIcon('menu'))

  const title = document.createElement('p')
  title.className = 'admin-topbar__title'
  title.textContent = adminNavLabel(activeId)

  const logout = createButton({
    label: 'Log out',
    variant: 'ghost',
    onClick: () => onLogout?.(),
  })
  logout.classList.add('admin-topbar__logout')

  topbar.append(toggle, title, logout)
  return { topbar, toggle }
}

/**
 * @param {object} options
 * @param {Node|string|Array<Node|string>} [options.children] main content
 * @param {string} [options.active] active nav item id
 * @param {(() => void)|null} [options.onLogout]
 * @returns {HTMLDivElement}
 */
export function createAdminShell({ children = [], active = 'overview', onLogout = null } = {}) {
  const shell = document.createElement('div')
  shell.className = 'admin-shell'

  const skip = document.createElement('a')
  skip.className = 'skip-link'
  skip.href = '#admin-main'
  skip.textContent = 'Skip to content'

  const sidebar = createAdminSidebar(active, { onLogout })
  const scrim = document.createElement('div')
  scrim.className = 'admin-scrim'
  scrim.hidden = true
  scrim.setAttribute('aria-hidden', 'true')

  const frame = document.createElement('div')
  frame.className = 'admin-frame'
  const { topbar, toggle } = createAdminTopbar(active, { onLogout })

  const main = document.createElement('main')
  main.className = 'admin-main'
  main.id = 'admin-main'
  main.tabIndex = -1
  const inner = document.createElement('div')
  inner.className = 'admin-main__inner'
  appendChildren(inner, children)
  main.append(inner)

  frame.append(topbar, main)
  shell.append(skip, sidebar, scrim, frame)

  function setOpen(open, { focus = true } = {}) {
    sidebar.dataset.open = open ? 'true' : 'false'
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false')
    toggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation')
    toggle.replaceChildren(createIcon(open ? 'close' : 'menu'))
    scrim.hidden = !open
    if (!focus) return
    if (open) sidebar.querySelector('a[href], button')?.focus()
    else toggle.focus()
  }

  toggle.addEventListener('click', () => setOpen(sidebar.dataset.open !== 'true'))
  scrim.addEventListener('click', () => setOpen(false))
  shell.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && sidebar.dataset.open === 'true') {
      event.preventDefault()
      setOpen(false)
    }
  })
  sidebar.addEventListener('click', (event) => {
    if (event.target.closest('a[data-link]') && sidebar.dataset.open === 'true') {
      setOpen(false, { focus: false })
    }
  })
  return shell
}

/**
 * Page header shared by every admin screen.
 * @param {object} options
 * @param {string} options.title
 * @param {string} [options.eyebrow]
 * @param {Node|null} [options.badge]
 * @param {string|null} [options.copy]
 * @returns {HTMLElement}
 */
export function createAdminPageHead({
  title,
  eyebrow = 'IBAC - 2027 / Admin',
  badge = null,
  copy = null,
} = {}) {
  const head = document.createElement('header')
  head.className = 'admin-page-head'

  const eyebrowEl = document.createElement('p')
  eyebrowEl.className = 'admin-page-head__eyebrow'
  eyebrowEl.textContent = eyebrow

  const row = document.createElement('div')
  row.className = 'admin-page-head__row'
  const h1 = document.createElement('h1')
  h1.className = 'admin-page-head__title'
  h1.textContent = title
  row.append(h1)
  if (badge) row.append(badge)

  head.append(eyebrowEl, row)
  if (copy) {
    const copyEl = document.createElement('p')
    copyEl.className = 'admin-page-head__copy'
    copyEl.textContent = copy
    head.append(copyEl)
  }
  return head
}
