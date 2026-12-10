/**
 * Pure helpers for the constellation map payload (`get_section_content().map`
 * and `get_team_state().map`, DATA_MODEL.md section 5 / supabase README 7).
 *
 * Payload coordinates are percentages of the map image (0-100). The SVG
 * overlay uses the image's pixel dimensions as its viewBox, so converting a
 * percentage to user units is `percent / 100 * dimension`. The HTML point
 * layer uses the percentages directly. Keep both conversions here so points,
 * lines and tests cannot drift apart.
 *
 * Compatible signatures (RF10 brief + the pre-redo T10 helpers):
 *   - `mapPosition(point, width, height)` -> SVG user units `{x, y}`
 *   - `mapPosition(point, map)` -> percent position `{x, y}` (HTML layer)
 *   - `constellationPath(pointsOrLine, widthOrMap, height?)` -> SVG path `d`
 *   - `groupMapPoints(map)` or `groupMapPoints(points, lines?)`
 */

const SVG_FALLBACK_WIDTH = 1600
const SVG_FALLBACK_HEIGHT = 1000

/** Fallback geometry when `game_config` has no map yet. */
export const EMPTY_MAP = Object.freeze({
  image_url: null,
  width: SVG_FALLBACK_WIDTH,
  height: SVG_FALLBACK_HEIGHT,
  points: Object.freeze([]),
  lines: Object.freeze([]),
})

function dimension(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : fallback
}

function clampPercent(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return Math.min(100, Math.max(0, number))
}

function format(value) {
  return String(Math.round(value * 100) / 100)
}

function textOrNull(value) {
  if (value == null) return null
  const text = String(value).trim()
  return text ? text : null
}

function rawX(point) {
  return point?.x ?? point?.map_x ?? point?.mapX
}

function rawY(point) {
  return point?.y ?? point?.map_y ?? point?.mapY
}

function normalizePoint(point, index) {
  if (!point || typeof point !== 'object') return null
  const x = clampPercent(rawX(point))
  const y = clampPercent(rawY(point))
  if (x == null || y == null) return null
  const sortOrder = Number(point.sort_order ?? point.sortOrder)
  return {
    ...point,
    question_id: point.question_id ?? point.id ?? null,
    main_question_id:
      point.main_question_id ?? point.parent_id ?? point.main_id ?? point.mainQuestionId ?? null,
    // Main-question title when the payload carries one (lines also carry it).
    main_label:
      point.main_label ?? point.main_title ?? point.constellation_title ?? point.constellation ?? null,
    x,
    y,
    label: point.label ?? point.map_label ?? point.title ?? null,
    sort_order: Number.isFinite(sortOrder) ? sortOrder : index + 1,
  }
}

function normalizeSegment(segment) {
  if (!segment || typeof segment !== 'object') return null
  const x1 = clampPercent(segment.x1)
  const y1 = clampPercent(segment.y1)
  const x2 = clampPercent(segment.x2)
  const y2 = clampPercent(segment.y2)
  if (x1 == null || y1 == null || x2 == null || y2 == null) return null
  return { ...segment, x1, y1, x2, y2 }
}

function normalizeLines(rawLines) {
  if (!Array.isArray(rawLines)) return []
  const groups = []
  const byMain = new Map()
  const pushSegment = (mainKey, label, segment, extra = {}) => {
    const normalized = normalizeSegment(segment)
    if (!normalized) return
    let group = byMain.get(mainKey)
    if (!group) {
      group = {
        main_question_id: extra.main_question_id ?? (mainKey === '__flat__' ? null : mainKey),
        label: label ?? null,
        segments: [],
      }
      byMain.set(mainKey, group)
      groups.push(group)
    }
    if (!group.label && label) group.label = label
    if (!group.main_question_id && extra.main_question_id) {
      group.main_question_id = extra.main_question_id
    }
    group.segments.push(normalized)
  }

  for (const line of rawLines) {
    if (!line || typeof line !== 'object') continue
    // Flat segment shape: {x1,y1,x2,y2, main_question_id?}
    if (line.x1 != null && line.x2 != null && !Array.isArray(line.segments)) {
      const mainId = line.main_question_id ?? line.main_id ?? null
      pushSegment(
        mainId ? `main:${mainId}` : '__flat__',
        line.label ?? line.main_label ?? null,
        line,
        { main_question_id: mainId },
      )
      continue
    }
    if (!Array.isArray(line.segments) || !line.segments.length) continue
    const mainId = line.main_question_id ?? line.main_id ?? line.parent_id ?? null
    const label = line.label ?? line.main_label ?? line.main_title ?? line.title ?? null
    const mainKey = mainId ? `main:${mainId}` : `label:${label ?? groups.length}`
    for (const segment of line.segments) pushSegment(mainKey, label, segment, { main_question_id: mainId })
  }

  return groups.filter((group) => group.segments.length > 0)
}

/**
 * Defensive copy of a map payload: positive dimensions, drawable points and
 * lines only, never `null`. Accepts a section map payload, a `{map}` wrapper,
 * or a team-state map availability object (which yields no points).
 * @param {object|null} payload
 * @returns {{image_url: string|null, width: number, height: number, points: object[], lines: object[]}}
 */
export function normalizeMap(payload) {
  const source = (() => {
    if (!payload || typeof payload !== 'object') return null
    if (
      payload.points != null || payload.lines != null || payload.image_url != null
      || payload.width != null || payload.height != null || payload.available != null
      || payload.revealed_points != null
    ) return payload
    if (payload.map && typeof payload.map === 'object') return payload.map
    return payload
  })()

  const seenPointIds = new Set()
  const points = (Array.isArray(source?.points) ? source.points : [])
    .map((point, index) => normalizePoint(point, index))
    .filter(Boolean)
    .filter((point) => {
      const key = point.question_id ?? point.questionId ?? point.id
      if (key == null) return true
      const id = String(key)
      if (seenPointIds.has(id)) return false
      seenPointIds.add(id)
      return true
    })
  const lines = normalizeLines(source?.lines)

  return {
    image_url: textOrNull(source?.image_url ?? source?.imageUrl ?? source?.map_image_url ?? source?.url),
    width: dimension(source?.width ?? source?.map_width, EMPTY_MAP.width),
    height: dimension(source?.height ?? source?.map_height, EMPTY_MAP.height),
    points,
    lines,
  }
}

/**
 * True when the map has something to reveal (the header icon rule).
 * Accepts a section map payload (points) or a team-state availability
 * object (`{available, revealed_points}` from `get_team_state()`).
 */
export function hasMapPoints(map) {
  if (!map || typeof map !== 'object') return false
  if (Array.isArray(map.points) && map.points.length > 0) {
    // A points array of only unusable entries is not a reveal.
    return map.points.some((point) => clampPercent(rawX(point)) != null && clampPercent(rawY(point)) != null)
  }
  if (map.available === true) return true
  const revealed = Number(map.revealed_points ?? map.revealedPoints)
  return Number.isFinite(revealed) && revealed > 0
}

/**
 * Convert a percent point.
 * - `mapPosition(point, width, height)` -> SVG user units `{x, y}`.
 * - `mapPosition(point, mapObject)` -> percent position `{x, y}` clamped to
 *   0-100 (for the HTML point layer, which positions with `%`).
 * @param {{x?: number|string, y?: number|string}} point
 */
export function mapPosition(point, widthOrMap, height) {
  const xPercent = clampPercent(rawX(point)) ?? 0
  const yPercent = clampPercent(rawY(point)) ?? 0
  if (widthOrMap && typeof widthOrMap === 'object') {
    return { x: xPercent, y: yPercent }
  }
  const width = dimension(widthOrMap, EMPTY_MAP.width)
  const heightValue = dimension(height, EMPTY_MAP.height)
  return {
    x: (xPercent / 100) * width,
    y: (yPercent / 100) * heightValue,
  }
}

/** Percent position with ready-made CSS `%` strings for the HTML layer. */
export function mapPercentPosition(point) {
  const { x, y } = mapPosition(point, {})
  return { x, y, xPercent: x, yPercent: y, left: `${format(x)}%`, top: `${format(y)}%` }
}

function sortBySortOrder(points) {
  return points
    .map((point, index) => ({ point, index }))
    .sort((a, b) => {
      const aOrder = Number(a.point?.sort_order)
      const bOrder = Number(b.point?.sort_order)
      const aValue = Number.isFinite(aOrder) ? aOrder : Number.POSITIVE_INFINITY
      const bValue = Number.isFinite(bOrder) ? bOrder : Number.POSITIVE_INFINITY
      return aValue === bValue ? a.index - b.index : aValue - bValue
    })
    .map(({ point }) => point)
}

/**
 * Ordered segments between consecutively revealed points of ONE main
 * question. Accepts a points array, a `{points}` group, or a line object
 * with `segments` (whose segments are returned normalized).
 * @returns {Array<{x1:number,y1:number,x2:number,y2:number}>}
 */
export function constellationSegments(input) {
  const points = Array.isArray(input)
    ? input
    : Array.isArray(input?.points)
      ? input.points
      : null
  if (points) {
    const usable = sortBySortOrder(points.filter((point) => point && typeof point === 'object'))
      .map((point) => ({ point, x: clampPercent(rawX(point)), y: clampPercent(rawY(point)) }))
      .filter((entry) => entry.x != null && entry.y != null)
    const segments = []
    for (let index = 0; index < usable.length - 1; index += 1) {
      segments.push({
        x1: usable[index].x,
        y1: usable[index].y,
        x2: usable[index + 1].x,
        y2: usable[index + 1].y,
      })
    }
    return segments
  }
  if (Array.isArray(input?.segments)) {
    return input.segments.map(normalizeSegment).filter(Boolean)
  }
  return []
}

function resolveDimensions(widthOrMap, height, fallbackSource) {
  if (widthOrMap && typeof widthOrMap === 'object') {
    return {
      width: dimension(widthOrMap.width, fallbackSource?.width ?? EMPTY_MAP.width),
      height: dimension(widthOrMap.height, fallbackSource?.height ?? EMPTY_MAP.height),
    }
  }
  return {
    width: dimension(widthOrMap, fallbackSource?.width ?? EMPTY_MAP.width),
    height: dimension(height, fallbackSource?.height ?? EMPTY_MAP.height),
  }
}

function buildPath(segments, width, height) {
  const parts = []
  let previous = null
  for (const segment of segments) {
    const start = mapPosition({ x: segment.x1, y: segment.y1 }, width, height)
    const end = mapPosition({ x: segment.x2, y: segment.y2 }, width, height)
    if (!previous || previous.x !== start.x || previous.y !== start.y) {
      parts.push(`M ${format(start.x)} ${format(start.y)}`)
    }
    parts.push(`L ${format(end.x)} ${format(end.y)}`)
    previous = end
  }
  return parts.join(' ')
}

/**
 * SVG path `d` for a constellation.
 * - Points array (one main question): segments between consecutive ordered
 *   points, converted from percent via the given width/height or map object.
 * - Line object `{segments}`: the pre-redo behaviour — ordered segments,
 *   with a new subpath wherever the data has a gap.
 * - Map object `{points, lines}`: one subpath per main-question group.
 */
export function constellationPath(input, widthOrMap, height) {
  const fallbackSource = input && !Array.isArray(input) && typeof input === 'object' ? input : null
  const { width, height: heightValue } = resolveDimensions(widthOrMap, height, fallbackSource)

  if (Array.isArray(input)) {
    return buildPath(constellationSegments(input), width, heightValue)
  }
  if (Array.isArray(input?.segments)) {
    return buildPath(constellationSegments(input), width, heightValue)
  }
  if (Array.isArray(input?.points)) {
    const groups = groupMapPoints(input)
    const segmentsByGap = []
    for (const group of groups) {
      const segments = constellationSegments(group.points)
      if (segments.length) segmentsByGap.push(buildPath(segments, width, heightValue))
    }
    return segmentsByGap.join(' ')
  }
  return ''
}

/**
 * Group revealed points by their main question, in payload order (points
 * inside a group ordered by `sort_order`). The line label (the main
 * question's title) names each group when it has one.
 * Accepts `groupMapPoints(map)` or `groupMapPoints(points, lines?)`.
 * @returns {Array<{main_question_id: string, title: string|null, points: object[]}>}
 */
export function groupMapPoints(input = [], lines) {
  let points = []
  let resolvedLines = []
  let titles = new Map()

  if (Array.isArray(input)) {
    points = input
    resolvedLines = Array.isArray(lines) ? lines : []
  } else if (input && typeof input === 'object') {
    const map = normalizeMap(input)
    points = map.points
    resolvedLines = map.lines
  }

  for (const line of resolvedLines) {
    const key = line?.main_question_id ?? line?.main_id ?? line?.parent_id
    const label = textOrNull(line?.label ?? line?.main_label ?? line?.main_title ?? line?.title)
    if (key && label && !titles.has(key)) titles.set(key, label)
  }

  const groups = []
  const byMain = new Map()
  for (const point of Array.isArray(points) ? points : []) {
    if (!point || typeof point !== 'object') continue
    const key = point.main_question_id ?? point.main_id ?? point.parent_id ?? 'unknown'
    let group = byMain.get(key)
    if (!group) {
      group = { main_question_id: key, title: titles.get(key) ?? null, points: [] }
      byMain.set(key, group)
      groups.push(group)
    }
    if (!group.title) {
      group.title = textOrNull(point.main_label ?? point.main_title ?? point.constellation_title ?? point.constellation)
    }
    group.points.push(point)
  }

  for (const group of groups) group.points = sortBySortOrder(group.points)
  return groups
}

/**
 * Combine the map payloads of several sections (the menu does not know which
 * section owns the map, so it asks every unlocked one). Image settings come
 * from the first payload that has an image; points are de-duplicated by id
 * and lines merged by main question, preserving order.
 * @param {Array<object|null>} payloads
 * @returns {ReturnType<typeof normalizeMap>}
 */
export function mergeMapPayloads(payloads = []) {
  const maps = (Array.isArray(payloads) ? payloads : [])
    .filter(Boolean)
    .map((payload) => normalizeMap(payload))
  const base = maps.find((map) => map.image_url) ?? maps[0] ?? EMPTY_MAP

  const points = []
  const pointIds = new Set()
  const lines = []
  const lineByMain = new Map()

  for (const map of maps) {
    for (const point of map.points) {
      const key = point.question_id ?? `${point.main_question_id}:${point.x},${point.y}:${point.label ?? ''}`
      if (pointIds.has(key)) continue
      pointIds.add(key)
      points.push(point)
    }
    for (const line of map.lines) {
      const key = line.main_question_id ? `main:${line.main_question_id}` : `label:${line.label ?? lines.length}`
      const existing = lineByMain.get(key)
      if (!existing) {
        const group = {
          main_question_id: line.main_question_id ?? null,
          label: line.label ?? null,
          segments: [],
        }
        const seen = new Set()
        for (const segment of line.segments) {
          const segmentKey = `${segment.x1},${segment.y1}->${segment.x2},${segment.y2}`
          if (seen.has(segmentKey)) continue
          seen.add(segmentKey)
          group.segments.push(segment)
        }
        group._seen = seen
        lineByMain.set(key, group)
        lines.push(group)
        continue
      }
      if (!existing.label && line.label) existing.label = line.label
      for (const segment of line.segments) {
        const segmentKey = `${segment.x1},${segment.y1}->${segment.x2},${segment.y2}`
        if (existing._seen.has(segmentKey)) continue
        existing._seen.add(segmentKey)
        existing.segments.push(segment)
      }
    }
  }

  for (const line of lines) delete line._seen

  return {
    image_url: base.image_url,
    width: base.width,
    height: base.height,
    points,
    lines: lines.filter((line) => line.segments.length > 0),
  }
}
