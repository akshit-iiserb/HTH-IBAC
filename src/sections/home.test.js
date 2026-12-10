// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const authMocks = vi.hoisted(() => {
  const listeners = new Set()
  const auth = {
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    getSession: vi.fn(),
    onChange: vi.fn((listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }),
  }
  const game = {
    getTeamState: vi.fn(),
    getSectionContent: vi.fn(),
    submitAnswer: vi.fn(),
    completeStoryHop: vi.fn(),
    requestPointing: vi.fn(),
  }
  return {
    auth,
    game,
    listeners,
    emit(session) {
      for (const listener of [...listeners]) listener(session)
    },
  }
})

vi.mock('../lib/api/index.js', () => ({ auth: authMocks.auth, game: authMocks.game }))

import { renderHome } from './home.js'

const cleanups = []
let originals = null
let mockCtx = null

const ANDROMEDA_SESSION = {
  user: {
    id: 'demo-team-andromeda',
    username: 'demo-andromeda',
    displayName: 'Team Andromeda',
    email: 'demo-andromeda@hth2027.example',
  },
}

const LYRA_SESSION = {
  user: {
    id: 'mock-team-lyra',
    username: 'lyra',
    displayName: 'Team Lyra',
    email: 'lyra@hth2027.example',
  },
}

function makeImageData() {
  const data = new Uint8ClampedArray(960 * 400 * 4)
  for (let y = 60; y < 340; y++) {
    for (let x = 120; x < 840; x++) {
      const off = (y * 960 + x) * 4
      data[off] = 255
      data[off + 3] = 255
    }
  }
  return { data }
}

function fakeRect(left, top, width, height) {
  return {
    x: left, y: top, left, top, width, height,
    right: left + width, bottom: top + height, toJSON: () => ({}),
  }
}

async function flush() {
  for (let i = 0; i < 12; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

function mountHome() {
  const root = document.createElement('div')
  document.body.append(root)
  const cleanup = renderHome(root)
  cleanups.push(cleanup)
  return { root, cleanup }
}

function setFieldValue(form, name, value) {
  const input = form.querySelector(`input[name="${name}"]`)
  input.value = value
  return input
}

function submitForm(form) {
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
}

beforeEach(() => {
  document.body.innerHTML = ''
  window.localStorage.clear()
  document.documentElement.dataset.theme = 'heavens'

  authMocks.listeners.clear()
  authMocks.auth.login.mockReset()
  authMocks.auth.register.mockReset()
  authMocks.auth.logout.mockReset()
  authMocks.auth.getSession.mockReset()
  authMocks.auth.onChange.mockReset()
  authMocks.auth.onChange.mockImplementation((listener) => {
    authMocks.listeners.add(listener)
    return () => authMocks.listeners.delete(listener)
  })
  authMocks.game.getTeamState.mockReset()
  authMocks.game.getSectionContent.mockReset()
  authMocks.game.submitAnswer.mockReset()
  authMocks.game.completeStoryHop.mockReset()
  authMocks.game.requestPointing.mockReset()
  authMocks.game.getTeamState.mockResolvedValue({
    team: { display_name: 'Team Andromeda', username: 'demo-andromeda' },
    sections: [
      { id: 'sec-alpha', title: 'Alpha Section', sort_order: 1, status: 'completed' },
      { id: 'sec-beta', title: 'Beta Section', sort_order: 2, status: 'unlocked' },
      { id: 'sec-gamma', title: 'Gamma Section', sort_order: 3, status: 'locked' },
    ],
    totals: { solved_count: 2, points: 150 },
  })
  authMocks.auth.getSession.mockResolvedValue(null)
  authMocks.auth.login.mockResolvedValue(ANDROMEDA_SESSION)
  authMocks.auth.register.mockResolvedValue(LYRA_SESSION)
  authMocks.auth.logout.mockImplementation(async () => { authMocks.emit(null) })

  originals = {
    getContext: window.HTMLCanvasElement.prototype.getContext,
    getBoundingClientRect: window.Element.prototype.getBoundingClientRect,
    matchMedia: window.matchMedia,
    play: window.HTMLMediaElement ? window.HTMLMediaElement.prototype.play : undefined,
    pause: window.HTMLMediaElement ? window.HTMLMediaElement.prototype.pause : undefined,
    fontsDescriptor: Object.getOwnPropertyDescriptor(document, 'fonts'),
  }
  mockCtx = {
    fillStyle: '', globalAlpha: 1, font: '', textAlign: '', textBaseline: '',
    fillRect: vi.fn(), clearRect: vi.fn(), fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 60 })),
    getImageData: vi.fn(() => makeImageData()),
    save: vi.fn(), restore: vi.fn(),
  }
  window.HTMLCanvasElement.prototype.getContext = vi.fn(() => mockCtx)
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { load: vi.fn(async () => []) },
  })
  window.matchMedia = vi.fn((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }))
  window.Element.prototype.getBoundingClientRect = function () {
    if (this.classList && this.classList.contains('hero')) return fakeRect(0, 0, 1280, 900)
    if (this.classList && this.classList.contains('hero-title-box')) return fakeRect(192, 300, 896, 318)
    return originals.getBoundingClientRect.call(this)
  }
  if (window.HTMLMediaElement) {
    window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve())
    window.HTMLMediaElement.prototype.pause = vi.fn()
  }
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup() } catch { /* already stopped */ }
  }
  if (!originals) return
  window.HTMLCanvasElement.prototype.getContext = originals.getContext
  window.Element.prototype.getBoundingClientRect = originals.getBoundingClientRect
  window.matchMedia = originals.matchMedia
  if (window.HTMLMediaElement) {
    if (originals.play) window.HTMLMediaElement.prototype.play = originals.play
    if (originals.pause) window.HTMLMediaElement.prototype.pause = originals.pause
  }
  if (originals.fontsDescriptor) {
    Object.defineProperty(document, 'fonts', originals.fontsDescriptor)
  } else {
    try { delete document.fonts } catch { /* best effort */ }
  }
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('home session gate (RF05)', () => {
  it('shows a loading skeleton first — no flash of landing while resolving', async () => {
    let resolveSession
    authMocks.auth.getSession.mockImplementation(
      () => new Promise((resolve) => { resolveSession = resolve }),
    )

    mountHome()
    // Synchronously after mount: skeleton only, landing not yet rendered.
    expect(document.querySelector('[data-home-loading]')).not.toBeNull()
    expect(document.querySelector('#login-form')).toBeNull()
    expect(document.querySelector('#main').textContent).toMatch(/Acquiring signal/)

    resolveSession(null)
    await flush()
    expect(document.querySelector('[data-home-loading]')).toBeNull()
    expect(document.querySelector('#login-form')).not.toBeNull()
  })

  it('signed out renders the landing auth panel', async () => {
    mountHome()
    await flush()

    expect(document.querySelector('#login-form')).not.toBeNull()
    expect(document.querySelector('#login-form').getAttribute('data-auth-view')).toBe('login')
    expect(document.querySelector('[data-home-menu]')).toBeNull()
  })

  it('session restore on reload: a persisted session goes straight to the signed-in shell', async () => {
    authMocks.auth.getSession.mockResolvedValue(ANDROMEDA_SESSION)

    mountHome()
    await flush()

    expect(document.querySelector('#login-form')).toBeNull()
    expect(document.querySelector('.site-team-name').textContent).toBe('Team Andromeda')
    expect(document.querySelector('[data-home-menu] h1').textContent).toBe('Team Andromeda')
    // RF07: the placeholder is replaced by the hunt menu from getTeamState.
    expect(document.querySelector('[data-hunt-menu]')).not.toBeNull()
    expect(document.querySelector('[data-home-menu]').textContent).toContain('Alpha Section')
    expect(document.querySelector('[data-home-menu]').textContent).toContain('Beta Section')
    expect(document.querySelector('[data-home-menu]').textContent).not.toContain('The hunt menu arrives next')
    const logoutButtons = [...document.querySelectorAll('button')].filter((b) => b.textContent === 'LOGOUT')
    expect(logoutButtons.length).toBeGreaterThanOrEqual(1)
    const mapSlot = document.querySelector('[data-map-slot]')
    expect(mapSlot).not.toBeNull()
    expect(mapSlot.hasAttribute('hidden')).toBe(false)
  })

  it('login success transitions to the signed-in shell with the team name', async () => {
    // No onChange emit: the landing success callback must drive the gate.
    authMocks.auth.login.mockResolvedValue(ANDROMEDA_SESSION)
    mountHome()
    await flush()

    // Sign in from the modal pop opened by "Enter the hunt".
    document.querySelector('.hero-cta .btn-primary').click()
    expect(document.querySelector('.hth-dialog-scrim').hidden).toBe(false)
    const loginForm = document.querySelector('#login-form')
    setFieldValue(loginForm, 'username', 'demo-andromeda')
    setFieldValue(loginForm, 'password', 'demo-password-1')
    submitForm(loginForm)
    await flush()

    expect(authMocks.auth.login).toHaveBeenCalledWith({
      username: 'demo-andromeda',
      password: 'demo-password-1',
    })
    expect(document.querySelector('#login-form')).toBeNull()
    // No orphaned dialog after the gate swaps landing for the shell.
    expect(document.querySelector('.hth-dialog-scrim')).toBeNull()
    expect(document.querySelector('[data-home-menu] h1')?.textContent).toBe('Team Andromeda')
  })

  it('register success transitions to the signed-in shell', async () => {
    authMocks.auth.register.mockResolvedValue(LYRA_SESSION)
    mountHome()
    await flush()

    // Open the modal, then expand register inside it.
    document.querySelector('.hero-cta .btn-primary').click()
    document.querySelector('[data-auth-action="register"]').click()
    const registerForm = document.querySelector('#register-form')
    setFieldValue(registerForm, 'joinCode', 'HTH2027')
    setFieldValue(registerForm, 'teamName', 'Team Lyra')
    setFieldValue(registerForm, 'username', 'lyra')
    setFieldValue(registerForm, 'password', 'password-1')
    setFieldValue(registerForm, 'confirmPassword', 'password-1')
    submitForm(registerForm)
    await flush()

    expect(authMocks.auth.register).toHaveBeenCalledTimes(1)
    expect(document.querySelector('#register-form')).toBeNull()
    expect(document.querySelector('.hth-dialog-scrim')).toBeNull()
    expect(document.querySelector('[data-home-menu] h1')?.textContent).toBe('Team Lyra')
  })

  it('logout signs out via the adapter and returns to a fresh landing', async () => {
    authMocks.auth.getSession.mockResolvedValue(ANDROMEDA_SESSION)
    mountHome()
    await flush()
    expect(document.querySelector('[data-home-menu]')).not.toBeNull()

    const logoutButton = document.querySelector('[data-home-menu] [data-action="logout"]')
    expect(logoutButton).not.toBeNull()
    logoutButton.click()
    await flush()

    expect(authMocks.auth.logout).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-home-menu]')).toBeNull()
    const loginForm = document.querySelector('#login-form')
    expect(loginForm).not.toBeNull()
    // Panel state cleared: fresh fields, login view showing.
    expect(loginForm.querySelector('input[name="username"]').value).toBe('')
    expect(loginForm.querySelector('input[name="password"]').value).toBe('')
    expect(document.querySelector('#register-form').hidden).toBe(true)
  })

  it('logout still returns to landing when the adapter does not emit onChange', async () => {
    authMocks.auth.getSession.mockResolvedValue(ANDROMEDA_SESSION)
    authMocks.auth.logout.mockReset()
    authMocks.auth.logout.mockResolvedValue(undefined)
    mountHome()
    await flush()

    document.querySelector('[data-home-menu] [data-action="logout"]').click()
    await flush()

    expect(authMocks.auth.logout).toHaveBeenCalledTimes(1)
    expect(document.querySelector('#login-form')).not.toBeNull()
  })

  it('auth.onChange drives login/logout transitions and cleanup unsubscribes', async () => {
    mountHome()
    await flush()
    expect(document.querySelector('#login-form')).not.toBeNull()
    expect(authMocks.listeners.size).toBe(1)

    authMocks.emit(ANDROMEDA_SESSION)
    await flush()
    expect(document.querySelector('[data-home-menu] h1')?.textContent).toBe('Team Andromeda')

    authMocks.emit(null)
    await flush()
    expect(document.querySelector('#login-form')).not.toBeNull()

    const { cleanup } = { cleanup: cleanups[cleanups.length - 1] }
    cleanup()
    expect(authMocks.listeners.size).toBe(0)

    // After cleanup, further auth events must not re-render the gate.
    authMocks.emit(ANDROMEDA_SESSION)
    await flush()
    expect(document.querySelector('[data-home-menu]')).toBeNull()
    expect(() => cleanup()).not.toThrow()
  })
})
