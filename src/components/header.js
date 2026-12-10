import { createIbacMark } from './ibac-mark.js'
import { createIcon } from './icon.js'

/**
 * Contestant header, 56px tall. Signed out it links to the admin app; signed
 * in it shows the team name, an optional map action and logout.
 * @param {object} options
 * @param {string|null} [options.teamName]
 * @param {boolean} [options.showMap]
 * @param {(() => void)|null} [options.onMap]
 * @param {(() => void)|null} [options.onLogout]
 * @returns {HTMLElement}
 */
export function createHeader({ teamName = null, showMap = false, onMap = null, onLogout = null } = {}) {
  const header = document.createElement('header')
  header.className = 'site-header'

  const brand = document.createElement('a')
  brand.className = 'site-header__brand'
  brand.href = '/'
  brand.dataset.link = ''
  brand.setAttribute('aria-label', 'Hunting the Heavens 2027 home')
  brand.append(createIbacMark({ size: 24 }))
  const name = document.createElement('span')
  name.className = 'site-header__name'
  name.textContent = 'HTH'
  brand.append(name)

  const nav = document.createElement('nav')
  nav.className = 'site-header__nav'
  nav.setAttribute('aria-label', 'Primary')

  if (teamName) {
    const team = document.createElement('span')
    team.className = 'site-header__team'
    team.textContent = teamName
    team.title = teamName
    nav.append(team)
  }
  if (showMap) {
    const map = document.createElement('button')
    map.type = 'button'
    map.className = 'site-header__action site-header__map'
    map.setAttribute('aria-label', 'Open map')
    map.setAttribute('aria-haspopup', 'dialog')
    map.append(createIcon('map'))
    if (onMap) map.addEventListener('click', onMap)
    nav.append(map)
  }
  if (onLogout) {
    const logout = document.createElement('button')
    logout.type = 'button'
    logout.className = 'site-header__action'
    logout.textContent = 'Log out'
    logout.addEventListener('click', onLogout)
    nav.append(logout)
  } else if (!teamName) {
    const year = document.createElement('span')
    year.className = 'site-header__year'
    year.textContent = '2027'
    const admin = document.createElement('a')
    admin.className = 'site-header__action'
    admin.href = '/admin'
    admin.dataset.link = ''
    admin.textContent = 'Admin'
    nav.append(year, admin)
  }

  header.append(brand, nav)
  return header
}
