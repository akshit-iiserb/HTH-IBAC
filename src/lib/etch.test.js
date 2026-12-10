import { describe, expect, it } from 'vitest'
import {
  BAND_TONE,
  bandTone,
  ETCH_STATE,
  etchCellState,
  etchProgress,
  heroMotion,
  HERO_MOTION,
  shimmerBoost,
} from './etch.js'

const WIDTH = 41
const HEIGHT = 9

describe('etch timeline', () => {
  it('clamps progress to 0..1', () => {
    expect(etchProgress(-100)).toBe(0)
    expect(etchProgress(0)).toBe(0)
    expect(etchProgress(1e9)).toBe(1)
  })

  it('settles nothing at progress 0', () => {
    for (let row = 0; row < HEIGHT; row += 1) {
      for (let col = 0; col < WIDTH; col += 1) {
        expect(etchCellState({ progress: 0, col, row, width: WIDTH })).toBe(ETCH_STATE.HIDDEN)
      }
    }
  })

  it('settles everything at progress 1', () => {
    for (let row = 0; row < HEIGHT; row += 1) {
      for (let col = 0; col < WIDTH; col += 1) {
        expect(etchCellState({ progress: 1, col, row, width: WIDTH })).toBe(ETCH_STATE.SETTLED)
      }
    }
  })

  it('never moves a cell backwards as progress advances', () => {
    const rank = {
      [ETCH_STATE.HIDDEN]: 0,
      [ETCH_STATE.FLICKER]: 1,
      [ETCH_STATE.SETTLED]: 2,
    }
    for (let row = 0; row < HEIGHT; row += 1) {
      for (let col = 0; col < WIDTH; col += 1) {
        let last = 0
        for (let progress = 0; progress <= 1; progress += 0.05) {
          const state = etchCellState({ progress, col, row, width: WIDTH })
          expect(rank[state]).toBeGreaterThanOrEqual(last)
          last = rank[state]
        }
      }
    }
  })
})

describe('motion decisions', () => {
  it('renders a single static frame under reduced motion', () => {
    expect(heroMotion({ reducedMotion: true })).toBe(HERO_MOTION.STATIC)
    expect(heroMotion({ reducedMotion: true, visible: false, hidden: true })).toBe(
      HERO_MOTION.STATIC,
    )
  })

  it('pauses off-screen or in a hidden tab', () => {
    expect(heroMotion({ visible: false })).toBe(HERO_MOTION.PAUSE)
    expect(heroMotion({ hidden: true })).toBe(HERO_MOTION.PAUSE)
  })

  it('runs only when visible, unhidden and motion is allowed', () => {
    expect(heroMotion()).toBe(HERO_MOTION.RUN)
    expect(heroMotion({ visible: true, hidden: false, reducedMotion: false })).toBe(
      HERO_MOTION.RUN,
    )
  })
})

describe('wordmark band', () => {
  it('goes crest -> soft -> accent -> ember from top to bottom', () => {
    expect(bandTone(0, 17)).toBe(BAND_TONE.CREST)
    expect(bandTone(5, 17)).toBe(BAND_TONE.SOFT)
    expect(bandTone(8, 17)).toBe(BAND_TONE.ACCENT)
    expect(bandTone(16, 17)).toBe(BAND_TONE.EMBER)
  })

  it('handles a single row', () => {
    expect(bandTone(0, 1)).toBe(BAND_TONE.CREST)
  })
})

describe('shimmer', () => {
  it('stays quiet until the etch settles', () => {
    expect(shimmerBoost({ col: 3, row: 4, time: 500, settledAt: 1000 })).toBe(0)
  })

  it('only returns the one-step boost', () => {
    for (let time = 1000; time < 4000; time += 37) {
      const boost = shimmerBoost({ col: 3, row: 4, time, settledAt: 1000 })
      expect([0, 1]).toContain(boost)
    }
  })
})
