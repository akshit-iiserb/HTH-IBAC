import { constellationPath, groupMapPoints, normalizeMap } from '../lib/map.js'
import { createBadge } from './badge.js'
import { createButton } from './button.js'
import { createIcon } from './icon.js'

/**
 * Full-screen constellation map overlay (SPEC.md 5.4, DESIGN.md 4.2 / 5 / 6).
 *
 * The map is not a route: callers append the returned layer and call
 * `.show()`. The map image and an SVG in the same aspect box share one
 * coordinate space (percent of the image), so points and lines stay aligned
 * at 360 px and on desktop. Points and labels are HTML so the 8 px marks and
 * mono labels keep their size while the image scales; the constellation lines
 * are SVG with `vector-effect: non-scaling-stroke`.
 *
 * Accessibility: modal dialog semantics with a labelled title, a focus trap,
 * Escape to close, focus restored to the trigger, a text legend of the
 * revealed places, and a body scroll lock while open.
 */

const SVG_NS = 'http://www.w3.org/2000/svg'
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

let overlayCount = 0

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

/**
 * Place the point labels without covering each other (or the frame edge).
 * Crowded points are placed first, trying right, left, above and below at
 * increasing distances, and fall back to the position with the least
 * overlap. Runs only when the frame has been laid out, so tests without
 * layout keep the CSS fallback position.
 * @param {HTMLElement} surface
 */
function placeLabels(surface) {
  if (!surface) return
  const width = surface.clientWidth
  const height = surface.clientHeight
  if (!width || !height) return

  const placed = []
  const items = [...surface.querySelectorAll('.map-point')]
  // Most crowded points first: they have the fewest free slots, so they
  // claim their space before their sparse neighbours.
  const coords = new Map(
    items.map((item) => [
      item,
      {
        x: (Number(item.dataset.x) / 100) * width,
        y: (Number(item.dataset.y) / 100) * height,
      },
    ]),
  )
  const crowded = (item) => {
    const own = coords.get(item)
    return items.filter((other) => {
      if (other === item) return false
      const point = coords.get(other)
      return Math.hypot(point.x - own.x, point.y - own.y) < 48
    }).length
  }
  const ordered = [...items].sort((a, b) => crowded(b) - crowded(a))

  for (const item of ordered) {
    const label = item.querySelector('.map-point__label')
    if (!label) continue

    const { x, y } = coords.get(item)
    const labelWidth = label.offsetWidth
    const labelHeight = label.offsetHeight

    const candidates = []
    for (const distance of [9, 22, 38, 56, 76]) {
      candidates.push(
        { left: x + distance, top: y - labelHeight / 2 },
        { left: x - distance - labelWidth, top: y - labelHeight / 2 },
        { left: x - labelWidth / 2, top: y - distance - labelHeight },
        { left: x - labelWidth / 2, top: y + distance },
        { left: x + distance, top: y - labelHeight - 4 },
        { left: x + distance, top: y + 4 },
        { left: x - distance - labelWidth, top: y - labelHeight - 4 },
        { left: x - distance - labelWidth, top: y + 4 },
      )
    }

    let chosen = null
    let fallback = null
    let fallbackOverlap = Infinity
    for (const candidate of candidates) {
      const box = {
        left: clamp(candidate.left, 2, width - labelWidth - 2),
        top: clamp(candidate.top, 2, height - labelHeight - 2),
      }
      box.right = box.left + labelWidth
      box.bottom = box.top + labelHeight
      const overlap = placed.reduce((total, other) => {
        const overlapWidth = Math.max(0, Math.min(box.right, other.right) - Math.max(box.left, other.left))
        const overlapHeight = Math.max(0, Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top))
        return total + overlapWidth * overlapHeight
      }, 0)
      if (overlap === 0) {
        chosen = box
        break
      }
      if (overlap < fallbackOverlap) {
        fallbackOverlap = overlap
        fallback = box
      }
    }

    const box = chosen ?? fallback
    placed.push(box)
    label.style.left = `${box.left - x}px`
    label.style.top = `${box.top - y}px`
    label.style.transform = 'none'
  }
}

function createMapFrame(data) {
  const figure = document.createElement('figure')
  figure.className = 'map-frame'

  const surface = document.createElement('div')
  surface.className = 'map-frame__surface'
  surface.style.aspectRatio = `${data.width} / ${data.height}`

  const note = document.createElement('p')
  note.className = 'map-frame__note'
  note.textContent = 'Map image unavailable.'
  note.hidden = true
  const showMissing = () => {
    surface.classList.add('map-frame__surface--missing')
    note.hidden = false
  }

  if (data.image_url) {
    const image = document.createElement('img')
    image.className = 'map-frame__image'
    image.src = data.image_url
    image.alt = 'Campus map'
    image.decoding = 'async'
    image.addEventListener('error', () => {
      image.remove()
      showMissing()
    })
    surface.append(image)
  } else {
    showMissing()
  }

  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', 'map-frame__lines')
  svg.setAttribute('viewBox', `0 0 ${data.width} ${data.height}`)
  // The surface always has the payload's aspect ratio, so "none" maps the
  // viewBox exactly onto the image without letterboxing.
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')

  data.lines.forEach((line, index) => {
    const path = constellationPath(line, data.width, data.height)
    if (!path) return
    for (const variant of ['under', 'over']) {
      const stroke = document.createElementNS(SVG_NS, 'path')
      stroke.setAttribute('d', path)
      stroke.setAttribute('pathLength', '1')
      stroke.setAttribute('class', `map-line map-line--${variant}`)
      stroke.style.setProperty('--line-index', String(index))
      if (line.main_question_id) stroke.dataset.mainQuestionId = line.main_question_id
      svg.append(stroke)
    }
  })

  const points = document.createElement('ol')
  points.className = 'map-frame__points'
  data.points.forEach((point, index) => {
    const item = document.createElement('li')
    item.className = 'map-point'
    item.style.left = `${point.x}%`
    item.style.top = `${point.y}%`
    item.style.setProperty('--point-index', String(index))
    item.dataset.x = String(point.x)
    item.dataset.y = String(point.y)
    if (point.question_id) item.dataset.questionId = point.question_id

    const dot = document.createElement('span')
    dot.className = 'map-point__dot'
    dot.setAttribute('aria-hidden', 'true')

    const label = document.createElement('span')
    label.className = 'map-point__label'
    label.textContent = point.label || `Stop ${point.sort_order ?? index + 1}`

    item.append(dot, label)
    points.append(item)
  })

  surface.append(svg, points, note)
  figure.append(surface)
  return figure
}

function createLegend(data, { complete, id }) {
  const legend = document.createElement('section')
  legend.className = 'map-legend'
  legend.setAttribute('aria-labelledby', `${id}-legend-title`)

  const head = document.createElement('header')
  head.className = 'map-legend__head'
  const title = document.createElement('h3')
  title.className = 'map-legend__title'
  title.id = `${id}-legend-title`
  title.textContent = 'Revealed places'
  head.append(title)
  if (complete) head.append(createBadge({ label: 'Complete', status: 'solved' }))
  legend.append(head)

  const groups = groupMapPoints(data.points, data.lines)
  const grid = document.createElement('div')
  grid.className = 'map-legend__groups'

  groups.forEach((group, groupIndex) => {
    const block = document.createElement('div')
    block.className = 'map-legend__group'

    const heading = document.createElement('p')
    heading.className = 'map-legend__group-title'
    const swatch = document.createElement('span')
    swatch.className = 'map-legend__swatch'
    swatch.setAttribute('aria-hidden', 'true')
    heading.append(swatch, document.createTextNode(group.title || `Constellation ${groupIndex + 1}`))

    const list = document.createElement('ol')
    list.className = 'map-legend__list'
    group.points.forEach((point, index) => {
      const item = document.createElement('li')
      item.className = 'map-legend__item'
      const number = document.createElement('span')
      number.className = 'map-legend__index'
      number.setAttribute('aria-hidden', 'true')
      number.textContent = String(point.sort_order ?? index + 1).padStart(2, '0')
      const name = document.createElement('span')
      name.className = 'map-legend__name'
      name.textContent = point.label || `Stop ${point.sort_order ?? index + 1}`
      item.append(number, name)
      list.append(item)
    })

    block.append(heading, list)
    grid.append(block)
  })

  legend.append(grid)
  return legend
}

function createEmptyState({ id, onClose }) {
  const empty = document.createElement('div')
  empty.className = 'map-overlay__empty'

  const glyph = document.createElement('span')
  glyph.className = 'map-overlay__empty-glyph'
  glyph.setAttribute('aria-hidden', 'true')
  glyph.append(createIcon('map', { size: 32 }))

  const line = document.createElement('p')
  line.className = 'map-overlay__empty-line'
  line.id = `${id}-empty-title`
  line.textContent = 'No constellations traced yet'

  const copy = document.createElement('p')
  copy.className = 'map-overlay__empty-copy'
  copy.textContent = 'Solve stops in Section 3 to reveal places on the map.'

  const action = createButton({
    label: 'Close map',
    variant: 'ghost',
    onClick: () => onClose(),
  })

  empty.append(glyph, line, copy, action)
  return empty
}

/**
 * @param {object} [options]
 * @param {object|null} [options.map] `get_section_content().map`
 * @param {boolean} [options.complete] every constellation fully revealed
 * @param {string} [options.title]
 * @param {(() => void)|null} [options.onClose] called after the overlay hides
 * @returns {HTMLDivElement & { show: () => void, hide: () => void, sheet: HTMLElement }}
 */
export function createMapOverlay({ map = null, complete = false, title = 'Campus map', onClose = null } = {}) {
  overlayCount += 1
  const id = `map-overlay-${overlayCount}`
  const titleId = `${id}-title`
  const summaryId = `${id}-summary`
  const data = normalizeMap(map)
  const hasPoints = data.points.length > 0

  const layer = document.createElement('div')
  layer.className = 'map-overlay'
  layer.hidden = true

  const backdrop = document.createElement('div')
  backdrop.className = 'map-overlay__backdrop'
  backdrop.setAttribute('aria-hidden', 'true')

  const sheet = document.createElement('div')
  sheet.className = `map-overlay__sheet${complete && hasPoints ? ' map-overlay--complete' : ''}`
  sheet.setAttribute('role', 'dialog')
  sheet.setAttribute('aria-modal', 'true')
  sheet.setAttribute('aria-labelledby', titleId)
  sheet.setAttribute('aria-describedby', summaryId)
  sheet.tabIndex = -1

  const head = document.createElement('header')
  head.className = 'map-overlay__head'

  const heading = document.createElement('div')
  heading.className = 'map-overlay__heading'
  const eyebrow = document.createElement('p')
  eyebrow.className = 'map-overlay__eyebrow'
  eyebrow.textContent = 'Constellation chart'
  const headingTitle = document.createElement('h2')
  headingTitle.className = 'map-overlay__title'
  headingTitle.id = titleId
  headingTitle.textContent = title
  const summary = document.createElement('p')
  summary.className = 'map-overlay__summary'
  summary.id = summaryId
  if (!hasPoints) summary.textContent = 'No locations revealed yet.'
  else if (complete) summary.textContent = 'Every constellation is traced.'
  else {
    summary.textContent = `${data.points.length} location${data.points.length === 1 ? '' : 's'} revealed.`
  }
  heading.append(eyebrow, headingTitle, summary)

  const close = createButton({
    variant: 'ghost',
    icon: 'close',
    ariaLabel: 'Close map',
    onClick: () => hide(),
  })
  close.classList.add('map-overlay__close')
  head.append(heading, close)

  const body = document.createElement('div')
  body.className = 'map-overlay__body'

  if (hasPoints) {
    body.append(createMapFrame(data), createLegend(data, { complete, id }))
  } else {
    body.append(createEmptyState({ id, onClose: () => hide() }))
  }

  sheet.append(head, body)
  layer.append(backdrop, sheet)

  let restoreTo = null
  let keyHandler = null
  let resizeHandler = null

  function focusableItems() {
    return [...sheet.querySelectorAll(FOCUSABLE)]
  }

  function show() {
    if (!layer.hidden) return
    restoreTo = document.activeElement
    layer.hidden = false
    document.body.classList.add('has-overlay')
    close.focus()

    keyHandler = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        hide()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusableItems()
      if (items.length === 0) {
        event.preventDefault()
        sheet.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (items.length === 1) {
        event.preventDefault()
        first.focus()
        return
      }
      if (event.shiftKey && (active === first || !sheet.contains(active))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !sheet.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    }
    layer.addEventListener('keydown', keyHandler)

    resizeHandler = () => placeLabels(sheet.querySelector('.map-frame__surface'))
    window.addEventListener('resize', resizeHandler)
    placeLabels(sheet.querySelector('.map-frame__surface'))
  }

  function hide() {
    if (layer.hidden) return
    layer.hidden = true
    document.body.classList.remove('has-overlay')
    if (keyHandler) layer.removeEventListener('keydown', keyHandler)
    keyHandler = null
    if (resizeHandler) window.removeEventListener('resize', resizeHandler)
    resizeHandler = null
    if (restoreTo && typeof restoreTo.focus === 'function') restoreTo.focus()
    restoreTo = null
    if (onClose) onClose()
  }

  backdrop.addEventListener('click', hide)
  layer.show = show
  layer.hide = hide
  layer.sheet = sheet
  return layer
}
