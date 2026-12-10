// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  THEME_LABELS,
  THEME_ORDER,
  applyTheme,
  getFieldPalette,
  initTheme,
  isValidTheme,
  nextTheme,
} from './theme.js'

beforeEach(() => {
  window.localStorage.clear()
  document.documentElement.dataset.theme = 'heavens'
  document.documentElement.removeAttribute('style')
})

describe('theme helpers', () => {
  it('exposes the heavens / midnight / nebula order and labels', () => {
    expect(THEME_ORDER).toEqual(['heavens', 'midnight', 'nebula'])
    expect(THEME_LABELS.heavens).toBe('Event Horizon')
    expect(THEME_LABELS.midnight).toBe('Midnight (mono)')
    expect(THEME_LABELS.nebula).toBe('Nebula')
  })

  it('validates theme names', () => {
    expect(isValidTheme('heavens')).toBe(true)
    expect(isValidTheme('midnight')).toBe(true)
    expect(isValidTheme('nebula')).toBe(true)
    expect(isValidTheme('solar')).toBe(false)
    expect(isValidTheme('')).toBe(false)
    expect(isValidTheme(undefined)).toBe(false)
  })

  it('cycles with wrap-around', () => {
    expect(nextTheme('heavens')).toBe('midnight')
    expect(nextTheme('midnight')).toBe('nebula')
    expect(nextTheme('nebula')).toBe('heavens')
    expect(nextTheme('unknown')).toBe('heavens')
  })
})

describe('applyTheme / initTheme', () => {
  it('sets the dataset theme and persists to localStorage', () => {
    expect(applyTheme('nebula')).toBe('nebula')
    expect(document.documentElement.dataset.theme).toBe('nebula')
    expect(window.localStorage.getItem('hth-theme')).toBe('nebula')
  })

  it('falls back to heavens for an invalid theme', () => {
    applyTheme('midnight')
    expect(applyTheme('nope')).toBe('heavens')
    expect(document.documentElement.dataset.theme).toBe('heavens')
    expect(window.localStorage.getItem('hth-theme')).toBe('heavens')
  })

  it('initTheme reads the saved theme', () => {
    window.localStorage.setItem('hth-theme', 'midnight')
    expect(initTheme()).toBe('midnight')
    expect(document.documentElement.dataset.theme).toBe('midnight')
  })

  it('initTheme defaults to heavens with no saved theme', () => {
    expect(initTheme()).toBe('heavens')
    window.localStorage.setItem('hth-theme', 'bogus')
    expect(initTheme()).toBe('heavens')
  })
})

describe('getFieldPalette', () => {
  it('reads the field tokens from computed style', () => {
    const root = document.documentElement
    root.style.setProperty('--field-crest', 'rgb(255 246 216)')
    root.style.setProperty('--field-hover', 'rgb(255 217 163)')
    root.style.setProperty('--field-lit', 'rgb(246 164 92)')
    root.style.setProperty('--field-mid', 'rgb(224 127 78)')
    root.style.setProperty('--field-dim', 'rgb(70 32 58)')
    root.style.setProperty('--field-bg', 'rgb(25 1 45)')
    root.style.setProperty('--brand', 'rgb(240 146 76)')
    root.style.setProperty('--text', 'rgb(242 234 255)')

    const palette = getFieldPalette()
    expect(palette.crest).toContain('255')
    expect(palette.hover).toContain('217')
    expect(palette.lit).toContain('246')
    expect(palette.mid).toContain('224')
    expect(palette.dim).toContain('70')
    expect(palette.bg).toContain('25')
    expect(palette.brand).toContain('240')
    expect(palette.text).toContain('242')
    expect(palette.fieldCrest).toBe(palette.crest)
    expect(palette.fieldBg).toBe(palette.bg)
  })
})
