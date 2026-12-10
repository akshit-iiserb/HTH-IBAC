// @vitest-environment happy-dom
// Adversarial (verify/v3): theme.js hostile stored values / throwing storage.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  THEME_ORDER,
  applyTheme,
  getFieldPalette,
  initTheme,
  isValidTheme,
  nextTheme,
} from './theme.js'

beforeEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.theme
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('v3 hostile theme values', () => {
  it('case/whitespace/pollution-ish names are never valid themes', () => {
    for (const bad of ['HEAVENS', ' heavens', 'heavens ', '', '__proto__', 'constructor', 'heavens\x00', null, undefined, 42]) {
      expect(isValidTheme(bad)).toBe(false)
    }
    for (const good of THEME_ORDER) expect(isValidTheme(good)).toBe(true)
  })

  it('nextTheme cycles and wraps; unknown input falls back to the first theme', () => {
    expect(nextTheme('heavens')).toBe('midnight')
    expect(nextTheme('midnight')).toBe('nebula')
    expect(nextTheme('nebula')).toBe('heavens')
    expect(nextTheme('bogus')).toBe('heavens')
    expect(nextTheme(null)).toBe('heavens')
    expect(nextTheme(undefined)).toBe('heavens')
  })

  it('applyTheme with a hostile name applies the default and never poisons dataset', () => {
    expect(applyTheme('"><script>alert(1)</script>')).toBe('heavens')
    expect(document.documentElement.dataset.theme).toBe('heavens')
    expect(applyTheme('nebula')).toBe('nebula')
    expect(document.documentElement.dataset.theme).toBe('nebula')
    expect(window.localStorage.getItem('hth-theme')).toBe('nebula')
  })

  it('initTheme ignores a hostile persisted value', () => {
    window.localStorage.setItem('hth-theme', '"><img onerror=x>')
    expect(initTheme()).toBe('heavens')
    expect(document.documentElement.dataset.theme).toBe('heavens')
  })

  it('throwing storage neither breaks applyTheme nor initTheme', () => {
    // Spy on the instance theme.js actually calls (window.localStorage.*);
    // prototype spies do not intercept happy-dom's storage methods.
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('quota') })
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => { throw new Error('denied') })
    expect(() => applyTheme('midnight')).not.toThrow()
    expect(document.documentElement.dataset.theme).toBe('midnight')
    expect(() => initTheme()).not.toThrow()
    expect(document.documentElement.dataset.theme).toBe('heavens')
  })

  it('getFieldPalette returns a string-shaped palette even with no CSS vars', () => {
    const p = getFieldPalette()
    for (const k of ['crest', 'hover', 'lit', 'mid', 'dim', 'bg', 'brand', 'text', 'bandDim']) {
      expect(typeof p[k]).toBe('string')
    }
    expect(p.bandDim).toBe(p.fieldBandDim)
  })
})
