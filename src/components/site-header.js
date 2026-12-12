/**
 * Contestant header modeled on frontend/ .site-header (simplified: no
 * ghost/hero blend, which RF02 owns). Sticky 56px bar with the IBAC
 * mark + wordmark, nav-link slots, a team name slot, the theme orb
 * button, a primary action slot, and a mobile menu drawer with the
 * burger animation, Escape close and aria-expanded.
 */
import { createButton, createIconButton, createThemeButton } from './button.js'
import { createIcon } from './icon.js'
import markUrl from '../assets/ibac-mark.png'

let headerSequence = 0

function makeNavLink(item) {
  if (item instanceof Node) return item.cloneNode(true)
  const link = document.createElement('a')
  if (typeof item === 'string') {
    link.setAttribute('href', '#main')
    link.textContent = item
    return link
  }
  link.setAttribute('href', item.href || '#main')
  link.textContent = item.label || item.text || ''
  if (item.attrs) {
    for (const [key, value] of Object.entries(item.attrs)) {
      if (value != null && value !== false) link.setAttribute(key, value === true ? '' : String(value))
    }
  }
  return link
}

function makeActionButton(action) {
  if (action instanceof Node) return action
  if (typeof action === 'string') {
    return createButton({ label: action, variant: 'primary', size: 'nav', className: 'site-header__action-btn' })
  }
  return createButton({
    label: action.label || action.text || 'Register',
    variant: action.variant || 'primary',
    size: action.size || 'nav',
    href: action.href,
    onClick: action.onClick,
    className: `site-header__action-btn${action.className ? ` ${action.className}` : ''}`,
    attrs: action.attrs,
  })
}

function makeMenuActionLink(action) {
  if (!action || action instanceof Node) return null
  const link = document.createElement('a')
  link.setAttribute('class', 'site-menu__link site-menu__link--action')
  if (typeof action === 'string') {
    link.setAttribute('href', '#main')
    link.textContent = action
    return link
  }
  link.setAttribute('href', action.href || '#main')
  link.textContent = action.label || action.text || 'Register'
  return link
}

export function createSiteHeader({
  navLinks = [],
  teamName = '',
  action,
  primaryAction,
  onThemeChange,
  onLogout,
  brandLabel = 'Hunting the Heavens',
  showMap = false,
  onMap = null,
  mapLabel = 'Open campus map',
  mapText = 'Map',
} = {}) {
  headerSequence += 1
  const menuId = `site-menu-${headerSequence}`
  const resolvedAction = primaryAction ?? action

  const header = document.createElement('header')
  header.setAttribute('class', 'site-header')

  const bar = document.createElement('div')
  bar.setAttribute('class', 'nav-bar')
  const inner = document.createElement('div')
  inner.setAttribute('class', 'nav-inner')
  bar.append(inner)
  header.append(bar)

  // Brand: IBAC mark with corner-bracket draw on hover, plus wordmark.
  const brand = document.createElement('a')
  brand.setAttribute('class', 'mark-draw-trigger site-brand')
  brand.setAttribute('href', '/')
  brand.setAttribute('data-link', '')
  brand.setAttribute('aria-label', `${brandLabel} — home`)
  const markFrame = document.createElement('span')
  markFrame.setAttribute('class', 'mark-frame')
  markFrame.setAttribute('aria-hidden', 'true')
  const markDraw = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  markDraw.setAttribute('class', 'mark-draw')
  markDraw.setAttribute('viewBox', '0 0 1200 790')
  markDraw.setAttribute('preserveAspectRatio', 'none')
  markDraw.setAttribute('fill', 'none')
  markDraw.setAttribute('stroke', 'currentColor')
  markDraw.setAttribute('stroke-width', '30')
  markDraw.setAttribute('aria-hidden', 'true')
  for (const d of ['M300 60H60V300', 'M900 60H1140V300', 'M1140 490V730H900', 'M300 730H60V490']) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('pathLength', '1')
    path.setAttribute('d', d)
    markDraw.append(path)
  }
  markFrame.append(markDraw)
  const markImg = document.createElement('img')
  markImg.setAttribute('class', 'mark-logo')
  markImg.setAttribute('src', markUrl)
  markImg.setAttribute('alt', '')
  markImg.setAttribute('width', '336')
  markImg.setAttribute('height', '221')
  markFrame.append(markImg)
  brand.append(markFrame)
  const wordmark = document.createElement('span')
  wordmark.setAttribute('class', 'mark-word site-brand__word')
  wordmark.setAttribute('aria-hidden', 'true')
  wordmark.textContent = brandLabel
  brand.append(wordmark)
  inner.append(brand)

  if (navLinks.length) {
    const nav = document.createElement('nav')
    nav.setAttribute('class', 'nav-links')
    nav.setAttribute('aria-label', 'Main')
    for (const item of navLinks) nav.append(makeNavLink(item))
    inner.append(nav)
  }

  const actions = document.createElement('div')
  actions.setAttribute('class', 'nav-actions')
  inner.append(actions)

  const teamSlot = document.createElement('span')
  teamSlot.setAttribute('class', 'site-team-name')
  if (teamName instanceof Node) teamSlot.append(teamName)
  else teamSlot.textContent = teamName ? String(teamName) : ''
  teamSlot.hidden = !teamName
  actions.append(teamSlot)

  // Map slot (RF10): signed-in shells keep the button always visible
  // (empty overlay state before any point); `setMapVisible(visible,
  // handler?)` toggles it. The wrapper carries `data-map-slot` so
  // shells/tests find one mount point.
  let mapHandler = onMap
  // Labelled button, never icon-only: contestants walking campus must spot
  // the map without guessing at a glyph next to the theme/menu icons.
  // Visible text is `mapText` (rendered uppercase by CSS); `mapLabel`
  // stays the fuller accessible name and hover tooltip.
  const resolvedMapText = String(mapText || '').trim() || 'Map'
  const mapButton = createButton({
    label: resolvedMapText,
    variant: 'secondary',
    size: 'nav',
    icon: 'map',
    ariaLabel: mapLabel,
    className: 'site-header__map-btn',
    attrs: { 'data-map-button': '', 'data-action': 'open-map', title: mapLabel },
  })
  mapButton.addEventListener('click', () => {
    try { mapHandler?.() } catch { /* opening the map must not break the header */ }
  })
  const mapSlot = document.createElement('span')
  mapSlot.setAttribute('class', 'site-header__map-slot')
  mapSlot.setAttribute('data-map-slot', '')
  mapSlot.hidden = !showMap
  mapSlot.append(mapButton)
  actions.append(mapSlot)

  const themeButton = createThemeButton({ onThemeChange })
  actions.append(themeButton)

  let actionButton = null
  if (resolvedAction) {
    actionButton = makeActionButton(resolvedAction)
    if (onLogout && !(resolvedAction instanceof Node) && typeof resolvedAction !== 'string' && !resolvedAction.href) {
      actionButton.addEventListener('click', onLogout)
    }
    const slot = document.createElement('span')
    slot.setAttribute('class', 'site-header__action')
    slot.append(actionButton)
    actions.append(slot)
  }

  const menuButton = createIconButton({
    icon: 'menu',
    ariaLabel: 'Menu',
    className: 'nav-toggle',
    attrs: { 'aria-expanded': 'false', 'aria-controls': menuId },
  })
  const burgerIcon = menuButton.querySelector('svg')
  if (burgerIcon) {
    burgerIcon.setAttribute('class', `${burgerIcon.getAttribute('class') || ''} burger`)
    burgerIcon.setAttribute('width', '22')
    burgerIcon.setAttribute('height', '22')
  }
  actions.append(menuButton)

  // Mobile menu drawer.
  const menu = document.createElement('div')
  menu.setAttribute('id', menuId)
  menu.setAttribute('class', 'site-menu')
  menu.hidden = true
  const menuNav = document.createElement('nav')
  menuNav.setAttribute('aria-label', 'Main pages')
  for (const item of navLinks) menuNav.append(makeNavLink(item))
  const menuAction = makeMenuActionLink(resolvedAction)
  if (menuAction) menuNav.append(menuAction)
  if (teamName && typeof teamName === 'string') {
    const teamRow = document.createElement('span')
    teamRow.setAttribute('class', 'site-menu__team')
    teamRow.textContent = teamName
    menuNav.append(teamRow)
  }
  menu.append(menuNav)
  header.append(menu)

  let menuOpen = false

  function setMenu(open) {
    menuOpen = open
    menuButton.setAttribute('aria-expanded', String(open))
    menuButton.setAttribute('aria-label', open ? 'Close menu' : 'Menu')
    menu.hidden = !open
    header.classList.toggle('menu-open', open)
  }

  function toggleMenu() {
    setMenu(!menuOpen)
  }

  menuButton.addEventListener('click', toggleMenu)
  menu.addEventListener('click', (event) => {
    if (event.target.closest('a')) setMenu(false)
  })

  function onKeydown(event) {
    if (event.key === 'Escape' && menuOpen) {
      setMenu(false)
      menuButton.focus()
    }
  }
  document.addEventListener('keydown', onKeydown)

  header.themeButton = themeButton
  header.mapButton = mapButton
  header.mapSlot = mapSlot
  header.setMapVisible = (visible, handler) => {
    if (handler !== undefined) mapHandler = handler
    mapSlot.hidden = !visible
    return header
  }
  header.setShowMap = header.setMapVisible
  header.setMapAvailable = header.setMapVisible
  header.setOnMap = (handler) => { mapHandler = handler }
  header.isMapVisible = () => !mapSlot.hidden
  header.menuButton = menuButton
  header.menu = menu
  header.teamNameSlot = teamSlot
  header.actionButton = actionButton
  header.toggleMenu = toggleMenu
  header.setMenu = setMenu
  header.closeMenu = () => setMenu(false)
  header.isMenuOpen = () => menuOpen
  header.setTeamName = (name) => {
    teamSlot.replaceChildren()
    if (name instanceof Node) teamSlot.append(name)
    else teamSlot.textContent = name ? String(name) : ''
    teamSlot.hidden = !name
  }
  header.destroy = () => {
    document.removeEventListener('keydown', onKeydown)
  }

  return header
}

export const createContestantHeader = createSiteHeader
export const createHeader = createSiteHeader
