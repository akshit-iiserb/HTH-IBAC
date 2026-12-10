// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { navigate, registerRoute, startApp } from './app.js'

function mountApp() {
  document.body.innerHTML = '<div id="app"></div>'
  startApp(document.getElementById('app'))
}

// `/` is the RF05 session gate: it resolves getSession() asynchronously
// (skeleton first) before rendering landing or the signed-in shell.
async function flushGate() {
  for (let i = 0; i < 12; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

beforeEach(() => {
  history.replaceState({}, '', '/')
  mountApp()
})

describe('router (frontend redo base)', () => {
  it('renders the landing placeholder at /', async () => {
    navigate('/')
    await flushGate()
    expect(document.querySelector('#main h1')?.textContent).toBe('Hunting the Heavens')
  })

  it('renders the admin login gate at /admin when signed out', async () => {
    navigate('/admin')
    await flushGate()
    expect(document.querySelector('[data-admin-login-form]')).not.toBeNull()
    expect(document.querySelector('#main h1')?.textContent).toBe('Admin sign-in')
  })

  it('keeps /admin/feed (and other admin sub-routes) behind the login gate when signed out', async () => {
    navigate('/admin/feed')
    await flushGate()
    expect(window.location.pathname).toBe('/admin/feed')
    expect(document.querySelector('[data-admin-login-form]')).not.toBeNull()
  })

  it('keeps /admin/settings behind the login gate when signed out', async () => {
    navigate('/admin/settings')
    await flushGate()
    expect(window.location.pathname).toBe('/admin/settings')
    expect(document.querySelector('[data-admin-login-form]')).not.toBeNull()
  })

  it('redirects unknown routes to /', async () => {
    navigate('/no-such-screen')
    await flushGate()
    expect(window.location.pathname).toBe('/')
    expect(document.querySelector('#main h1')?.textContent).toBe('Hunting the Heavens')
  })

  it('runs the previous screen cleanup when navigating away', async () => {
    const cleanup = vi.fn()
    registerRoute('/cleanup-check', () => cleanup)

    navigate('/cleanup-check')
    expect(cleanup).not.toHaveBeenCalled()

    navigate('/')
    await flushGate()
    expect(cleanup).toHaveBeenCalledOnce()
  })
})
