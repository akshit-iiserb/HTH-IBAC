/**
 * Admin shell (RF01 placeholder; RF14 builds the real screens on it):
 * fixed 220px sidebar at lg with logo and mono nav, topbar + drawer
 * below lg. Content area sits on var(--bg).
 *
 * createAdminShell({ active, onLogout, children }) returns the shell
 * element with toggleDrawer / openDrawer / closeDrawer / destroy.
 */
import { createButton, createIconButton, createThemeButton } from '../components/button.js'
import markUrl from '../assets/ibac-mark.png'

export const ADMIN_NAV_ITEMS = [
  { id: 'overview', label: 'Overview', href: '/admin' },
  { id: 'teams', label: 'Teams', href: '/admin/teams' },
  { id: 'content', label: 'Content', href: '/admin/content' },
  { id: 'settings', label: 'Game settings', href: '/admin/settings' },
  { id: 'feed', label: 'Feed', href: '/admin/feed' },
  { id: 'history', label: 'History', href: '/admin/history' },
]

let shellSequence = 0

function appendContent(element, content) {
  if (content == null) return
  if (Array.isArray(content)) {
    for (const item of content) appendContent(element, item)
    return
  }
  if (content instanceof Node) element.append(content)
  else element.append(document.createTextNode(String(content)))
}

function isActiveItem(item, active) {
  if (!active) return false
  return item.id === active || item.href === active
}

export function createAdminShell({
  active,
  onLogout,
  children,
  content,
  className = '',
  navItems = ADMIN_NAV_ITEMS,
} = {}) {
  shellSequence += 1
  const sidebarId = `admin-sidebar-${shellSequence}`

  const shell = document.createElement('div')
  shell.setAttribute('class', `admin-shell${className ? ` ${className}` : ''}`)

  // Skip link (signed-in admin screens): jumps past the sidebar/topbar
  // chrome to the <main id="main"> below, matching the contestant shell.
  const skipLink = document.createElement('a')
  skipLink.setAttribute('class', 'skip-link')
  skipLink.setAttribute('href', '#main')
  skipLink.textContent = 'Skip to content'
  shell.append(skipLink)

  // Sidebar (fixed at lg, drawer below lg).
  const sidebar = document.createElement('aside')
  sidebar.setAttribute('id', sidebarId)
  sidebar.setAttribute('class', 'admin-sidebar')
  sidebar.setAttribute('aria-label', 'Admin sidebar')
  shell.append(sidebar)

  const brand = document.createElement('a')
  brand.setAttribute('class', 'admin-brand')
  brand.setAttribute('href', '/admin')
  brand.setAttribute('data-link', '')
  const brandImg = document.createElement('img')
  brandImg.setAttribute('class', 'admin-brand__mark')
  brandImg.setAttribute('src', markUrl)
  brandImg.setAttribute('alt', '')
  brandImg.setAttribute('width', '336')
  brandImg.setAttribute('height', '221')
  brand.append(brandImg)
  const brandText = document.createElement('span')
  brandText.setAttribute('class', 'admin-brand__text')
  const brandName = document.createElement('span')
  brandName.setAttribute('class', 'admin-brand__name')
  brandName.textContent = 'Hunting the Heavens'
  const brandSub = document.createElement('span')
  brandSub.setAttribute('class', 'admin-brand__sub')
  brandSub.textContent = 'Control Room'
  brandText.append(brandName, brandSub)
  brand.append(brandText)
  sidebar.append(brand)

  const nav = document.createElement('nav')
  nav.setAttribute('class', 'admin-nav')
  nav.setAttribute('aria-label', 'Admin')
  for (const item of navItems) {
    const link = document.createElement('a')
    const itemActive = isActiveItem(item, active)
    link.setAttribute('class', `admin-nav__link${itemActive ? ' is-active' : ''}`)
    link.setAttribute('href', item.href)
    link.setAttribute('data-link', '')
    link.textContent = item.label
    if (itemActive) link.setAttribute('aria-current', 'page')
    nav.append(link)
  }
  sidebar.append(nav)

  const logoutButton = createButton({
    label: 'Log out',
    variant: 'secondary',
    size: 'nav',
    className: 'admin-logout',
    onClick: onLogout,
  })
  sidebar.append(logoutButton)

  const scrim = document.createElement('div')
  scrim.setAttribute('class', 'admin-scrim')
  scrim.hidden = true
  shell.append(scrim)

  // Main column: topbar (below lg) + content.
  const mainWrap = document.createElement('div')
  mainWrap.setAttribute('class', 'admin-mainwrap')
  shell.append(mainWrap)

  const topbar = document.createElement('header')
  topbar.setAttribute('class', 'admin-topbar')
  mainWrap.append(topbar)

  const menuButton = createIconButton({
    icon: 'menu',
    ariaLabel: 'Menu',
    className: 'admin-menu-toggle',
    attrs: { 'aria-expanded': 'false', 'aria-controls': sidebarId },
  })
  const burgerIcon = menuButton.querySelector('svg')
  if (burgerIcon) {
    burgerIcon.setAttribute('class', `${burgerIcon.getAttribute('class') || ''} burger`)
  }
  topbar.append(menuButton)

  const topbarBrand = document.createElement('a')
  topbarBrand.setAttribute('class', 'admin-topbar__brand')
  topbarBrand.setAttribute('href', '/admin')
  topbarBrand.setAttribute('data-link', '')
  topbarBrand.textContent = 'Control Room'
  topbar.append(topbarBrand)

  const topbarActions = document.createElement('div')
  topbarActions.setAttribute('class', 'admin-topbar__actions')
  topbarActions.append(createThemeButton())
  topbar.append(topbarActions)

  const main = document.createElement('main')
  main.setAttribute('id', 'main')
  main.setAttribute('class', 'admin-content')
  appendContent(main, children ?? content)
  mainWrap.append(main)

  let drawerOpen = false

  function setDrawer(open) {
    drawerOpen = open
    shell.classList.toggle('is-drawer-open', open)
    sidebar.classList.toggle('is-open', open)
    menuButton.setAttribute('aria-expanded', String(open))
    menuButton.setAttribute('aria-label', open ? 'Close menu' : 'Menu')
    scrim.hidden = !open
  }

  function toggleDrawer(force) {
    setDrawer(typeof force === 'boolean' ? force : !drawerOpen)
  }

  menuButton.addEventListener('click', () => toggleDrawer())
  scrim.addEventListener('click', () => setDrawer(false))
  sidebar.addEventListener('click', (event) => {
    if (event.target.closest('a')) setDrawer(false)
  })

  function onKeydown(event) {
    if (event.key === 'Escape' && drawerOpen) {
      setDrawer(false)
      menuButton.focus()
    }
  }
  document.addEventListener('keydown', onKeydown)

  shell.sidebar = sidebar
  shell.topbar = topbar
  shell.content = main
  shell.menuButton = menuButton
  shell.logoutButton = logoutButton
  shell.toggleDrawer = toggleDrawer
  shell.openDrawer = () => setDrawer(true)
  shell.closeDrawer = () => setDrawer(false)
  shell.isDrawerOpen = () => drawerOpen
  shell.destroy = () => {
    document.removeEventListener('keydown', onKeydown)
  }

  return shell
}

/**
 * Placeholder /admin route mount (RF14 replaces the content with the
 * access-key login, shell and overview).
 */
export function renderAdminShell(root) {
  const eyebrow = document.createElement('p')
  eyebrow.setAttribute('class', 'admin-placeholder__eyebrow')
  eyebrow.textContent = 'IBAC — 2027'

  const heading = document.createElement('h1')
  heading.setAttribute('class', 'admin-placeholder__title')
  heading.textContent = 'Control Room'

  const lead = document.createElement('p')
  lead.setAttribute('class', 'admin-placeholder__lead')
  lead.textContent = 'The organizer console is being rebuilt on the new design system. The sidebar, topbar and drawer below are live — the login, verification feed and content screens land next.'

  const shell = createAdminShell({
    active: 'overview',
    onLogout: () => {
      window.history.pushState({}, '', '/')
      window.dispatchEvent(new PopStateEvent('popstate'))
    },
    children: [eyebrow, heading, lead],
  })

  root.append(shell)
  return () => shell.destroy()
}
