import { describe, expect, it } from 'vitest'
import {
  constellationPath,
  groupMapPoints,
  hasMapPoints,
  mapPosition,
  mergeMapPayloads,
  normalizeMap,
} from './map.js'

const point = (overrides = {}) => ({
  question_id: 'child-1',
  main_question_id: 'main-1',
  x: 18,
  y: 25,
  label: 'Library',
  sort_order: 1,
  ...overrides,
})

const line = (overrides = {}) => ({
  main_question_id: 'main-1',
  label: 'The Hunter',
  segments: [{ x1: 10, y1: 20, x2: 30, y2: 40 }],
  ...overrides,
})

describe('normalizeMap', () => {
  it('fills defaults and keeps only drawable points and lines', () => {
    const map = normalizeMap({
      image_url: '/map.png',
      width: 0,
      height: '900',
      points: [point(), { x: null, y: 4 }, null],
      lines: [line(), { main_question_id: 'main-2', segments: [] }, null],
    })

    expect(map.image_url).toBe('/map.png')
    expect(map.width).toBe(1600)
    expect(map.height).toBe(900)
    expect(map.points).toHaveLength(1)
    expect(map.lines).toHaveLength(1)
  })

  it('never returns null for a missing payload', () => {
    const map = normalizeMap(null)
    expect(map).toMatchObject({ image_url: null, width: 1600, height: 1000 })
    expect(map.points).toEqual([])
    expect(map.lines).toEqual([])
  })
})

describe('hasMapPoints', () => {
  it('is the header icon rule: at least one revealed point', () => {
    expect(hasMapPoints(null)).toBe(false)
    expect(hasMapPoints({ points: [] })).toBe(false)
    expect(hasMapPoints({ points: [point()] })).toBe(true)
  })
})

describe('mapPosition', () => {
  it('converts percent of the image to viewBox user units', () => {
    expect(mapPosition({ x: 18, y: 25 }, 1600, 1000)).toEqual({ x: 288, y: 250 })
    expect(mapPosition({ x: 0, y: 100 }, 1600, 1000)).toEqual({ x: 0, y: 1000 })
  })

  it('clamps to the image instead of drawing outside it', () => {
    expect(mapPosition({ x: -4, y: 120 }, 1000, 500)).toEqual({ x: 0, y: 500 })
    expect(mapPosition({ x: 'nope', y: 50 }, 1000, 500)).toEqual({ x: 0, y: 250 })
  })
})

describe('constellationPath', () => {
  it('draws one continuous polyline through ordered segments', () => {
    const path = constellationPath(
      {
        segments: [
          { x1: 10, y1: 20, x2: 30, y2: 40 },
          { x1: 30, y1: 40, x2: 50, y2: 60 },
        ],
      },
      100,
      100,
    )
    expect(path).toBe('M 10 20 L 30 40 L 50 60')
  })

  it('starts a new subpath when the data has a gap', () => {
    const path = constellationPath(
      {
        segments: [
          { x1: 0, y1: 0, x2: 10, y2: 10 },
          { x1: 50, y1: 50, x2: 60, y2: 60 },
        ],
      },
      100,
      100,
    )
    expect(path).toBe('M 0 0 L 10 10 M 50 50 L 60 60')
  })

  it('returns an empty path for an empty line', () => {
    expect(constellationPath({ segments: [] }, 100, 100)).toBe('')
    expect(constellationPath(null, 100, 100)).toBe('')
  })
})

describe('groupMapPoints', () => {
  it('groups revealed points by main question, in payload order, named by the line label', () => {
    const groups = groupMapPoints(
      [
        point({ question_id: 'a1', main_question_id: 'main-a' }),
        point({ question_id: 'b1', main_question_id: 'main-b', label: 'Chapel' }),
        point({ question_id: 'a2', main_question_id: 'main-a', label: 'Union' }),
      ],
      [line({ main_question_id: 'main-a', label: 'The Hunter' })],
    )

    expect(groups).toHaveLength(2)
    expect(groups[0].title).toBe('The Hunter')
    expect(groups[0].points.map((entry) => entry.label)).toEqual(['Library', 'Union'])
    expect(groups[1].title).toBeNull()
    expect(groups[1].points.map((entry) => entry.label)).toEqual(['Chapel'])
  })
})

describe('mergeMapPayloads', () => {
  it('keeps the first image settings and de-duplicates points and lines', () => {
    const merged = mergeMapPayloads([
      { image_url: null, width: 800, height: 600, points: [], lines: [] },
      {
        image_url: '/campus.png',
        width: 1600,
        height: 1000,
        points: [point()],
        lines: [line()],
      },
      {
        image_url: '/other.png',
        width: 300,
        height: 300,
        points: [point({ label: 'Duplicate' }), point({ question_id: 'child-2', label: 'Union' })],
        lines: [line({ label: 'Duplicate' })],
      },
    ])

    expect(merged.image_url).toBe('/campus.png')
    expect(merged.width).toBe(1600)
    expect(merged.height).toBe(1000)
    expect(merged.points.map((entry) => entry.label)).toEqual(['Library', 'Union'])
    expect(merged.lines).toHaveLength(1)
  })

  it('handles no payloads', () => {
    expect(mergeMapPayloads([])).toMatchObject({ image_url: null, width: 1600, height: 1000 })
    expect(mergeMapPayloads([null, undefined])).toMatchObject({ points: [], lines: [] })
  })
})
