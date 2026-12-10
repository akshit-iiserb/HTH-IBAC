// Adversarial (verify/v3): src/lib/map.js hostile payloads.
// Contract: DATA_MODEL 5 (percent coords 0-100), SPEC 5.4/6.4 (lines between
// revealed points of one main, in order), map.js defensive-copy docs.
import { describe, expect, it } from 'vitest'
import {
  constellationPath,
  constellationSegments,
  groupMapPoints,
  hasMapPoints,
  mapPosition,
  mergeMapPayloads,
  normalizeMap,
} from './map.js'

const pt = (o = {}) => ({
  question_id: 'c1', main_question_id: 'm1', x: 10, y: 10, label: 'A', sort_order: 1, ...o,
})

describe('v3 hostile map payloads: missing/junk payloads', () => {
  it('null/undefined/non-object payloads normalize to the empty map, never throw', () => {
    for (const payload of [null, undefined, 'junk', 42, true, [], {}]) {
      const m = normalizeMap(payload)
      expect(m.points).toEqual([])
      expect(m.lines).toEqual([])
      expect(m.width).toBeGreaterThan(0)
      expect(m.height).toBeGreaterThan(0)
    }
  })

  it('hasMapPoints / constellationPath / groupMapPoints survive missing maps', () => {
    expect(hasMapPoints(null)).toBe(false)
    expect(hasMapPoints(undefined)).toBe(false)
    expect(hasMapPoints('junk')).toBe(false)
    expect(constellationPath(null, 100, 100)).toBe('')
    expect(constellationPath(undefined)).toBe('')
    expect(groupMapPoints(null)).toEqual([])
    expect(mergeMapPayloads([null, undefined, 'x']).points).toEqual([])
  })
})

describe('v3 hostile coordinates: -1 / 100.5 / NaN / Infinity / strings', () => {
  it('out-of-range percents clamp to the frame (documented defensive rule)', () => {
    const m = normalizeMap({
      points: [pt({ x: -1, y: 100.5 }), pt({ question_id: 'c2', x: 100, y: 0 })],
      lines: [],
    })
    expect(m.points[0]).toMatchObject({ x: 0, y: 100 })
    expect(m.points[1]).toMatchObject({ x: 100, y: 0 })
  })

  it('NaN / Infinity / null coordinates drop the point instead of drawing garbage', () => {
    const m = normalizeMap({
      points: [
        pt({ question_id: 'nan', x: NaN }),
        pt({ question_id: 'inf', y: Infinity }),
        pt({ question_id: 'null', x: null, y: 5 }),
        pt({ question_id: 'missing-y', y: undefined }),
        pt({ question_id: 'ok', x: 50, y: 50 }),
      ],
      lines: [],
    })
    expect(m.points.map((p) => p.question_id)).toEqual(['ok'])
    expect(hasMapPoints({ points: [{ x: NaN, y: 1 }, { x: Infinity, y: 2 }] })).toBe(false)
  })

  it('numeric-string coordinates are coerced; non-numeric strings drop the point', () => {
    const m = normalizeMap({
      points: [pt({ x: '18', y: '25' }), pt({ question_id: 'bad', x: '18%', y: 1 })],
      lines: [],
    })
    expect(m.points).toHaveLength(1)
    expect(m.points[0]).toMatchObject({ x: 18, y: 25 })
  })

  it('mapPosition with garbage coords returns finite numbers (0 fallback), never NaN', () => {
    for (const p of [{ x: NaN, y: NaN }, {}, null, undefined, { x: 'x', y: null }]) {
      const pos = mapPosition(p, 1000, 500)
      expect(Number.isFinite(pos.x)).toBe(true)
      expect(Number.isFinite(pos.y)).toBe(true)
    }
    expect(mapPosition({ x: -50, y: 250 }, 1000, 500)).toEqual({ x: 0, y: 500 })
  })

  it('hostile dimensions fall back to positive defaults', () => {
    for (const [w, h] of [[-10, 0], [NaN, Infinity], ['abc', null], [0, -1]]) {
      const m = normalizeMap({ width: w, height: h, points: [], lines: [] })
      expect(m.width).toBeGreaterThan(0)
      expect(m.height).toBeGreaterThan(0)
    }
    expect(normalizeMap({ width: '2000', height: 1200 }).width).toBe(2000)
  })

  it('line segments with NaN endpoints are dropped; out-of-range endpoints clamp', () => {
    const m = normalizeMap({
      points: [],
      lines: [{
        main_question_id: 'm1',
        segments: [
          { x1: 0, y1: 0, x2: NaN, y2: 5 },
          { x1: -20, y1: 0, x2: 150, y2: 5 },
        ],
      }],
    })
    expect(m.lines).toHaveLength(1)
    expect(m.lines[0].segments).toEqual([{ x1: 0, y1: 0, x2: 100, y2: 5 }])
  })
})

describe('v3 hostile point ordering and duplication', () => {
  it('shuffled points still draw in sort_order', () => {
    const pts = [
      pt({ question_id: 'c3', x: 30, y: 30, sort_order: 3 }),
      pt({ question_id: 'c1', x: 10, y: 10, sort_order: 1 }),
      pt({ question_id: 'c2', x: 20, y: 20, sort_order: 2 }),
    ]
    expect(constellationSegments(pts)).toEqual([
      { x1: 10, y1: 10, x2: 20, y2: 20 },
      { x1: 20, y1: 20, x2: 30, y2: 30 },
    ])
    expect(constellationPath(pts, 100, 100)).toBe('M 10 10 L 20 20 L 30 30')
  })

  it('duplicate points (same question_id twice) are de-duplicated by normalizeMap', () => {
    const m = normalizeMap({
      points: [pt(), pt({ label: 'A-again' }), pt({ question_id: 'c2', x: 20, y: 20, sort_order: 2 })],
      lines: [],
    })
    // EXPECTED: a question reveals its point once (mergeMapPayloads already
    // de-dupes by id; a single payload should not double-draw either).
    expect(m.points.map((p) => p.question_id)).toEqual(['c1', 'c2'])
  })

  it('mergeMapPayloads de-duplicates points and segments across payloads', () => {
    const merged = mergeMapPayloads([
      { image_url: '/m.png', width: 100, height: 100, points: [pt()], lines: [{ main_question_id: 'm1', segments: [{ x1: 10, y1: 10, x2: 20, y2: 20 }] }] },
      { image_url: '/m.png', width: 100, height: 100, points: [pt({ label: 'dup' }), pt({ question_id: 'c2', x: 20, y: 20, sort_order: 2 })], lines: [{ main_question_id: 'm1', segments: [{ x1: 10, y1: 10, x2: 20, y2: 20 }] }] },
    ])
    expect(merged.points.map((p) => p.question_id)).toEqual(['c1', 'c2'])
    expect(merged.lines[0].segments).toHaveLength(1)
  })

  it('tied sort_order keeps input order (stable)', () => {
    const pts = [
      pt({ question_id: 'c1', x: 10, y: 10, sort_order: 1 }),
      pt({ question_id: 'c2', x: 20, y: 20, sort_order: 1 }),
    ]
    expect(constellationSegments(pts)).toEqual([{ x1: 10, y1: 10, x2: 20, y2: 20 }])
  })
})

describe('v3 lines join only consecutive same-main points (SPEC 6.4)', () => {
  it('a whole-map path never joins different mains, even interleaved/shuffled', () => {
    const path = constellationPath({
      width: 100, height: 100, lines: [],
      points: [
        pt({ question_id: 'b1', main_question_id: 'm2', x: 80, y: 80, sort_order: 1 }),
        pt({ question_id: 'a1', main_question_id: 'm1', x: 10, y: 10, sort_order: 1 }),
        pt({ question_id: 'b2', main_question_id: 'm2', x: 90, y: 90, sort_order: 2 }),
        pt({ question_id: 'a2', main_question_id: 'm1', x: 20, y: 20, sort_order: 2 }),
      ],
    }, 100, 100)
    // Groups follow payload first-appearance order (m2's point arrived first),
    // but each main is its own subpath and no segment crosses mains:
    expect(path).toBe('M 80 80 L 90 90 M 10 10 L 20 20')
    expect(path).not.toContain('80 80 L 10 10')
    expect(path).not.toContain('90 90 L 10 10')
  })

  it('groupMapPoints groups interleaved points by main, sorts within group', () => {
    const groups = groupMapPoints([
      pt({ question_id: 'b1', main_question_id: 'm2', sort_order: 2 }),
      pt({ question_id: 'a2', main_question_id: 'm1', sort_order: 2 }),
      pt({ question_id: 'a1', main_question_id: 'm1', sort_order: 1 }),
    ])
    expect(groups.map((g) => g.main_question_id)).toEqual(['m2', 'm1'])
    expect(groups[1].points.map((p) => p.question_id)).toEqual(['a1', 'a2'])
    // Segments for m1 come only from m1's own ordered points (both fixture
    // points sit at 10,10, so the single segment is the degenerate pair):
    expect(constellationSegments(groups[1].points)).toEqual([{ x1: 10, y1: 10, x2: 10, y2: 10 }])
  })

  it('a single revealed point draws no line but still counts as a point', () => {
    expect(constellationSegments([pt()])).toEqual([])
    expect(constellationPath([pt()], 100, 100)).toBe('')
    expect(hasMapPoints({ points: [pt()] })).toBe(true)
  })
})
