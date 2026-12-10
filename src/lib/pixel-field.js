/**
 * Dithered pixel field for the landing hero.
 *
 * A smooth 2D value-noise field is thresholded against an 8x8 Bayer matrix,
 * so the field resolves into sparse specks in a few tones instead of a
 * gradient - the "1-bit astronomy print" texture from DESIGN.md. Everything
 * here is pure math: no DOM, no canvas, no time source.
 */

/** Classic 8x8 Bayer index matrix, values 0-63. */
export const BAYER_8 = Object.freeze([
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
])

/** Field tuning: one cell is one square of the pixel grid. */
export const FIELD = Object.freeze({
  cell: 14,
  scale: 0.18,
  drift: 0.05,
  threshold: 0.62,
  dither: 0.2,
})

/** Shortest 0..1 range for a cell. */
function wrap8(value) {
  return ((value % 8) + 8) % 8
}

/**
 * Dither threshold for a cell, in (0, 1]. Tiles every 8 cells.
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
export function bayerThreshold(x, y) {
  return (BAYER_8[wrap8(y) * 8 + wrap8(x)] + 0.5) / 64
}

/**
 * Deterministic hash of a lattice point in [0, 1).
 * @param {number} x
 * @param {number} y
 * @param {number} [seed]
 * @returns {number}
 */
export function hash2D(x, y, seed = 0) {
  let h =
    Math.imul(x | 0, 0x27d4eb2d) ^
    Math.imul(y | 0, 0x165667b1) ^
    Math.imul(seed | 0, 0x9e3779b9)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/**
 * Smoothstep easing, clamped to 0..1.
 * @param {number} t
 * @returns {number}
 */
export function smoothstep(t) {
  const value = Math.min(1, Math.max(0, t))
  return value * value * (3 - 2 * value)
}

/**
 * Smooth 2D value noise in [0, 1].
 * @param {number} x
 * @param {number} y
 * @param {number} [seed]
 * @returns {number}
 */
export function valueNoise2D(x, y, seed = 0) {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const tx = smoothstep(x - x0)
  const ty = smoothstep(y - y0)
  const a = hash2D(x0, y0, seed)
  const b = hash2D(x0 + 1, y0, seed)
  const c = hash2D(x0, y0 + 1, seed)
  const d = hash2D(x0 + 1, y0 + 1, seed)
  const top = a + (b - a) * tx
  const bottom = c + (d - c) * tx
  return top + (bottom - top) * ty
}

/**
 * Layered value noise in [0, 1]; two octaves is enough for a soft cloud field.
 * @param {number} x
 * @param {number} y
 * @param {{octaves?: number, seed?: number, persistence?: number}} [options]
 * @returns {number}
 */
export function fractalNoise2D(x, y, { octaves = 2, seed = 0, persistence = 0.5 } = {}) {
  let value = 0
  let total = 0
  let amplitude = 1
  let frequency = 1
  for (let octave = 0; octave < octaves; octave += 1) {
    value += valueNoise2D(x * frequency, y * frequency, seed + octave * 101) * amplitude
    total += amplitude
    amplitude *= persistence
    frequency *= 2
  }
  return total > 0 ? value / total : 0
}

/**
 * Quantize a noise value against its dither threshold.
 * Tone 0 is empty; 1-4 are increasingly lit palette steps.
 * @param {number} value
 * @param {number} threshold
 * @returns {number} 0..4
 */
export function fieldTone(value, threshold) {
  if (value <= threshold) return 0
  const excess = value - threshold
  if (excess < 0.025) return 1
  if (excess < 0.07) return 2
  if (excess < 0.13) return 3
  return 4
}

/**
 * Tone for one cell of the field at a point in time.
 * @param {{col?: number, row?: number, time?: number, seed?: number}} [cell]
 *   `time` is in seconds.
 * @returns {number} 0 (empty) to 4 (brightest)
 */
export function fieldCellTone({ col = 0, row = 0, time = 0, seed = 0 } = {}) {
  const drift = time * FIELD.drift
  const x = col * FIELD.scale + drift
  const y = row * FIELD.scale + drift * 0.6
  const value = fractalNoise2D(x, y, { octaves: 2, seed })
  const threshold = FIELD.threshold + bayerThreshold(col, row) * FIELD.dither
  return fieldTone(value, threshold)
}
