/**
 * Landing hero canvases and their lifecycle.
 *
 * Two canvases share one rAF loop:
 *   - the field: full-bleed dithered pixel background,
 *   - the wordmark: the etched-in HUNTING / THE HEAVENS bitmap.
 *
 * The loop runs only while the hero is on screen, the tab is visible and
 * motion is allowed. Reduced motion paints one static frame. Colors are read
 * from the :root tokens, so no component owns a color.
 */

import {
  bandTone,
  etchCellState,
  etchProgress,
  ETCH_DURATION,
  ETCH_STATE,
  flickerVisible,
  heroMotion,
  HERO_MOTION,
  shimmerBoost,
} from '../lib/etch.js'
import { FIELD, fieldCellTone } from '../lib/pixel-field.js'
import { composeWordmark, WORDMARK_LINES } from '../lib/pixel-wordmark.js'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'
const FINE_POINTER_QUERY = '(pointer: fine)'
const ETCH_DELAY = 250
const TRAIL_LENGTH = 7
const TRAIL_LIFE = 420

/** Token names behind field tone 1-4, dimmest first. */
const FIELD_TONES = ['--line', '--text-muted', '--accent', '--accent-soft']
/** Per-tone opacity keeps the bright accent specks from shouting. */
const FIELD_ALPHA = [0.9, 0.7, 0.55, 0.45]
/** Token names behind the wordmark band, crest first. */
const BAND_TONES = ['--text', '--accent-soft', '--accent', '--ember']

function readTokens(root, names) {
  if (typeof window === 'undefined' || !root) return []
  const style = window.getComputedStyle(root)
  return names.map((name) => style.getPropertyValue(name).trim())
}

function matches(query) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(query).matches
}

function devicePixelRatio() {
  const ratio = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  return Math.min(2, Math.max(1, ratio))
}

/** happy-dom and other test DOMs have no 2d context; treat that as "no paint". */
function context2d(canvas) {
  try {
    return canvas?.getContext?.('2d') ?? null
  } catch {
    return null
  }
}

/**
 * Mount the hero art and return a small lifecycle handle.
 * @param {object} options
 * @param {HTMLCanvasElement} options.field full-bleed background canvas
 * @param {HTMLCanvasElement} options.wordmark wordmark canvas
 * @param {HTMLElement} [options.surface] element that receives pointer moves
 * @param {string[]} [options.lines]
 * @param {HTMLElement} [options.root] element holding the CSS tokens
 * @returns {{destroy: () => void, refresh: () => void}}
 */
export function mountHero({
  field,
  wordmark,
  surface = field?.parentElement ?? null,
  lines = WORDMARK_LINES,
  root = typeof document !== 'undefined' ? document.documentElement : null,
} = {}) {
  const bitmap = composeWordmark(lines)
  const fieldColors = readTokens(root, FIELD_TONES)
  const bandColors = readTokens(root, BAND_TONES)
  const fieldCtx = context2d(field)
  const wordmarkCtx = context2d(wordmark)

  const state = {
    time: 0,
    lastFrame: null,
    raf: null,
    running: false,
    visible: true,
    hidden: typeof document !== 'undefined' && document.hidden === true,
    reducedMotion: matches(REDUCED_MOTION_QUERY),
    finePointer: matches(FINE_POINTER_QUERY),
    pointerTrail: [],
  }
  let fieldSize = { width: 0, height: 0 }
  let wordmarkCell = 0
  const cleanups = []

  function listen(target, type, handler, options) {
    if (!target?.addEventListener) return
    target.addEventListener(type, handler, options)
    cleanups.push(() => target.removeEventListener(type, handler, options))
  }

  function sizeField() {
    if (!field || !fieldCtx) return false
    const rect = field.getBoundingClientRect()
    const width = Math.round(rect.width)
    const height = Math.round(rect.height)
    if (!width || !height) return false
    const dpr = devicePixelRatio()
    const pixelWidth = Math.round(width * dpr)
    const pixelHeight = Math.round(height * dpr)
    if (field.width !== pixelWidth || field.height !== pixelHeight) {
      field.width = pixelWidth
      field.height = pixelHeight
    }
    fieldCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
    fieldSize = { width, height }
    return true
  }

  function sizeWordmark() {
    if (!wordmark || !wordmarkCtx) return false
    const measure = wordmark.parentElement ?? wordmark
    const available = Math.floor(measure.getBoundingClientRect().width)
    if (!available) return false
    const dpr = devicePixelRatio()
    // Whole device pixels per cell keep every block crisp at any width.
    const cell = Math.max(2, Math.floor((available * dpr) / bitmap.width))
    const width = cell * bitmap.width
    const height = cell * bitmap.height
    if (wordmark.width !== width || wordmark.height !== height) {
      wordmark.width = width
      wordmark.height = height
    }
    wordmark.style.width = `${width / dpr}px`
    wordmark.style.height = `${height / dpr}px`
    wordmarkCell = cell
    return true
  }

  function paintField(elapsed) {
    if (!fieldCtx || !fieldSize.width || !fieldSize.height) return
    fieldCtx.clearRect(0, 0, fieldSize.width, fieldSize.height)
    const { cell } = FIELD
    const cols = Math.ceil(fieldSize.width / cell)
    const rows = Math.ceil(fieldSize.height / cell)
    const seconds = elapsed / 1000

    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const tone = fieldCellTone({ col, row, time: seconds })
        if (!tone) continue
        const color = fieldColors[tone - 1]
        if (!color) continue
        fieldCtx.globalAlpha = FIELD_ALPHA[tone - 1]
        fieldCtx.fillStyle = color
        fieldCtx.fillRect(col * cell, row * cell, cell, cell)
      }
    }
    fieldCtx.globalAlpha = 1

    paintPointer()
  }

  function paintPointer() {
    if (!state.finePointer || state.reducedMotion) return
    const glow = fieldColors[FIELD_TONES.length - 1]
    if (!glow || !state.pointerTrail.length) return
    const { cell } = FIELD
    const alive = []
    for (const point of state.pointerTrail) {
      const age = (state.time - point.at) / TRAIL_LIFE
      if (age >= 1) continue
      alive.push(point)
      fieldCtx.globalAlpha = (1 - age) * 0.5
      fieldCtx.fillStyle = glow
      fieldCtx.fillRect(point.col * cell, point.row * cell, cell, cell)
    }
    state.pointerTrail = alive
    fieldCtx.globalAlpha = 1
  }

  function paintWordmark(elapsed) {
    if (!wordmarkCtx || !wordmarkCell) return
    const cell = wordmarkCell
    wordmarkCtx.clearRect(0, 0, wordmark.width, wordmark.height)
    const progress = state.reducedMotion
      ? 1
      : etchProgress(Math.max(0, elapsed - ETCH_DELAY))
    const settledAt = ETCH_DELAY + ETCH_DURATION

    for (let row = 0; row < bitmap.height; row += 1) {
      for (let col = 0; col < bitmap.width; col += 1) {
        if (!bitmap.rows[row][col]) continue
        const cellState = state.reducedMotion
          ? ETCH_STATE.SETTLED
          : etchCellState({ progress, col, row, width: bitmap.width, seed: 11 })
        if (cellState === ETCH_STATE.HIDDEN) continue

        let tone = bandTone(row, bitmap.height)
        let alpha = 1
        if (cellState === ETCH_STATE.FLICKER) {
          if (!flickerVisible({ col, row, time: elapsed, seed: 7 })) continue
          tone = 0
          alpha = 0.7
        } else if (
          progress >= 1 &&
          shimmerBoost({ col, row, time: elapsed, settledAt, seed: 3 })
        ) {
          tone = Math.max(0, tone - 1)
        }

        const color = bandColors[tone]
        if (!color) continue
        wordmarkCtx.globalAlpha = alpha
        wordmarkCtx.fillStyle = color
        wordmarkCtx.fillRect(col * cell, row * cell, cell, cell)
      }
    }
    wordmarkCtx.globalAlpha = 1
  }

  function paint(elapsed) {
    paintField(elapsed)
    paintWordmark(elapsed)
  }

  function frame(now) {
    if (!state.running) return
    if (field && !field.isConnected) {
      destroy()
      return
    }
    if (state.lastFrame === null) state.lastFrame = now
    const delta = Math.min(120, Math.max(0, now - state.lastFrame))
    state.lastFrame = now
    state.time += delta
    paint(state.time)
    state.raf = requestAnimationFrame(frame)
  }

  function start() {
    if (state.running) return
    if (typeof requestAnimationFrame !== 'function') {
      paint(state.time)
      return
    }
    state.running = true
    state.lastFrame = null
    state.raf = requestAnimationFrame(frame)
  }

  function stop() {
    state.running = false
    state.lastFrame = null
    if (state.raf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(state.raf)
    }
    state.raf = null
  }

  function sync() {
    const mode = heroMotion({
      reducedMotion: state.reducedMotion,
      visible: state.visible,
      hidden: state.hidden,
    })
    if (mode === HERO_MOTION.RUN) {
      start()
    } else {
      stop()
      if (mode === HERO_MOTION.STATIC) paint(state.time)
    }
  }

  function resize() {
    const fieldReady = sizeField()
    const wordmarkReady = sizeWordmark()
    if (!fieldReady && !wordmarkReady) return
    if (!state.running) paint(state.time)
  }

  // Pointer glow, fine pointers only. The trail decays by time, not by moves.
  listen(surface, 'pointermove', (event) => {
    if (!state.finePointer || state.reducedMotion || event.pointerType === 'touch') return
    if (!field) return
    const rect = field.getBoundingClientRect()
    if (
      !rect.width ||
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    ) {
      state.pointerTrail = []
      return
    }
    const col = Math.floor((event.clientX - rect.left) / FIELD.cell)
    const row = Math.floor((event.clientY - rect.top) / FIELD.cell)
    const last = state.pointerTrail[0]
    if (last && last.col === col && last.row === row) return
    state.pointerTrail.unshift({ col, row, at: state.time })
    state.pointerTrail.length = Math.min(state.pointerTrail.length, TRAIL_LENGTH)
  })
  listen(surface, 'pointerleave', () => {
    state.pointerTrail = []
  })

  listen(document, 'visibilitychange', () => {
    state.hidden = document.hidden
    sync()
  })

  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    for (const [query, apply] of [
      [
        REDUCED_MOTION_QUERY,
        (event) => {
          state.reducedMotion = event.matches
          sync()
        },
      ],
      [
        FINE_POINTER_QUERY,
        (event) => {
          state.finePointer = event.matches
        },
      ],
    ]) {
      const media = window.matchMedia(query)
      media.addEventListener?.('change', apply)
      cleanups.push(() => media.removeEventListener?.('change', apply))
    }
  }

  if (field && typeof IntersectionObserver === 'function') {
    const observer = new IntersectionObserver((entries) => {
      state.visible = entries.some((entry) => entry.isIntersecting)
      sync()
    })
    observer.observe(field)
    cleanups.push(() => observer.disconnect())
  }

  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => resize())
    if (field) observer.observe(field)
    if (wordmark?.parentElement) observer.observe(wordmark.parentElement)
    cleanups.push(() => observer.disconnect())
  } else {
    listen(window, 'resize', resize)
  }

  function destroy() {
    stop()
    while (cleanups.length) cleanups.pop()()
  }

  resize()
  sync()

  return { destroy, refresh: resize }
}
