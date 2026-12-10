import { describe, expect, it } from 'vitest'
import {
  composeLine,
  composeWordmark,
  GLYPH_HEIGHT,
  GLYPH_WIDTH,
  measureLine,
  PIXEL_FONT,
} from './pixel-wordmark.js'

describe('pixel font', () => {
  it('defines every glyph as a 5x7 bitmap of 0/1', () => {
    for (const [char, rows] of Object.entries(PIXEL_FONT)) {
      expect(rows, char).toHaveLength(GLYPH_HEIGHT)
      for (const row of rows) {
        expect(row, char).toHaveLength(GLYPH_WIDTH)
        expect(row).toMatch(/^[01]+$/)
      }
    }
  })
})

describe('wordmark composition', () => {
  it('measures the two hero lines', () => {
    expect(measureLine('HUNTING')).toEqual({ width: 41, height: 7 })
    expect(measureLine('THE HEAVENS')).toEqual({ width: 65, height: 7 })
    expect(measureLine('')).toEqual({ width: 0, height: 7 })
  })

  it('composes rectangular rows containing only 0/1', () => {
    const mark = composeWordmark(['HUNTING', 'THE HEAVENS'])
    expect(mark.width).toBe(65)
    expect(mark.height).toBe(17)
    expect(mark.rows).toHaveLength(17)
    for (const row of mark.rows) {
      expect(row).toHaveLength(65)
      for (const cell of row) expect([0, 1]).toContain(cell)
    }
  })

  it('centers the shorter first line and keeps both lines inked', () => {
    const mark = composeWordmark(['HUNTING', 'THE HEAVENS'])
    const firstLine = mark.rows.slice(0, 7)
    const secondLine = mark.rows.slice(10)
    const firstCol = Math.min(...firstLine.flatMap((row) => row.flatMap((bit, col) => (bit ? [col] : []))))
    const lastCol = Math.max(...firstLine.flatMap((row) => row.flatMap((bit, col) => (bit ? [col] : []))))

    expect(firstCol).toBe(Math.floor((65 - 41) / 2))
    expect(lastCol).toBe(firstCol + 40)
    expect(firstLine.flat().filter(Boolean).length).toBeGreaterThan(0)
    expect(secondLine.flat().filter(Boolean).length).toBeGreaterThan(
      firstLine.flat().filter(Boolean).length,
    )
  })

  it('leaves the space between THE and HEAVENS empty', () => {
    const line = composeLine('THE HEAVENS')
    // The space is character 3: columns 18-22.
    for (const row of line) {
      expect(row.slice(18, 23).every((cell) => cell === 0)).toBe(true)
    }
  })

  it('stacks extra lines with the configured gap', () => {
    const mark = composeWordmark(['HUNTING', 'THE HEAVENS'], { lineGap: 1, align: 'left' })
    expect(mark.height).toBe(15)
    expect(mark.rows[7].every((cell) => cell === 0)).toBe(true)
  })
})
