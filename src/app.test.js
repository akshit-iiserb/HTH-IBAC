// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { navigate, registerRoute, startApp } from './app.js'
import { createAdminShell } from './admin/shell.js'

function mountApp() {
  document.body.innerHTML = '<div id="app"></div>'
  history.replaceState({}, '', '/')
  startApp(document.getElementById('app'))
}

describe('router', () => {
  beforeEach(() => {
    mountApp()
  })

  it('renders the contestant shell at /', () => {
    expect(document.querySelector('.site-header')).not.toBeNull()
    expect(document.querySelector('.site-footer')).not.toBeNull()
    expect(document.querySelector('.admin-sidebar')).toBeNull()
  })

  it('renders the admin sign-in at /admin when signed out', async () => {
    navigate('/admin')
    await vi.waitFor(() => expect(document.querySelector('.admin-access')).not.toBeNull())
    expect(document.querySelector('.admin-access__title').textContent).toBe('Admin access')
    expect(document.querySelector('label[for="admin-access-key"]')).not.toBeNull()
    expect(document.querySelector('.site-header')).toBeNull()
  })

  it('redirects unknown routes to /', () => {
    navigate('/no-such-route')
    expect(window.location.pathname).toBe('/')
    expect(document.querySelector('.site-header')).not.toBeNull()
  })

  it('runs the previous screen cleanup when navigating away', () => {
    const cleanup = vi.fn()
    registerRoute('/cleanup-check', () => cleanup)

    navigate('/cleanup-check')
    expect(cleanup).not.toHaveBeenCalled()

    navigate('/')
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it('routes section deep links through the team gate', async () => {
    for (const path of ['/section/any-section', '/section/any-section/play']) {
      navigate(path)
      expect(window.location.pathname).toBe(path)
      await vi.waitFor(() => expect(window.location.pathname).toBe('/'))
      expect(document.querySelector('.site-header')).not.toBeNull()
    }
  })

  it('toggles the admin drawer and closes it on Escape', () => {
    document.body.innerHTML = '<div id="drawer-test"></div>'
    document.getElementById('drawer-test').append(createAdminShell({ active: 'overview' }))
    const toggle = document.querySelector('.admin-topbar__toggle')
    const sidebar = document.querySelector('.admin-sidebar')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    toggle.click()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(sidebar.dataset.open).toBe('true')
    sidebar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(sidebar.dataset.open).toBe('false')
  })
})
