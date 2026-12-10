// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

const authMocks = vi.hoisted(() => ({
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  getSession: vi.fn(),
  onChange: vi.fn(),
}))

vi.mock('../lib/api/index.js', () => ({ auth: authMocks }))

import { renderLanding } from './landing.js'

// happy-dom rewrites import.meta.url to an http URL, so resolve via cwd
// (vitest runs from the package root).
const landingCss = readFileSync(`${process.cwd()}/src/sections/landing.css`, 'utf8')

const cleanups = []
let reducedFlag = false
let mockCtx = null
let originals = null

function makeImageData() {
  const data = new Uint8ClampedArray(960 * 400 * 4)
  for (let y = 60; y < 340; y++) {
    for (let x = 120; x < 840; x++) {
      const off = (y * 960 + x) * 4
      data[off] = 255
      data[off + 1] = 255
      data[off + 2] = 255
      data[off + 3] = 255
    }
  }
  return { data }
}

function fakeRect(left, top, width, height) {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  }
}

function flush() {
  return (async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve()
    await new Promise((r) => setTimeout(r, 0))
    for (let i = 0; i < 12; i++) await Promise.resolve()
  })()
}

function mountLanding() {
  const root = document.createElement('div')
  document.body.append(root)
  const cleanup = renderLanding(root)
  cleanups.push(cleanup)
  return { root, cleanup }
}

const following = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

function setFieldValue(form, name, value) {
  const input = form.querySelector(`input[name="${name}"]`)
  input.value = value
  return input
}

function submitForm(form) {
  const event = new window.Event('submit', { bubbles: true, cancelable: true })
  form.dispatchEvent(event)
  return event
}

function fieldErrorText(form, name) {
  const input = form.querySelector(`input[name="${name}"]`)
  const field = input.closest('.hth-field')
  return field.querySelector('.hth-field__error').textContent
}

function authScrim() {
  return document.querySelector('.hth-dialog-scrim')
}

/** Pop the TEAM ACCESS modal via the hero CTA (login view). */
function openLoginDialog() {
  const cta = document.querySelector('.hero-cta .btn-primary')
  cta.click()
  return cta
}

const ANDROMEDA_SESSION = {
  user: {
    id: 'demo-team-andromeda',
    username: 'demo-andromeda',
    displayName: 'Team Andromeda',
    email: 'demo-andromeda@hth2027.example',
  },
}

beforeEach(() => {
  document.body.innerHTML = ''
  window.localStorage.clear()
  document.documentElement.dataset.theme = 'heavens'
  reducedFlag = false

  authMocks.login.mockReset()
  authMocks.register.mockReset()
  authMocks.logout.mockReset()
  authMocks.getSession.mockReset()
  authMocks.onChange.mockReset()
  authMocks.onChange.mockImplementation(() => () => {})
  authMocks.getSession.mockResolvedValue(null)
  authMocks.login.mockRejectedValue(new Error('Could not sign in. Check your username and password and try again.'))
  authMocks.register.mockRejectedValue(new Error('Registration failed. Check your details and try again.'))

  originals = {
    getContext: window.HTMLCanvasElement.prototype.getContext,
    getBoundingClientRect: window.Element.prototype.getBoundingClientRect,
    matchMedia: window.matchMedia,
    play: window.HTMLMediaElement ? window.HTMLMediaElement.prototype.play : undefined,
    pause: window.HTMLMediaElement ? window.HTMLMediaElement.prototype.pause : undefined,
    fontsDescriptor: Object.getOwnPropertyDescriptor(document, 'fonts'),
  }

  mockCtx = {
    fillStyle: '',
    globalAlpha: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 60 })),
    getImageData: vi.fn(() => makeImageData()),
    save: vi.fn(),
    restore: vi.fn(),
  }
  window.HTMLCanvasElement.prototype.getContext = vi.fn(() => mockCtx)
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { load: vi.fn(async () => []) },
  })
  window.matchMedia = vi.fn((query) => ({
    matches: query.includes('prefers-reduced-motion') ? reducedFlag : false,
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

describe('landing hero (RF02)', () => {
  it('builds the title bitmap and reserves its geometry on the title box', async () => {
    mountLanding()
    await flush()

    const titleBox = document.querySelector('.hero-title-box')
    expect(titleBox.style.aspectRatio).toMatch(/^96 \/ \d+$/)
    expect(document.fonts.load).toHaveBeenCalledWith('800 100px Geist')
    // geometry ran against the stubbed hero rect: canvas was sized to it
    expect(document.querySelector('.hero-canvas-in').width).toBe(1280)
    // static/animated frame painted something
    expect(mockCtx.clearRect).toHaveBeenCalled()
    expect(mockCtx.fillRect).toHaveBeenCalled()
  })

  it('orders the hero: video, canvas, title-box/h1, pill, copy, CTA', () => {
    mountLanding()
    const video = document.querySelector('.bh-video')
    const canvas = document.querySelector('.hero-canvas-in')
    const titleBox = document.querySelector('.hero-title-box')
    const heading = document.querySelector('.hero h1.sr-only')
    const pill = document.querySelector('.hero-pill')
    const copy = document.querySelector('.hero-copy')
    const cta = document.querySelector('.hero-cta .btn-primary')

    expect(video).not.toBeNull()
    expect(following(video, canvas)).toBe(true)
    expect(following(canvas, titleBox)).toBe(true)
    expect(following(titleBox, heading)).toBe(true)
    expect(following(heading, pill)).toBe(true)
    expect(following(pill, copy)).toBe(true)
    expect(following(copy, cta)).toBe(true)

    expect(heading.textContent).toBe('Hunting the Heavens')
    expect(canvas.getAttribute('aria-hidden')).toBe('true')
    expect(video.getAttribute('tabindex')).toBe('-1')
    expect(video.hasAttribute('autoplay')).toBe(true)
    expect(video.hasAttribute('muted')).toBe(true)
    expect(video.hasAttribute('loop')).toBe(true)
    expect(video.hasAttribute('playsinline')).toBe(true)
    expect(video.getAttribute('poster')).toBeTruthy()
    const sources = [...video.querySelectorAll('source')].map((s) => s.getAttribute('type'))
    expect(sources).toEqual(['video/webm', 'video/mp4'])

    // RF05 modal pop: "Enter the hunt" is a button opening the dialog,
    // no longer an anchor to an inline panel.
    expect(cta.tagName).toBe('BUTTON')
    expect(cta.getAttribute('type')).toBe('button')
    expect(cta.getAttribute('href')).toBeNull()
    expect(document.querySelector('.hero-cta .btn-secondary')?.getAttribute('href')).toBe('#how')
  })

  it('renders no hero tagline block and uses Geist for hero pill, hint, and CTAs', () => {
    mountLanding()

    expect(document.querySelector('.hero-sub')).toBeNull()
    expect(document.querySelector('.hero-tagline')).toBeNull()
    expect(document.querySelector('.byline')).toBeNull()
    const hero = document.querySelector('.hero')
    expect(hero.textContent).not.toContain('Hunting the Heavens by')
    expect(hero.textContent).not.toContain('Tonight the campus becomes a star chart')
    expect(hero.textContent).not.toContain('The sky is not above us.')

    expect(document.querySelector('.hero-pill')?.textContent).toContain(
      'One night under the Bhopal sky',
    )
    expect(document.querySelector('.hero-hint')?.textContent).toBe(
      'Move your cursor through the field. Click the sky. Click the name.',
    )
    expect(document.querySelector('.hero-cta .btn-primary')?.textContent).toContain('Enter the hunt')

    expect(landingCss).not.toMatch(/\.hero-sub\b/)
    expect(landingCss).not.toMatch(/\.hero-tagline\b/)
    expect(landingCss).not.toMatch(/\.byline\b/)
    expect(landingCss).toMatch(/\.hero-pill\s*\{[^}]*font-family:\s*var\(--font-sans\)/)
    expect(landingCss).toMatch(/\.hero-hint\s*\{[^}]*font-family:\s*var\(--font-sans\)/)
    expect(landingCss).toMatch(
      /\.hero-cta \.btn\s*\{[^}]*font-family:\s*var\(--font-sans\)[^}]*font-weight:\s*600/,
    )
  })

  it('renders the auth panel inside the (closed) dialog, login-before-register, toggling in place', async () => {
    mountLanding()
    await flush()

    // The panel is NOT in the hero flow anymore: it lives in the dialog.
    const panel = document.querySelector('#team-access')
    expect(panel).not.toBeNull()
    expect(panel.closest('.hero')).toBeNull()
    expect(panel.closest('.hth-dialog')).not.toBeNull()
    const scrim = document.querySelector('.hth-dialog-scrim')
    expect(scrim.hidden).toBe(true)
    expect(scrim.isOpen()).toBe(false)

    const loginForm = document.querySelector('#login-form')
    const registerForm = document.querySelector('#register-form')
    expect(loginForm.getAttribute('data-auth-view')).toBe('login')
    expect(registerForm.getAttribute('data-auth-view')).toBe('register')
    expect(following(loginForm, registerForm)).toBe(true)
    expect(registerForm.hidden).toBe(true)

    // Open the pop via the hero CTA, then toggle inside it.
    document.querySelector('.hero-cta .btn-primary').click()
    expect(scrim.hidden).toBe(false)
    expect(scrim.isOpen()).toBe(true)

    const loginNames = [...loginForm.querySelectorAll('input')].map((i) => i.getAttribute('name'))
    expect(loginNames).toEqual(['username', 'password'])
    const registerNames = [...registerForm.querySelectorAll('input')].map((i) => i.getAttribute('name'))
    expect(registerNames).toEqual(['joinCode', 'teamName', 'username', 'password', 'confirmPassword'])

    const usernameInput = loginForm.querySelector('input[name="username"]')
    const label = loginForm.querySelector(`label[for="${usernameInput.id}"]`)
    expect(label).not.toBeNull()
    expect(label.textContent).toBe('Username')

    const registerAction = document.querySelector('[data-auth-action="register"]')
    registerAction.click()
    expect(registerForm.hidden).toBe(false)
    expect(loginForm.hidden).toBe(true)

    const loginAction = document.querySelector('[data-auth-action="login"]')
    loginAction.click()
    expect(registerForm.hidden).toBe(true)
    expect(loginForm.hidden).toBe(false)

    const submitEvent = new window.Event('submit', { bubbles: true, cancelable: true })
    loginForm.dispatchEvent(submitEvent)
    expect(submitEvent.defaultPrevented).toBe(true)
  })

  it('reduced motion: no autoplay, poster remains, one static frame', async () => {
    reducedFlag = true
    mountLanding()
    await flush()

    const video = document.querySelector('.bh-video')
    expect(video.hasAttribute('autoplay')).toBe(false)
    expect(video.getAttribute('poster')).toBeTruthy()
    expect(mockCtx.clearRect).toHaveBeenCalled()
    expect(mockCtx.fillRect).toHaveBeenCalled()
  })

  it('cleanup stops window listeners and the animation loop', async () => {
    const { cleanup } = mountLanding()
    await flush()

    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame')
    const drawsBefore = mockCtx.clearRect.mock.calls.length

    cleanup()

    const removedTypes = removeSpy.mock.calls.map(([type]) => type)
    expect(removedTypes).toContain('pointermove')
    expect(removedTypes).toContain('pointerup')
    expect(removedTypes).toContain('scroll')
    expect(cancelSpy).toHaveBeenCalled()

    await new Promise((r) => setTimeout(r, 80))
    expect(mockCtx.clearRect.mock.calls.length).toBe(drawsBefore)

    expect(() => cleanup()).not.toThrow()
  })
})

describe('landing auth panel (RF05)', () => {
  it('rejects a bad-username login client-side with a field error and no API call', async () => {
    mountLanding()
    await flush()
    openLoginDialog()
    const loginForm = document.querySelector('#login-form')
    const usernameInput = setFieldValue(loginForm, 'username', 'Bad Name!')
    setFieldValue(loginForm, 'password', 'demo-password-1')

    submitForm(loginForm)
    await flush()

    expect(authMocks.login).not.toHaveBeenCalled()
    expect(fieldErrorText(loginForm, 'username')).toMatch(/3–32/)
    expect(usernameInput.getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(usernameInput)
  })

  it('login requires a username and a password before any API call', async () => {
    mountLanding()
    await flush()
    openLoginDialog()
    const loginForm = document.querySelector('#login-form')

    submitForm(loginForm)
    await flush()

    expect(authMocks.login).not.toHaveBeenCalled()
    expect(fieldErrorText(loginForm, 'username')).toBe('Enter your username.')
    expect(fieldErrorText(loginForm, 'password')).toBe('Enter your password.')
  })

  it('register rejects a missing join code, short password and mismatched confirm without an API call', async () => {
    mountLanding()
    await flush()
    openLoginDialog()
    document.querySelector('[data-auth-action="register"]').click()
    const registerForm = document.querySelector('#register-form')

    // Missing join code (everything else valid).
    setFieldValue(registerForm, 'teamName', 'Team Lyra')
    setFieldValue(registerForm, 'username', 'lyra')
    setFieldValue(registerForm, 'password', 'password-1')
    setFieldValue(registerForm, 'confirmPassword', 'password-1')
    const joinCodeInput = registerForm.querySelector('input[name="joinCode"]')
    submitForm(registerForm)
    await flush()
    expect(authMocks.register).not.toHaveBeenCalled()
    expect(fieldErrorText(registerForm, 'joinCode')).toBe('Enter the join code.')
    expect(document.activeElement).toBe(joinCodeInput)

    // Short password.
    setFieldValue(registerForm, 'joinCode', 'HTH2027')
    setFieldValue(registerForm, 'password', 'short')
    setFieldValue(registerForm, 'confirmPassword', 'short')
    submitForm(registerForm)
    await flush()
    expect(authMocks.register).not.toHaveBeenCalled()
    expect(fieldErrorText(registerForm, 'password')).toMatch(/at least 8/)

    // Mismatched confirm.
    setFieldValue(registerForm, 'password', 'password-1')
    setFieldValue(registerForm, 'confirmPassword', 'password-2')
    submitForm(registerForm)
    await flush()
    expect(authMocks.register).not.toHaveBeenCalled()
    expect(fieldErrorText(registerForm, 'confirmPassword')).toBe('Passwords do not match.')

    // Team name outside 2–40 chars.
    setFieldValue(registerForm, 'confirmPassword', 'password-1')
    setFieldValue(registerForm, 'teamName', 'A')
    submitForm(registerForm)
    await flush()
    expect(authMocks.register).not.toHaveBeenCalled()
    expect(fieldErrorText(registerForm, 'teamName')).toMatch(/2–40/)
    setFieldValue(registerForm, 'teamName', 'Team Lyra')

    // Bad username characters.
    setFieldValue(registerForm, 'username', 'Bad Name!')
    setFieldValue(registerForm, 'confirmPassword', 'password-1')
    submitForm(registerForm)
    await flush()
    expect(authMocks.register).not.toHaveBeenCalled()
    expect(fieldErrorText(registerForm, 'username')).toMatch(/3–32/)
  })

  it('login success calls the adapter normalized, then re-enables the form', async () => {
    authMocks.login.mockResolvedValue(ANDROMEDA_SESSION)
    mountLanding()
    await flush()
    openLoginDialog()
    const loginForm = document.querySelector('#login-form')
    setFieldValue(loginForm, 'username', ' Demo-Andromeda ')
    setFieldValue(loginForm, 'password', 'demo-password-1')

    submitForm(loginForm)
    await flush()

    expect(authMocks.login).toHaveBeenCalledWith({
      username: 'demo-andromeda',
      password: 'demo-password-1',
    })
    const submitButton = loginForm.querySelector('button[type="submit"]')
    expect(submitButton.disabled).toBe(false)
    expect(submitButton.textContent).toBe('ENTER')
    expect(loginForm.getAttribute('aria-busy')).toBe('false')
    expect(loginForm.querySelector('input[name="password"]').value).toBe('')
    // Success closes the modal pop.
    expect(authScrim().hidden).toBe(true)
    expect(authScrim().isOpen()).toBe(false)
  })

  it('register success calls the adapter without the confirm password, then re-enables', async () => {
    authMocks.register.mockResolvedValue({
      user: { id: 'mock-team-lyra', username: 'lyra', displayName: 'Team Lyra', email: 'lyra@hth2027.example' },
    })
    mountLanding()
    await flush()
    openLoginDialog()
    document.querySelector('[data-auth-action="register"]').click()
    const registerForm = document.querySelector('#register-form')
    setFieldValue(registerForm, 'joinCode', ' HTH2027 ')
    setFieldValue(registerForm, 'teamName', ' Team Lyra ')
    setFieldValue(registerForm, 'username', 'Lyra')
    setFieldValue(registerForm, 'password', 'password-1')
    setFieldValue(registerForm, 'confirmPassword', 'password-1')

    submitForm(registerForm)
    await flush()

    expect(authMocks.register).toHaveBeenCalledWith({
      joinCode: 'HTH2027',
      teamName: 'Team Lyra',
      username: 'lyra',
      password: 'password-1',
    })
    const submitButton = registerForm.querySelector('button[type="submit"]')
    expect(submitButton.disabled).toBe(false)
    expect(submitButton.textContent).toBe('REGISTER TEAM')
    expect(registerForm.getAttribute('aria-busy')).toBe('false')
    // Success closes the modal pop.
    expect(authScrim().hidden).toBe(true)
  })

  it('announces a generic failure in the shared status line, leaks nothing, and re-enables', async () => {
    authMocks.login.mockRejectedValue(new Error('pg: duplicate key value violates secret constraint'))
    mountLanding()
    await flush()
    openLoginDialog()
    const loginForm = document.querySelector('#login-form')
    setFieldValue(loginForm, 'username', 'demo-andromeda')
    setFieldValue(loginForm, 'password', 'wrong-password')

    submitForm(loginForm)
    await flush()

    const status = document.querySelector('#auth-status')
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.hidden).toBe(false)
    expect(status.textContent).toBe('Could not sign in. Check your username and password and try again.')
    expect(status.textContent).not.toContain('pg:')
    expect(status.textContent).not.toContain('secret')
    const submitButton = loginForm.querySelector('button[type="submit"]')
    expect(submitButton.disabled).toBe(false)
    expect(submitButton.textContent).toBe('ENTER')
    expect(loginForm.querySelector('input[name="username"]').disabled).toBe(false)
  })

  it('uses offline copy when the browser reports offline', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false })
    try {
      authMocks.login.mockRejectedValue(new Error('network exploded'))
      mountLanding()
      await flush()
      openLoginDialog()
      const loginForm = document.querySelector('#login-form')
      setFieldValue(loginForm, 'username', 'demo-andromeda')
      setFieldValue(loginForm, 'password', 'demo-password-1')

      submitForm(loginForm)
      await flush()

      expect(document.querySelector('#auth-status').textContent).toMatch(/offline/i)
      expect(document.querySelector('#auth-status').textContent).toMatch(/check your connection/i)
    } finally {
      if (descriptor) Object.defineProperty(window.navigator, 'onLine', descriptor)
      else {
        try { delete window.navigator.onLine } catch { /* best effort */ }
        Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true })
      }
    }
  })

  it('blocks a second submit while busy and switches the submit label', async () => {
    let resolveLogin
    authMocks.login.mockImplementation(() => new Promise((resolve) => { resolveLogin = resolve }))
    mountLanding()
    await flush()
    openLoginDialog()
    const loginForm = document.querySelector('#login-form')
    setFieldValue(loginForm, 'username', 'demo-andromeda')
    setFieldValue(loginForm, 'password', 'demo-password-1')
    const submitButton = loginForm.querySelector('button[type="submit"]')

    submitForm(loginForm)
    // Busy synchronously after the first submit.
    expect(submitButton.textContent).toBe('Entering')
    expect(submitButton.disabled).toBe(true)
    expect(loginForm.querySelector('input[name="username"]').disabled).toBe(true)
    expect(loginForm.getAttribute('aria-busy')).toBe('true')

    submitForm(loginForm)
    expect(authMocks.login).toHaveBeenCalledTimes(1)

    resolveLogin(ANDROMEDA_SESSION)
    await flush()
    expect(authMocks.login).toHaveBeenCalledTimes(1)
    expect(submitButton.textContent).toBe('ENTER')
    expect(submitButton.disabled).toBe(false)
  })

  it('toggle clears field errors and the shared status', async () => {
    authMocks.login.mockRejectedValue(new Error('Could not sign in.'))
    mountLanding()
    await flush()
    openLoginDialog()
    const loginForm = document.querySelector('#login-form')
    const registerForm = document.querySelector('#register-form')

    // Field errors on login.
    submitForm(loginForm)
    await flush()
    expect(fieldErrorText(loginForm, 'username')).not.toBe('')

    // Switch to register: login errors cleared, status cleared.
    document.querySelector('[data-auth-action="register"]').click()
    expect(registerForm.hidden).toBe(false)
    expect(fieldErrorText(loginForm, 'username')).toBe('')
    expect(fieldErrorText(loginForm, 'password')).toBe('')
    expect(document.querySelector('#auth-status').textContent).toBe('')
    expect(document.querySelector('#auth-status').hidden).toBe(true)

    // Register errors, then back to login: cleared again.
    submitForm(registerForm)
    await flush()
    expect(fieldErrorText(registerForm, 'joinCode')).not.toBe('')
    document.querySelector('[data-auth-action="login"]').click()
    expect(loginForm.hidden).toBe(false)
    expect(fieldErrorText(registerForm, 'joinCode')).toBe('')
    expect(fieldErrorText(registerForm, 'username')).toBe('')
  })
})

describe('landing TEAM ACCESS modal pop (RF05 follow-up)', () => {
  it('Enter the hunt pops the dialog in login view, labelled, with focus on username', async () => {
    mountLanding()
    await flush()

    const scrim = authScrim()
    expect(scrim.hidden).toBe(true)
    const dialogPanel = scrim.querySelector('.hth-dialog')
    expect(dialogPanel.getAttribute('role')).toBe('dialog')
    expect(dialogPanel.getAttribute('aria-modal')).toBe('true')
    expect(dialogPanel.getAttribute('aria-labelledby')).toBe('team-access-title')
    expect(document.querySelector('#team-access-title').textContent).toBe('Team access')

    openLoginDialog()

    expect(scrim.hidden).toBe(false)
    expect(scrim.isOpen()).toBe(true)
    expect(document.querySelector('#login-form').hidden).toBe(false)
    expect(document.querySelector('#register-form').hidden).toBe(true)
    expect(document.activeElement).toBe(document.querySelector('#login-username'))
  })

  it('header Register opens the dialog in register view with focus on join code', async () => {
    mountLanding()
    await flush()

    const registerButton = document.querySelector('.site-header__action-btn')
    expect(registerButton).not.toBeNull()
    expect(registerButton.textContent).toBe('Register')
    registerButton.click()

    expect(authScrim().hidden).toBe(false)
    expect(document.querySelector('#register-form').hidden).toBe(false)
    expect(document.querySelector('#login-form').hidden).toBe(true)
    expect(document.activeElement).toBe(document.querySelector('#register-join-code'))
  })

  it('header Team access link opens the dialog in login view without anchor scrolling', async () => {
    mountLanding()
    await flush()

    const hashBefore = window.location.hash
    const link = document.querySelector('.nav-links a[href="#team-access"]')
    expect(link).not.toBeNull()
    link.click()

    expect(authScrim().hidden).toBe(false)
    expect(document.querySelector('#login-form').hidden).toBe(false)
    expect(document.querySelector('#register-form').hidden).toBe(true)
    expect(window.location.hash).toBe(hashBefore)
    expect(document.activeElement).toBe(document.querySelector('#login-username'))
  })

  it('Escape closes the dialog and restores focus to the Enter CTA', async () => {
    mountLanding()
    await flush()

    const cta = openLoginDialog()
    expect(authScrim().isOpen()).toBe(true)

    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    expect(authScrim().hidden).toBe(true)
    expect(authScrim().isOpen()).toBe(false)
    expect(document.activeElement).toBe(cta)
  })

  it('the dialog close button closes and restores focus to the header Register trigger', async () => {
    mountLanding()
    await flush()

    const registerButton = document.querySelector('.site-header__action-btn')
    registerButton.click()
    expect(authScrim().isOpen()).toBe(true)

    document.querySelector('.hth-dialog__close').click()

    expect(authScrim().hidden).toBe(true)
    expect(document.activeElement).toBe(registerButton)
  })

  it('toggle expands register inside the open dialog', async () => {
    mountLanding()
    await flush()
    openLoginDialog()

    document.querySelector('[data-auth-action="register"]').click()
    expect(authScrim().isOpen()).toBe(true)
    expect(document.querySelector('#register-form').hidden).toBe(false)
    expect(document.querySelector('#login-form').hidden).toBe(true)
    expect(document.activeElement).toBe(document.querySelector('#register-join-code'))

    document.querySelector('[data-auth-action="login"]').click()
    expect(authScrim().isOpen()).toBe(true)
    expect(document.querySelector('#login-form').hidden).toBe(false)
    expect(document.querySelector('#register-form').hidden).toBe(true)
  })

  it('unmount with the dialog open closes and removes it and its listeners', async () => {
    const { cleanup } = mountLanding()
    await flush()
    openLoginDialog()
    expect(authScrim()).not.toBeNull()
    expect(authScrim().isOpen()).toBe(true)

    // The dialog primitive listens on document (not window).
    const removeSpy = vi.spyOn(document, 'removeEventListener')
    cleanup()

    expect(document.querySelector('.hth-dialog-scrim')).toBeNull()
    const removedTypes = removeSpy.mock.calls.map(([type]) => type)
    expect(removedTypes).toContain('keydown')

    // Escape after unmount is a harmless no-op.
    expect(() => {
      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    }).not.toThrow()
    expect(() => cleanup()).not.toThrow()
  })
})
