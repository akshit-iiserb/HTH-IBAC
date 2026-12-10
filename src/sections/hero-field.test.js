import { describe, expect, it } from 'vitest'
import {
  AMBIENT_COEFF,
  AUTO_RIPPLE_INTERVAL_MAX_MS,
  AUTO_RIPPLE_INTERVAL_MIN_MS,
  MAX_RIPPLES,
  TWINKLE_AMPLITUDE,
  TWINKLE_FREQ_MAX_HZ,
  TWINKLE_FREQ_MIN_HZ,
  cellTwinkle,
  isTwinkleStarCell,
  starPulse,
  twinkleFrequency,
} from './hero-field.js'

const GRID = { c0: -40, c1: 200, r0: -40, r1: 160 }

function starCells() {
  const cells = []
  for (let row = GRID.r0; row < GRID.r1; row++) {
    for (let col = GRID.c0; col < GRID.c1; col++) {
      if (isTwinkleStarCell(col, row)) cells.push([col, row])
    }
  }
  return cells
}

describe('hero-field ambient twinkle (RF02 twinkle pass)', () => {
  it('pins the denser-field tunables', () => {
    expect(AMBIENT_COEFF).toBeGreaterThanOrEqual(0.6)
    expect(AMBIENT_COEFF).toBeLessThanOrEqual(0.65)
    expect(TWINKLE_AMPLITUDE).toBeGreaterThanOrEqual(0.35)
    expect(TWINKLE_AMPLITUDE).toBeLessThanOrEqual(0.45)
    expect(AUTO_RIPPLE_INTERVAL_MIN_MS).toBe(600)
    expect(AUTO_RIPPLE_INTERVAL_MAX_MS).toBe(1400)
    expect(MAX_RIPPLES).toBe(5)
  })

  it('cellTwinkle is deterministic per cell+time and stays in 0..1', () => {
    for (const [col, row] of [[0, 0], [12, 7], [-33, 41], [180, -9]]) {
      for (const ts of [0, 0.37, 1.9, 12.25]) {
        const v = cellTwinkle(col, row, ts)
        expect(cellTwinkle(col, row, ts)).toBe(v)
        expect(v).toBeGreaterThanOrEqual(0)
        expect(v).toBeLessThanOrEqual(1)
      }
    }
  })

  it('twinkle frequency varies per cell within 0.6-2.0 Hz', () => {
    const seen = new Set()
    for (let row = 0; row < 40; row++) {
      for (let col = 0; col < 40; col++) {
        const f = twinkleFrequency(col, row)
        expect(f).toBeGreaterThanOrEqual(TWINKLE_FREQ_MIN_HZ)
        expect(f).toBeLessThanOrEqual(TWINKLE_FREQ_MAX_HZ)
        seen.add(f.toFixed(6))
      }
    }
    expect(seen.size).toBeGreaterThan(100)
  })

  it('twinkle actually changes over time for a given cell', () => {
    const samples = [0, 0.25, 0.5, 0.8, 1.1].map((ts) => cellTwinkle(23, 11, ts))
    expect(Math.max(...samples) - Math.min(...samples)).toBeGreaterThan(0.3)
  })

  it('star cell set is deterministic and sparse (roughly top 1-3%)', () => {
    const total = (GRID.c1 - GRID.c0) * (GRID.r1 - GRID.r0)
    const cells = starCells()
    const frac = cells.length / total
    expect(frac).toBeGreaterThan(0.005)
    expect(frac).toBeLessThan(0.04)
    // Deterministic: re-scanning yields the identical set.
    expect(starCells()).toEqual(cells)
  })

  it('starPulse is zero off-star, deterministic, in range, and blinks over time', () => {
    const cells = starCells()
    expect(cells.length).toBeGreaterThan(0)

    // A non-star cell never pulses.
    let checkedNonStar = false
    for (let row = GRID.r0; row < GRID.r0 + 20 && !checkedNonStar; row++) {
      for (let col = GRID.c0; col < GRID.c0 + 20; col++) {
        if (!isTwinkleStarCell(col, row)) {
          expect(starPulse(col, row, 3.3)).toBe(0)
          checkedNonStar = true
          break
        }
      }
    }
    expect(checkedNonStar).toBe(true)

    // At least one star cell sweeps a wide brightness range over a few seconds.
    let widest = 0
    for (const [col, row] of cells.slice(0, 60)) {
      const samples = [0, 0.4, 0.9, 1.5, 2.2, 3.1].map((ts) => starPulse(col, row, ts))
      for (const v of samples) {
        expect(v).toBeGreaterThanOrEqual(0)
        expect(v).toBeLessThanOrEqual(1)
        expect(starPulse(col, row, 1.23)).toBe(starPulse(col, row, 1.23))
      }
      widest = Math.max(widest, Math.max(...samples) - Math.min(...samples))
    }
    expect(widest).toBeGreaterThan(0.5)
  })

  it('reduced-motion static phase (ts=0) shows some lit and some dim stars', () => {
    const pulses = starCells().map(([col, row]) => starPulse(col, row, 0))
    expect(pulses.some((v) => v > 0.7)).toBe(true)
    expect(pulses.some((v) => v < 0.2)).toBe(true)
  })
})
