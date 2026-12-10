// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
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

beforeEach(() => {
  document.body.innerHTML = ''
  window.localStorage.clear()
  document.documentElement.dataset.theme = 'heavens'
  reducedFlag = false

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

    expect(cta.getAttribute('href')).toBe('#team-access')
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

  it('renders the auth panel login-before-register and toggles in place', async () => {
    mountLanding()
    await flush()

    const loginForm = document.querySelector('#login-form')
    const registerForm = document.querySelector('#register-form')
    expect(loginForm.getAttribute('data-auth-view')).toBe('login')
    expect(registerForm.getAttribute('data-auth-view')).toBe('register')
    expect(following(loginForm, registerForm)).toBe(true)
    expect(registerForm.hidden).toBe(true)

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
