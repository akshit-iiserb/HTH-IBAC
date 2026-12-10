/**
 * Pure helpers for the constellation map payload (`get_section_content().map`,
 * DATA_MODEL.md section 5).
 *
 * Payload coordinates are percentages of the map image (0-100); the SVG
 * overlay uses the image's pixel dimensions as its viewBox, so converting a
 * percentage to user units is `percent / 100 * dimension`. Keep that one
 * conversion here so points, lines and tests cannot drift apart.
 */

/** Fallback geometry when `game_config` has no map yet. */
export const EMPTY_MAP = Object.freeze({
  image_url: null,
  width: 1600,
  height: 1000,
  points: [],
  lines: [],
})

function dimension(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : fallback
}

function clampPercent(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  return Math.min(100, Math.max(0, number))
}

function format(value) {
  return String(Math.round(value * 100) / 100)
}

/**
 * Defensive copy of a map payload: positive dimensions, drawable points and
 * lines only, never `null`.
 * @param {object|null} map
 * @returns {{image_url: string|null, width: number, height: number, points: object[], lines: object[]}}
 */
export function normalizeMap(map) {
  const points = Array.isArray(map?.points)
    ? map.points.filter((point) => point && point.x != null && point.y != null)
    : []
  const lines = Array.isArray(map?.lines)
    ? map.lines.filter((line) => Array.isArray(line?.segments) && line.segments.length > 0)
    : []
  return {
    image_url: map?.image_url ? String(map.image_url) : null,
    width: dimension(map?.width, EMPTY_MAP.width),
    height: dimension(map?.height, EMPTY_MAP.height),
    points,
    lines,
  }
}

/** True when the map has something to reveal (the header icon rule). */
export function hasMapPoints(map) {
  return Array.isArray(map?.points) && map.points.length > 0
}

/**
 * Percent of the image -> SVG user units.
 * @param {{x: number|string, y: number|string}} point
 * @param {number} width
 * @param {number} height
 * @returns {{x: number, y: number}}
 */
export function mapPosition(point, width, height) {
  return {
    x: (clampPercent(point?.x) / 100) * dimension(width, EMPTY_MAP.width),
    y: (clampPercent(point?.y) / 100) * dimension(height, EMPTY_MAP.height),
  }
}

/**
 * One SVG path for a main question's constellation. Segments arrive ordered
 * from the adapter; a gap between segments starts a new subpath instead of
 * drawing a line the data does not contain.
 * @param {{segments?: Array<{x1: number, y1: number, x2: number, y2: number}>}} line
 * @param {number} width
 * @param {number} height
 * @returns {string}
 */
export function constellationPath(line, width, height) {
  const segments = Array.isArray(line?.segments) ? line.segments : []
  const parts = []
  let previous = null

  for (const segment of segments) {
    if (!segment) continue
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
 * Group revealed points by their main question, in payload order. The line
 * label (the main question's title) names each group when it has one.
 * @param {object[]} points
 * @param {object[]} lines
 * @returns {Array<{main_question_id: string, title: string|null, points: object[]}>}
 */
export function groupMapPoints(points = [], lines = []) {
  const titles = new Map(
    (Array.isArray(lines) ? lines : [])
      .filter((line) => line?.main_question_id)
      .map((line) => [line.main_question_id, line.label ?? null]),
  )
  const groups = []
  const byMain = new Map()

  for (const point of Array.isArray(points) ? points : []) {
    if (!point) continue
    const key = point.main_question_id ?? 'unknown'
    let group = byMain.get(key)
    if (!group) {
      group = { main_question_id: key, title: titles.get(key) ?? null, points: [] }
      byMain.set(key, group)
      groups.push(group)
    }
    group.points.push(point)
  }

  return groups
}

/**
 * Combine the map payloads of several sections (the menu does not know which
 * section owns the map, so it asks every unlocked one). Image settings come
 * from the first payload that has an image; points and constellation groups
 * are de-duplicated by id, preserving order.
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
  const lineIds = new Set()

  for (const map of maps) {
    for (const point of map.points) {
      const key = point.question_id ?? `${point.main_question_id}:${point.x},${point.y}`
      if (pointIds.has(key)) continue
      pointIds.add(key)
      points.push(point)
    }
    for (const line of map.lines) {
      const key = line.main_question_id ?? line.label
      if (lineIds.has(key)) continue
      lineIds.add(key)
      lines.push(line)
    }
  }

  return { image_url: base.image_url, width: base.width, height: base.height, points, lines }
}
