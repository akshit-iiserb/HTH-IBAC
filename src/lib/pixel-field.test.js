import { describe, expect, it } from 'vitest'
import {
  BAYER_8,
  bayerThreshold,
  FIELD,
  fieldCellTone,
  fractalNoise2D,
  hash2D,
  valueNoise2D,
} from './pixel-field.js'

describe('bayer dither', () => {
  it('is an 8x8 permutation of 0..63', () => {
    expect(BAYER_8).toHaveLength(64)
    expect([...BAYER_8].sort((a, b) => a - b)).toEqual([...Array(64).keys()])
  })

  it('maps cells into the unit interval and tiles every 8 cells', () => {
    for (let y = -2; y < 10; y += 1) {
      for (let x = -2; x < 10; x += 1) {
        const value = bayerThreshold(x, y)
        expect(value).toBeGreaterThan(0)
        expect(value).toBeLessThanOrEqual(1)
        expect(value).toBe(bayerThreshold(x + 8, y + 8))
      }
    }
  })
})

describe('noise', () => {
  it('is deterministic and differentiates coordinates', () => {
    expect(hash2D(3, 4, 5)).toBe(hash2D(3, 4, 5))
    expect(hash2D(3, 4, 5)).not.toBe(hash2D(4, 3, 5))
    expect(hash2D(3, 4, 5)).not.toBe(hash2D(3, 4, 6))
  })

  it('stays in 0..1 and interpolates between lattice points', () => {
    for (let i = 0; i < 50; i += 1) {
      const value = valueNoise2D(i * 0.37, i * 0.21, 2)
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(1)
    }
    expect(valueNoise2D(2, 3, 0)).toBeCloseTo(hash2D(2, 3, 0))
    const a = hash2D(2, 3, 0)
    const b = hash2D(3, 3, 0)
    const mid = valueNoise2D(2.5, 3, 0)
    expect(mid).toBeGreaterThanOrEqual(Math.min(a, b))
    expect(mid).toBeLessThanOrEqual(Math.max(a, b))
  })

  it('layers octaves without leaving 0..1', () => {
    for (let i = 0; i < 20; i += 1) {
      const value = fractalNoise2D(i * 0.4, i * 0.3, { octaves: 3, seed: 7 })
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(1)
    }
  })
})

describe('field cells', () => {
  it('returns tones in range, including empty and inked cells', () => {
    const tones = new Set()
    for (let row = 0; row < 40; row += 1) {
      for (let col = 0; col < 60; col += 1) {
        const tone = fieldCellTone({ col, row, time: 0 })
        expect(tone).toBeGreaterThanOrEqual(0)
        expect(tone).toBeLessThanOrEqual(4)
        tones.add(tone)
      }
    }
    expect(tones.has(0)).toBe(true)
    expect([...tones].some((tone) => tone > 0)).toBe(true)
  })

  it('drifts as time advances', () => {
    let changed = 0
    for (let row = 0; row < 40; row += 1) {
      for (let col = 0; col < 60; col += 1) {
        if (fieldCellTone({ col, row, time: 0 }) !== fieldCellTone({ col, row, time: 20 })) {
          changed += 1
        }
      }
    }
    expect(changed).toBeGreaterThan(0)
  })

  it('exposes a sane field configuration', () => {
    expect(FIELD.cell).toBeGreaterThan(0)
    expect(FIELD.threshold).toBeGreaterThan(0)
    expect(FIELD.threshold + FIELD.dither).toBeLessThan(1)
  })
})
