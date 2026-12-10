/**
 * Deterministic bitmap wordmark for the landing hero.
 *
 * A compact 5x7 uppercase pixel font, hand-authored here so the wordmark is
 * composed identically in the browser, in tests and in any future export - no
 * canvas measurement, no font loading. Only the glyphs the hero needs exist;
 * unknown characters fall back to a blank cell.
 *
 * Rows are arrays of 0/1 numbers, one per pixel cell. A composed wordmark is
 * always rectangular: every row has the same width.
 */

export const GLYPH_WIDTH = 5
export const GLYPH_HEIGHT = 7
export const LETTER_SPACING = 1
export const LINE_GAP = 3

/** 5x7 glyphs, top row first, `1` is an inked cell. */
export const PIXEL_FONT = Object.freeze({
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
})

/** The two hero lines, in reading order. */
export const WORDMARK_LINES = Object.freeze(['HUNTING', 'THE HEAVENS'])

/**
 * Size of one line of text in cells.
 * @param {string} text
 * @returns {{width: number, height: number}}
 */
export function measureLine(text = '') {
  const length = [...text].length
  return {
    width: Math.max(0, length * GLYPH_WIDTH + Math.max(0, length - 1) * LETTER_SPACING),
    height: GLYPH_HEIGHT,
  }
}

/**
 * Compose one line into a rectangular 0/1 bitmap.
 * @param {string} text
 * @returns {number[][]} rows of cells
 */
export function composeLine(text = '') {
  const { width } = measureLine(text)
  const rows = Array.from({ length: GLYPH_HEIGHT }, () => Array(width).fill(0))
  ;[...text].forEach((char, index) => {
    const glyph = PIXEL_FONT[char] ?? PIXEL_FONT[' ']
    const offset = index * (GLYPH_WIDTH + LETTER_SPACING)
    glyph.forEach((bits, row) => {
      for (let col = 0; col < GLYPH_WIDTH; col += 1) {
        if (bits[col] === '1') rows[row][offset + col] = 1
      }
    })
  })
  return rows
}

/**
 * Stack lines into one centered bitmap.
 * @param {string[]} lines
 * @param {{lineGap?: number, align?: 'center'|'left'}} [options]
 * @returns {{width: number, height: number, rows: number[][]}}
 */
export function composeWordmark(lines = WORDMARK_LINES, { lineGap = LINE_GAP, align = 'center' } = {}) {
  const composed = lines.map(composeLine)
  const width = composed.reduce((max, rows) => Math.max(max, rows[0]?.length ?? 0), 0)
  const height =
    composed.length * GLYPH_HEIGHT + Math.max(0, composed.length - 1) * lineGap
  const rows = Array.from({ length: height }, () => Array(width).fill(0))

  composed.forEach((lineRows, index) => {
    const offsetY = index * (GLYPH_HEIGHT + lineGap)
    const offsetX = align === 'center' ? Math.floor((width - lineRows[0].length) / 2) : 0
    lineRows.forEach((lineRow, y) => {
      lineRow.forEach((bit, x) => {
        if (bit) rows[offsetY + y][offsetX + x] = 1
      })
    })
  })

  return { width, height, rows }
}
