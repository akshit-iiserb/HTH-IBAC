// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  EMPTY_MAP,
  constellationPath,
  constellationSegments,
  groupMapPoints,
  hasMapPoints,
  mapPercentPosition,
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
      points: [point(), { x: null, y: 4 }, null, point({ question_id: 'c2', x: 130, y: -5 })],
      lines: [line(), { main_question_id: 'main-2', segments: [] }, null],
    })

    expect(map.image_url).toBe('/map.png')
    expect(map.width).toBe(1600)
    expect(map.height).toBe(900)
    expect(map.points).toHaveLength(2)
    // Out-of-range percents clamp to the frame instead of drawing outside.
    expect(map.points[1]).toMatchObject({ x: 100, y: 0 })
    expect(map.lines).toHaveLength(1)
  })

  it('never returns null for a missing payload', () => {
    const map = normalizeMap(null)
    expect(map).toMatchObject({ image_url: null, width: 1600, height: 1000 })
    expect(map.points).toEqual([])
    expect(map.lines).toEqual([])
  })

  it('accepts a {map} wrapper and snake_case point fields', () => {
    const map = normalizeMap({
      map: {
        image_url: '/campus.svg',
        width: 1600,
        height: 1000,
        points: [{ id: 'c1', parent_id: 'm1', map_x: 18, map_y: 25, map_label: 'Library' }],
        lines: [],
      },
    })
    expect(map.points).toHaveLength(1)
    expect(map.points[0]).toMatchObject({
      question_id: 'c1',
      main_question_id: 'm1',
      x: 18,
      y: 25,
      label: 'Library',
    })
  })

  it('accepts flat line segments and groups them by main question', () => {
    const map = normalizeMap({
      points: [],
      lines: [
        { main_question_id: 'm1', x1: 1, y1: 2, x2: 3, y2: 4 },
        { main_question_id: 'm1', x1: 3, y1: 4, x2: 5, y2: 6 },
        { x1: 7, y1: 8, x2: 'nope', y2: 10 },
      ],
    })
    expect(map.lines).toHaveLength(1)
    expect(map.lines[0].segments).toHaveLength(2)
  })

  it('exposes a frozen EMPTY_MAP fallback', () => {
    expect(EMPTY_MAP.points).toEqual([])
    expect(EMPTY_MAP.lines).toEqual([])
    expect(Object.isFrozen(EMPTY_MAP)).toBe(true)
  })
})

describe('hasMapPoints', () => {
  it('is the header icon rule: at least one revealed point', () => {
    expect(hasMapPoints(null)).toBe(false)
    expect(hasMapPoints({ points: [] })).toBe(false)
    expect(hasMapPoints({ points: [point()] })).toBe(true)
    expect(hasMapPoints({ points: [{ x: null, y: 1 }] })).toBe(false)
  })

  it('reads the team-state availability shape from the menu', () => {
    expect(hasMapPoints({ available: false, revealed_points: 0 })).toBe(false)
    expect(hasMapPoints({ available: true, revealed_points: 2 })).toBe(true)
    expect(hasMapPoints({ revealed_points: 3 })).toBe(true)
  })
})

describe('mapPosition', () => {
  it('converts percent of the image to viewBox user units (numeric form)', () => {
    expect(mapPosition({ x: 18, y: 25 }, 1600, 1000)).toEqual({ x: 288, y: 250 })
    expect(mapPosition({ x: 0, y: 100 }, 1600, 1000)).toEqual({ x: 0, y: 1000 })
  })

  it('returns clamped percents for the HTML layer (map-object form)', () => {
    expect(mapPosition({ x: 18, y: 25 }, { width: 1600, height: 1000 })).toEqual({ x: 18, y: 25 })
    expect(mapPosition({ x: -4, y: 120 }, { width: 1600, height: 1000 })).toEqual({ x: 0, y: 100 })
  })

  it('clamps to the image instead of drawing outside it', () => {
    expect(mapPosition({ x: -4, y: 120 }, 1000, 500)).toEqual({ x: 0, y: 500 })
    expect(mapPosition({ x: 'nope', y: 50 }, 1000, 500)).toEqual({ x: 0, y: 250 })
  })

  it('mapPercentPosition carries CSS percent strings', () => {
    expect(mapPercentPosition({ x: 18, y: 25 })).toMatchObject({ left: '18%', top: '25%' })
  })
})

describe('constellationSegments + constellationPath', () => {
  it('builds ordered segments only between consecutive points', () => {
    const segments = constellationSegments([
      point({ question_id: 'a', x: 10, y: 20, sort_order: 2 }),
      point({ question_id: 'b', x: 0, y: 0, sort_order: 1 }),
      point({ question_id: 'c', x: 30, y: 40, sort_order: 3 }),
    ])
    expect(segments).toEqual([
      { x1: 0, y1: 0, x2: 10, y2: 20 },
      { x1: 10, y1: 20, x2: 30, y2: 40 },
    ])
    expect(constellationSegments([point()])).toEqual([])
    expect(constellationSegments([])).toEqual([])
  })

  it('draws one continuous polyline through ordered points', () => {
    const path = constellationPath(
      [
        { x: 10, y: 20, sort_order: 1 },
        { x: 30, y: 40, sort_order: 2 },
        { x: 50, y: 60, sort_order: 3 },
      ],
      100,
      100,
    )
    expect(path).toBe('M 10 20 L 30 40 L 50 60')
  })

  it('accepts a map object for dimensions', () => {
    const path = constellationPath(
      [{ x: 50, y: 50, sort_order: 1 }, { x: 100, y: 100, sort_order: 2 }],
      { width: 1600, height: 1000 },
    )
    expect(path).toBe('M 800 500 L 1600 1000')
  })

  it('keeps the line-object form: gap starts a new subpath', () => {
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

  it('for a whole map, never joins points of different mains', () => {
    const path = constellationPath(
      {
        width: 100,
        height: 100,
        points: [
          point({ question_id: 'a1', main_question_id: 'm1', x: 10, y: 10, sort_order: 1 }),
          point({ question_id: 'a2', main_question_id: 'm1', x: 20, y: 20, sort_order: 2 }),
          point({ question_id: 'b1', main_question_id: 'm2', x: 80, y: 80, sort_order: 1 }),
          point({ question_id: 'b2', main_question_id: 'm2', x: 90, y: 90, sort_order: 2 }),
        ],
        lines: [],
      },
      100,
      100,
    )
    expect(path).toBe('M 10 10 L 20 20 M 80 80 L 90 90')
  })

  it('returns an empty path for an empty line', () => {
    expect(constellationPath({ segments: [] }, 100, 100)).toBe('')
    expect(constellationPath(null, 100, 100)).toBe('')
    expect(constellationPath([], 100, 100)).toBe('')
  })
})

describe('groupMapPoints', () => {
  it('groups by main question in payload order, named by the line label (points/lines form)', () => {
    const groups = groupMapPoints(
      [
        point({ question_id: 'a1', main_question_id: 'main-a' }),
        point({ question_id: 'b1', main_question_id: 'main-b', label: 'Chapel' }),
        point({ question_id: 'a2', main_question_id: 'main-a', label: 'Union', sort_order: 2 }),
      ],
      [line({ main_question_id: 'main-a', label: 'The Hunter' })],
    )

    expect(groups).toHaveLength(2)
    expect(groups[0].main_question_id).toBe('main-a')
    expect(groups[0].title).toBe('The Hunter')
    expect(groups[0].points.map((entry) => entry.label)).toEqual(['Library', 'Union'])
    expect(groups[1].title).toBeNull()
    expect(groups[1].points.map((entry) => entry.label)).toEqual(['Chapel'])
  })

  it('accepts a whole map payload', () => {
    const groups = groupMapPoints({
      image_url: '/m.png',
      width: 1600,
      height: 1000,
      points: [
        point({ question_id: 'b1', main_question_id: 'main-b', label: 'Chapel', sort_order: 1 }),
        point({ question_id: 'a2', main_question_id: 'main-a', label: 'Union', sort_order: 2 }),
        point({ question_id: 'a1', main_question_id: 'main-a', label: 'Library', sort_order: 1 }),
      ],
      lines: [line({ main_question_id: 'main-b', label: 'The Queen' })],
    })
    expect(groups.map((group) => group.main_question_id)).toEqual(['main-b', 'main-a'])
    expect(groups[0].title).toBe('The Queen')
    // Points inside a group are ordered by sort_order, not payload order.
    expect(groups[1].points.map((entry) => entry.label)).toEqual(['Library', 'Union'])
  })

  it('handles no points', () => {
    expect(groupMapPoints(null)).toEqual([])
    expect(groupMapPoints({ points: [], lines: [] })).toEqual([])
    expect(groupMapPoints([], [])).toEqual([])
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

  it('merges segments for the same main across payloads without duplicates', () => {
    const merged = mergeMapPayloads([
      { image_url: '/m.png', width: 100, height: 100, points: [], lines: [line()] },
      {
        image_url: '/m.png',
        width: 100,
        height: 100,
        points: [],
        lines: [line({ segments: [{ x1: 30, y1: 40, x2: 50, y2: 60 }, { x1: 10, y1: 20, x2: 30, y2: 40 }] })],
      },
    ])
    expect(merged.lines).toHaveLength(1)
    expect(merged.lines[0].segments).toHaveLength(2)
  })

  it('handles no payloads', () => {
    expect(mergeMapPayloads([])).toMatchObject({ image_url: null, width: 1600, height: 1000 })
    expect(mergeMapPayloads([null, undefined])).toMatchObject({ points: [], lines: [] })
    expect(mergeMapPayloads()).toMatchObject({ points: [], lines: [] })
  })
})
