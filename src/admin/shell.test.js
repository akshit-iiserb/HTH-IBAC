// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ADMIN_NAV_ITEMS, createAdminShell } from './shell.js'

let shell = null

function keydown(key) {
  document.dispatchEvent(new window.KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
  }))
}

beforeEach(() => {
  document.body.innerHTML = ''
  window.localStorage.clear()
  document.documentElement.dataset.theme = 'heavens'
})

afterEach(() => {
  shell?.destroy()
  shell = null
  document.body.innerHTML = ''
})

describe('admin shell', () => {
  it('renders sidebar nav with the active item marked', () => {
    const heading = document.createElement('h1')
    heading.textContent = 'Control Room'
    shell = createAdminShell({ active: 'teams', children: heading })
    document.body.append(shell)

    const labels = [...shell.querySelectorAll('.admin-nav__link')].map((a) => a.textContent)
    expect(labels).toEqual(ADMIN_NAV_ITEMS.map((item) => item.label))

    const active = shell.querySelector('.admin-nav__link.is-active')
    expect(active?.textContent).toBe('Teams')
    expect(active?.getAttribute('aria-current')).toBe('page')

    expect(shell.querySelector('.admin-brand__mark')).not.toBeNull()
    expect(shell.content.querySelector('h1')?.textContent).toBe('Control Room')
  })

  it('calls onLogout from the sidebar button', () => {
    const onLogout = vi.fn()
    shell = createAdminShell({ active: 'overview', onLogout })
    document.body.append(shell)

    shell.logoutButton.click()
    expect(onLogout).toHaveBeenCalledOnce()
  })

  it('toggles the drawer with aria-expanded and closes on Escape', () => {
    shell = createAdminShell({ active: 'overview' })
    document.body.append(shell)

    expect(shell.menuButton.getAttribute('aria-expanded')).toBe('false')
    expect(shell.isDrawerOpen()).toBe(false)

    shell.menuButton.click()
    expect(shell.menuButton.getAttribute('aria-expanded')).toBe('true')
    expect(shell.sidebar.classList.contains('is-open')).toBe(true)
    expect(shell.isDrawerOpen()).toBe(true)

    keydown('Escape')
    expect(shell.menuButton.getAttribute('aria-expanded')).toBe('false')
    expect(shell.sidebar.classList.contains('is-open')).toBe(false)
    expect(shell.isDrawerOpen()).toBe(false)
    expect(document.activeElement).toBe(shell.menuButton)
  })
})
