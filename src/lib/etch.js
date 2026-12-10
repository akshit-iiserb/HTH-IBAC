/**
 * Etch-in reveal timeline for the hero wordmark.
 *
 * The wordmark is revealed by a left-to-right beam: cells behind the beam are
 * settled, cells at the beam flicker like a terminal decoding text, cells
 * ahead are hidden. This module is pure state math - the canvas code decides
 * how to paint each state.
 */

import { hash2D } from './pixel-field.js'

export const ETCH_STATE = Object.freeze({
  HIDDEN: 0,
  FLICKER: 1,
  SETTLED: 2,
})

/** Vertical color band, crest (top) to ember (bottom). */
export const BAND_TONE = Object.freeze({
  CREST: 0,
  SOFT: 1,
  ACCENT: 2,
  EMBER: 3,
})

export const HERO_MOTION = Object.freeze({
  RUN: 'run',
  PAUSE: 'pause',
  STATIC: 'static',
})

export const ETCH_DURATION = 2200

/**
 * What the hero animation loop should do right now.
 * Reduced motion always wins: it renders one static frame, even off-screen.
 * @param {{reducedMotion?: boolean, visible?: boolean, hidden?: boolean}} [state]
 * @returns {'run'|'pause'|'static'}
 */
export function heroMotion({ reducedMotion = false, visible = true, hidden = false } = {}) {
  if (reducedMotion) return HERO_MOTION.STATIC
  if (!visible || hidden) return HERO_MOTION.PAUSE
  return HERO_MOTION.RUN
}

/**
 * Eased etch progress for elapsed milliseconds.
 * @param {number} elapsed
 * @param {number} [duration]
 * @returns {number} 0..1
 */
export function etchProgress(elapsed = 0, duration = ETCH_DURATION) {
  if (!(duration > 0)) return 1
  const t = Math.min(1, Math.max(0, elapsed / duration))
  return t * t * (3 - 2 * t)
}

/**
 * State of one wordmark cell at an etch progress.
 * @param {{progress?: number, col?: number, row?: number, width?: number, seed?: number}} [cell]
 * @returns {number} one of ETCH_STATE
 */
export function etchCellState({ progress = 0, col = 0, row = 0, width = 1, seed = 0 } = {}) {
  if (progress >= 1) return ETCH_STATE.SETTLED
  if (progress <= 0 || width <= 0) return ETCH_STATE.HIDDEN
  // A little per-cell jitter keeps the beam edge ragged, like a decode.
  const threshold = (col + hash2D(col, row, seed) * 3) / width
  if (threshold <= progress - 0.1) return ETCH_STATE.SETTLED
  if (threshold <= progress + 0.02) return ETCH_STATE.FLICKER
  return ETCH_STATE.HIDDEN
}

/**
 * Whether a flickering cell is lit on this frame (cells blink on and off).
 * @param {{col?: number, row?: number, time?: number, seed?: number}} [cell]
 * @returns {boolean}
 */
export function flickerVisible({ col = 0, row = 0, time = 0, seed = 0 } = {}) {
  const bucket = Math.floor(time / 80)
  return hash2D(col, row, bucket + seed) > 0.42
}

/**
 * Vertical band tone for a wordmark row.
 * @param {number} row
 * @param {number} height
 * @returns {number} one of BAND_TONE
 */
export function bandTone(row, height) {
  if (height <= 1) return BAND_TONE.CREST
  const t = row / (height - 1)
  if (t < 0.18) return BAND_TONE.CREST
  if (t < 0.44) return BAND_TONE.SOFT
  if (t < 0.7) return BAND_TONE.ACCENT
  return BAND_TONE.EMBER
}

/**
 * One-step brightening for a settled cell caught by the recurring shimmer.
 * @param {{col?: number, row?: number, time?: number, settledAt?: number, seed?: number}} [cell]
 *   `time` and `settledAt` are in milliseconds.
 * @returns {0|1}
 */
export function shimmerBoost({ col = 0, row = 0, time = 0, settledAt = 0, seed = 0 } = {}) {
  if (time <= settledAt) return 0
  const wave = Math.sin((time - settledAt) * 0.0014 - (col * 0.35 + row * 0.2) + seed)
  return wave > 0.965 ? 1 : 0
}
