// Adversarial (verify/v3): normalizeAnswer vs DATA_MODEL 6.1 / SPEC 6.5.
// Each case encodes the SPEC-correct expectation; failures are findings.
import { describe, expect, it } from 'vitest'
import { normalizeAnswer } from './game-logic.js'

describe('v3 hostile normalization: combining marks (DATA_MODEL 6.1 step 1: "remove combining marks")', () => {
  it('removes U+20D0 combining mark between letters (not just U+0300-U+036F)', () => {
    expect(normalizeAnswer('a\u20D0b')).toBe('ab')
  })

  it('removes U+FE20 combining ligature stroke between letters', () => {
    expect(normalizeAnswer('a\uFE20b')).toBe('ab')
  })

  it('removes a combining acute outside Latin-1 range after a Latin letter', () => {
    // U+1DCE combining ogonek-like? use U+20DB combining grave? (U+20E5)
    expect(normalizeAnswer('o\u20E5rion')).toBe('orion')
  })

  it('precomposed and decomposed forms agree (café)', () => {
    expect(normalizeAnswer('café')).toBe('cafe')
    expect(normalizeAnswer('cafe\u0301')).toBe('cafe')
  })
})

describe('v3 hostile normalization: accented Latin letters that do not NFKD-decompose (SPEC 6.5 "accents")', () => {
  it('folds ø to o instead of splitting the word', () => {
    expect(normalizeAnswer('søren')).toBe('soren')
  })

  it('folds ł to l (łódź -> lodz)', () => {
    expect(normalizeAnswer('łódź')).toBe('lodz')
  })

  it('does not turn a word into fragments for non-decomposing letters (æ)', () => {
    // æ has no NFKD decomposition; SPEC accent normalization still expects a
    // single token, not ' ther' style fragmentation.
    expect(normalizeAnswer('æther')).not.toBe('ther')
    expect(normalizeAnswer('æther')).toMatch(/^[a-z]+$/)
    expect(normalizeAnswer('æther')).toContain('ther')
  })
})

describe('v3 hostile normalization: scripts, emoji, width (must pass)', () => {
  it('full-width Latin/digits fold via NFKD', () => {
    expect(normalizeAnswer('ｐａｒａｌｌａｘ')).toBe('parallax')
    expect(normalizeAnswer('８ minutes')).toBe('8 minutes')
  })

  it('RTL marks and Arabic-script words around a Latin answer collapse away', () => {
    expect(normalizeAnswer('orion\u200F')).toBe('orion')
    expect(normalizeAnswer('\u202Borion\u202C')).toBe('orion')
    expect(normalizeAnswer('مرحبا orion')).toBe('orion')
  })

  it('emoji in/around an answer are separators only', () => {
    expect(normalizeAnswer('orion 🔭✨')).toBe('orion')
    expect(normalizeAnswer('🔭')).toBe('')
  })

  it('Arabic-Indic digit is not silently converted to ASCII digit (no fuzzy/numeric conversion, DATA_MODEL 6.1)', () => {
    expect(normalizeAnswer('paralla٨')).not.toBe('paralla8')
  })

  it('Turkish dotted capital I folds locale-insensitively', () => {
    expect(normalizeAnswer('İSTANBUL')).toBe('istanbul')
    expect(normalizeAnswer('I')).toBe('i')
  })

  it('compatibility forms: ligature, superscript, Kelvin, Angstrom', () => {
    expect(normalizeAnswer('ﬁnd')).toBe('find')
    expect(normalizeAnswer('x²')).toBe('x2')
    expect(normalizeAnswer('\u212A')).toBe('k')
    expect(normalizeAnswer('\u212Bngström')).toBe('angstrom')
  })

  it('fraction slash becomes a separator (current DATA_MODEL steps)', () => {
    expect(normalizeAnswer('½')).toBe('1 2')
  })

  it('10k-char inputs normalize without truncation or blowup', () => {
    expect(normalizeAnswer('x'.repeat(10_000))).toBe('x'.repeat(10_000))
    expect(normalizeAnswer(`parallax${'!'.repeat(10_000)}`)).toBe('parallax')
    expect(normalizeAnswer('a '.repeat(5_000))).toBe('a '.repeat(4_999) + 'a')
  })

  it('whitespace-only / newline / tab / NBSP handling', () => {
    expect(normalizeAnswer('   ')).toBe('')
    expect(normalizeAnswer('\t\r\n\r\n')).toBe('')
    expect(normalizeAnswer('\t orion \n belt \u00A0')).toBe('orion belt')
    expect(normalizeAnswer('\u00A0orion\u202F')).toBe('orion')
  })

  it('nullish and numeric inputs', () => {
    expect(normalizeAnswer(null)).toBe('')
    expect(normalizeAnswer(undefined)).toBe('')
    expect(normalizeAnswer(42)).toBe('42')
    expect(normalizeAnswer(0)).toBe('0')
  })

  it('punctuation-only normalizes to empty (the fact behind the degenerate-alias finding)', () => {
    expect(normalizeAnswer('!!!')).toBe('')
    expect(normalizeAnswer('---')).toBe('')
    expect(normalizeAnswer('\u0301')).toBe('')
  })
})
