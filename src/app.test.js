// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { navigate, registerRoute, startApp } from './app.js'

function mountApp() {
  document.body.innerHTML = '<div id="app"></div>'
  startApp(document.getElementById('app'))
}

beforeEach(() => {
  history.replaceState({}, '', '/')
  mountApp()
})

describe('router (frontend redo base)', () => {
  it('renders the landing placeholder at /', () => {
    navigate('/')
    expect(document.querySelector('#main h1')?.textContent).toBe('Hunting the Heavens')
  })

  it('renders the admin placeholder at /admin', () => {
    navigate('/admin')
    expect(document.querySelector('#main h1')?.textContent).toBe('Control Room')
  })

  it('redirects unknown routes to /', () => {
    navigate('/no-such-screen')
    expect(window.location.pathname).toBe('/')
    expect(document.querySelector('#main h1')?.textContent).toBe('Hunting the Heavens')
  })

  it('runs the previous screen cleanup when navigating away', () => {
    const cleanup = vi.fn()
    registerRoute('/cleanup-check', () => cleanup)

    navigate('/cleanup-check')
    expect(cleanup).not.toHaveBeenCalled()

    navigate('/')
    expect(cleanup).toHaveBeenCalledOnce()
  })
})
