/**
 * Theme module for the heavens / midnight / nebula themes.
 *
 * Colors live only in the [data-theme] blocks in src/styles.css. This
 * module owns the order, labels and persistence, and exposes the field
 * palette by reading CSS variables so canvas code (RF02) never hardcodes
 * hex values.
 */

export const THEME_ORDER = ['heavens', 'midnight', 'nebula']

export const THEME_LABELS = {
  heavens: 'Event Horizon',
  midnight: 'Midnight (mono)',
  nebula: 'Nebula',
}

export const THEME_STORAGE_KEY = 'hth-theme'
export const DEFAULT_THEME = 'heavens'

export function isValidTheme(name) {
  return THEME_ORDER.includes(name)
}

export function nextTheme(current) {
  const index = THEME_ORDER.indexOf(current)
  return THEME_ORDER[(index + 1) % THEME_ORDER.length]
}

function readSavedTheme() {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY)
  } catch {
    return null
  }
}

export function applyTheme(name) {
  const theme = isValidTheme(name) ? name : DEFAULT_THEME
  document.documentElement.dataset.theme = theme
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Storage can be unavailable (private mode); the theme still applies.
  }
  return theme
}

export function initTheme() {
  const saved = readSavedTheme()
  const theme = isValidTheme(saved) ? saved : DEFAULT_THEME
  document.documentElement.dataset.theme = theme
  return theme
}

export function getFieldPalette() {
  const styles = window.getComputedStyle(document.documentElement)
  const read = (name) => styles.getPropertyValue(name).trim()
  const crest = read('--field-crest')
  const hover = read('--field-hover')
  const lit = read('--field-lit')
  const mid = read('--field-mid')
  const fieldDim = read('--field-dim')
  // Band-dim is the title's lowest band stop (frontend palette `dim`):
  // lighter than the ambient field dim so letterforms stay legible.
  const bandDim = read('--field-band-dim') || fieldDim
  const bg = read('--field-bg')
  const brand = read('--brand')
  const text = read('--text')
  return {
    crest,
    hover,
    lit,
    mid,
    dim: bandDim,
    bg,
    brand,
    text,
    bandDim,
    fieldCrest: crest,
    fieldHover: hover,
    fieldLit: lit,
    fieldMid: mid,
    fieldDim,
    fieldBandDim: bandDim,
    fieldBg: bg,
  }
}
