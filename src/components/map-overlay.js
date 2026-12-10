/**
 * Full-screen constellation map overlay (SPEC 5.4/6.4, DESIGN 4.2/5/6/10).
 *
 * Not a route: callers append the returned layer and call `.show()`.
 * Semantics mirror the RF01 dialog primitive — focus trap, Escape to
 * close, focus restored to the trigger — plus a body scroll lock while
 * open. `update({map, complete, titles?})` rebuilds the body in place so
 * a refetch (RF09 answer flow / RF12 realtime hook) can refresh an
 * already-open overlay; `destroy()` removes listeners, the scroll lock
 * and the element itself.
 *
 * Geometry: the map `<img>` keeps its natural aspect inside a framed
 * surface with that same aspect ratio. The SVG lines layer shares the
 * exact coordinate space (`viewBox = map width/height`,
 * `preserveAspectRatio="none"`, non-scaling strokes) and the HTML points
 * layer positions with `%`, so marks stay aligned at 360 px and desktop.
 * Lines are derived from the points: consecutive revealed points of the
 * same main question, in `sort_order` — never across mains.
 *
 * Accessibility: `role="dialog"` + `aria-modal`, labelled by the title,
 * described by the count summary. The map image is decorative (`alt=""`);
 * the legend below the frame is the text alternative.
 */
import {
  constellationPath,
  constellationSegments,
  groupMapPoints,
  mapPosition,
  normalizeMap,
} from '../lib/map.js'
import { createBadge } from './badge.js'
import { createIconButton } from './button.js'
import { createIcon } from './icon.js'

const SVG_NS = 'http://www.w3.org/2000/svg'
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

let overlaySequence = 0
let scrollLockCount = 0

function lockScroll() {
  scrollLockCount += 1
  document.body.classList.add('has-overlay')
}

function unlockScroll() {
  scrollLockCount = Math.max(0, scrollLockCount - 1)
  if (scrollLockCount === 0) document.body.classList.remove('has-overlay')
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function createEl(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.setAttribute('class', className)
  if (text != null) node.textContent = String(text)
  return node
}

function titleForGroup(group, index, titles) {
  const fromTitles = group.main_question_id != null
    ? (titles?.get?.(group.main_question_id) ?? titles?.[group.main_question_id])
    : null
  return group.title || fromTitles || `Constellation ${index + 1}`
}

function summaryText(data, complete) {
  if (!data.points.length) return 'No locations revealed yet.'
  const count = data.points.length
  return `${count} ${count === 1 ? 'LOCATION' : 'LOCATIONS'} REVEALED.`
}

/**
 * Deterministic label placement: crowded points claim space first, trying
 * right / left / above / below at increasing distances and keeping the
 * least-overlapping box inside the frame. No-op without layout (tests),
 * where the CSS fallback offset applies.
 */
function placeLabels(surface) {
  if (!surface) return
  const width = surface.clientWidth
  const height = surface.clientHeight
  if (!width || !height) return

  const items = [...surface.querySelectorAll('.map-point')]
  if (!items.length) return
  const coords = new Map(
    items.map((item) => [
      item,
      {
        x: (Number(item.dataset.x) / 100) * width,
        y: (Number(item.dataset.y) / 100) * height,
      },
    ]),
  )
  const crowdedness = (item) => {
    const own = coords.get(item)
    return items.filter((other) => {
      if (other === item) return false
      const point = coords.get(other)
      return Math.hypot(point.x - own.x, point.y - own.y) < 48
    }).length
  }
  const ordered = [...items].sort((a, b) => crowdedness(b) - crowdedness(a))

  const placed = []
  for (const item of ordered) {
    const label = item.querySelector('.map-point__label')
    if (!label) continue
    const { x, y } = coords.get(item)
    const labelWidth = label.offsetWidth
    const labelHeight = label.offsetHeight
    if (!labelWidth || !labelHeight) continue

    // Edge proximity picks the preferred side first; candidates then walk
    // the other sides at increasing distances until a free box is found.
    const preferLeft = x > width * 0.62
    const preferAbove = y > height * 0.62
    const sides = preferLeft
      ? ['left', preferAbove ? 'above' : 'below', 'right', preferAbove ? 'below' : 'above']
      : ['right', preferAbove ? 'above' : 'below', 'left', preferAbove ? 'below' : 'above']
    const candidates = []
    for (const distance of [9, 22, 38, 56, 76, 102, 132]) {
      for (const side of sides) {
        if (side === 'right') candidates.push({ left: x + distance, top: y - labelHeight / 2 })
        else if (side === 'left') candidates.push({ left: x - distance - labelWidth, top: y - labelHeight / 2 })
        else if (side === 'above') candidates.push({ left: x - labelWidth / 2, top: y - distance - labelHeight })
        else candidates.push({ left: x - labelWidth / 2, top: y + distance })
      }
    }

    let chosen = null
    let fallback = null
    let fallbackOverlap = Infinity
    for (const candidate of candidates) {
      const box = {
        left: clamp(candidate.left, 2, Math.max(2, width - labelWidth - 2)),
        top: clamp(candidate.top, 2, Math.max(2, height - labelHeight - 2)),
      }
      box.right = box.left + labelWidth
      box.bottom = box.top + labelHeight
      const overlap = placed.reduce((total, other) => {
        const overlapWidth = Math.max(0, Math.min(box.right, other.right) - Math.max(box.left, other.left))
        const overlapHeight = Math.max(0, Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top))
        return total + overlapWidth * overlapHeight
      }, 0)
      if (overlap === 0) { chosen = box; break }
      if (overlap < fallbackOverlap) { fallbackOverlap = overlap; fallback = box }
    }

    const box = chosen ?? fallback
    if (!box) continue
    placed.push(box)
    label.style.left = `${box.left - x}px`
    label.style.top = `${box.top - y}px`
    label.style.transform = 'none'
  }
}

function createMapFrame(data, groups) {
  const figure = createEl('figure', 'map-frame')
  figure.setAttribute('data-map-frame', '')

  const surface = createEl('div', 'map-frame__surface')
  surface.setAttribute('data-map-surface', '')
  surface.style.aspectRatio = `${data.width} / ${data.height}`

  const note = createEl('p', 'map-frame__note', 'Map image unavailable.')
  note.setAttribute('data-map-missing', '')
  note.hidden = true
  const showMissing = () => {
    surface.classList.add('map-frame__surface--missing')
    note.hidden = false
  }

  if (data.image_url) {
    const image = document.createElement('img')
    image.setAttribute('class', 'map-frame__image')
    image.setAttribute('src', data.image_url)
    // Decorative: the legend is the text alternative for the drawn map.
    image.setAttribute('alt', '')
    image.setAttribute('width', String(data.width))
    image.setAttribute('height', String(data.height))
    image.decoding = 'async'
    image.addEventListener('load', () => {
      // Fit the frame to the image itself: config width/height can lag
      // behind a swapped-in map, and a mismatched aspect stretches/crops
      // the picture (points stay aligned either way — both layers share
      // the same percentage space).
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        surface.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`
      }
    })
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
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  svg.setAttribute('data-map-lines', '')

  let lineIndex = 0
  for (const group of groups) {
    // Segments come from this group's ordered points only, so a line can
    // never join two different mains or skip an unrevealed point.
    const segments = constellationSegments(group.points)
    if (!segments.length) continue
    const path = constellationPath({ segments }, data.width, data.height)
    if (!path) continue
    for (const variant of ['under', 'over']) {
      const stroke = document.createElementNS(SVG_NS, 'path')
      stroke.setAttribute('d', path)
      stroke.setAttribute('pathLength', '1')
      stroke.setAttribute('class', `map-line map-line--${variant}`)
      stroke.setAttribute('data-map-line', variant)
      stroke.style.setProperty('--line-index', String(lineIndex))
      if (group.main_question_id && group.main_question_id !== 'unknown') {
        stroke.dataset.mainQuestionId = String(group.main_question_id)
      }
      svg.append(stroke)
    }
    lineIndex += 1
  }

  const pointsList = createEl('ol', 'map-frame__points')
  pointsList.setAttribute('aria-hidden', 'true')
  pointsList.setAttribute('data-map-points', '')
  data.points.forEach((point, index) => {
    const percent = mapPosition(point, data)
    const item = createEl('li', 'map-point')
    item.style.left = `${percent.x}%`
    item.style.top = `${percent.y}%`
    item.style.setProperty('--point-index', String(index))
    item.dataset.x = String(percent.x)
    item.dataset.y = String(percent.y)
    if (point.question_id) item.dataset.questionId = String(point.question_id)
    if (point.main_question_id) item.dataset.mainQuestionId = String(point.main_question_id)

    const dot = createEl('span', 'map-point__dot')
    dot.setAttribute('aria-hidden', 'true')

    const label = createEl(
      'span',
      'map-point__label',
      point.label || `Stop ${point.sort_order ?? index + 1}`,
    )
    item.append(dot, label)
    pointsList.append(item)
  })

  surface.append(svg, pointsList, note)
  figure.append(surface)
  return figure
}

function createLegend(data, groups, { complete, id, titles }) {
  const legend = createEl('section', 'map-legend')
  legend.setAttribute('aria-labelledby', `${id}-legend-title`)
  legend.setAttribute('data-map-legend', '')

  const head = createEl('header', 'map-legend__head')
  const title = createEl('h3', 'map-legend__title', 'Revealed places')
  title.id = `${id}-legend-title`
  head.append(title)
  legend.append(head)

  const grid = createEl('div', 'map-legend__groups')
  groups.forEach((group, groupIndex) => {
    const block = createEl('div', 'map-legend__group')
    block.setAttribute('data-map-group', '')
    if (group.main_question_id && group.main_question_id !== 'unknown') {
      block.dataset.mainQuestionId = String(group.main_question_id)
    }

    const heading = createEl('p', 'map-legend__group-title')
    const swatch = createEl('span', 'map-legend__swatch')
    swatch.setAttribute('aria-hidden', 'true')
    heading.append(swatch, document.createTextNode(titleForGroup(group, groupIndex, titles)))
    block.append(heading)

    const list = createEl('ol', 'map-legend__list')
    group.points.forEach((point, index) => {
      const item = createEl('li', 'map-legend__item')
      const number = createEl(
        'span',
        'map-legend__index',
        String(point.sort_order ?? index + 1).padStart(2, '0'),
      )
      number.setAttribute('aria-hidden', 'true')
      const name = createEl('span', 'map-legend__name', point.label || `Stop ${point.sort_order ?? index + 1}`)
      item.append(number, name)
      list.append(item)
    })

    block.append(list)
    grid.append(block)
  })

  legend.append(grid)
  return legend
}

function createEmptyState() {
  const empty = createEl('div', 'map-overlay__empty')
  empty.setAttribute('data-map-empty', '')
  const glyph = createEl('span', 'map-overlay__empty-glyph')
  glyph.setAttribute('aria-hidden', 'true')
  glyph.append(createIcon('map', { size: 28 }))
  const line = createEl('p', 'map-overlay__empty-line', 'No locations revealed yet')
  const hint = createEl(
    'p',
    'map-overlay__empty-copy',
    'Solve a sub-question to reveal its place on the campus map.',
  )
  empty.append(glyph, line, hint)
  return empty
}

function toTitlesMap(titles) {
  if (!titles) return null
  if (titles instanceof Map) return titles
  if (typeof titles === 'object') return titles
  return null
}

/**
 * @param {object} [options]
 * @param {object|null} [options.map] `get_section_content().map` payload
 * @param {boolean} [options.complete] every main question in scope is solved
 * @param {string} [options.title]
 * @param {object|Map} [options.titles] main-question id -> title (legend)
 * @param {(() => void)|null} [options.onClose]
 * @returns {HTMLDivElement & {show:Function, hide:Function, update:Function, destroy:Function, isOpen:Function, sheet:HTMLElement}}
 */
export function createMapOverlay({
  map = null,
  complete = false,
  title = 'Campus map',
  titles = null,
  onClose = null,
} = {}) {
  overlaySequence += 1
  const id = `map-overlay-${overlaySequence}`
  const titleId = `${id}-title`
  const summaryId = `${id}-summary`

  let data = normalizeMap(map)
  let isComplete = Boolean(complete)
  let titleMap = toTitlesMap(titles)
  let destroyed = false
  let open = false
  let previouslyFocused = null

  const layer = createEl('div', 'map-overlay hth-map-overlay')
  layer.hidden = true
  layer.setAttribute('data-map-overlay', '')

  const backdrop = createEl('div', 'map-overlay__backdrop')
  backdrop.setAttribute('aria-hidden', 'true')

  const sheet = createEl('div', 'map-overlay__sheet')
  sheet.setAttribute('role', 'dialog')
  sheet.setAttribute('aria-modal', 'true')
  sheet.setAttribute('aria-labelledby', titleId)
  sheet.setAttribute('aria-describedby', summaryId)
  sheet.setAttribute('tabindex', '-1')

  const head = createEl('header', 'map-overlay__head')
  const heading = createEl('div', 'map-overlay__heading')
  const eyebrow = createEl('p', 'map-overlay__eyebrow', 'Constellation chart')
  const headingTitle = createEl('h2', 'map-overlay__title', title)
  headingTitle.id = titleId
  const summary = createEl('p', 'map-overlay__summary', summaryText(data, isComplete))
  summary.id = summaryId
  summary.setAttribute('data-map-summary', '')
  heading.append(eyebrow, headingTitle, summary)

  const completeStamp = createEl('span', 'map-overlay__stamp-slot')
  heading.append(completeStamp)

  const closeButton = createIconButton({
    icon: 'x',
    ariaLabel: 'Close map',
    className: 'map-overlay__close',
    attrs: { 'data-map-close': '' },
  })
  head.append(heading, closeButton)

  const body = createEl('div', 'map-overlay__body')
  body.setAttribute('data-map-body', '')

  sheet.append(head, body)
  layer.append(backdrop, sheet)

  function renderBody() {
    const groups = groupMapPoints(data)
    body.replaceChildren()
    body.append(createMapFrame(data, groups))
    if (data.points.length) {
      body.append(createLegend(data, groups, { complete: isComplete && data.points.length > 0, id, titles: titleMap }))
    } else {
      body.append(createEmptyState())
    }
    summary.textContent = summaryText(data, isComplete)
    completeStamp.replaceChildren()
    if (isComplete && data.points.length) {
      const badge = createBadge({ status: 'solved', label: 'Complete', icon: 'check' })
      badge.setAttribute('data-map-complete', '')
      badge.setAttribute('class', `${badge.getAttribute('class')} map-overlay__complete-badge`)
      completeStamp.append(badge)
    }
    sheet.classList.toggle('map-overlay--complete', Boolean(isComplete && data.points.length))
    if (open) placeLabels(sheet.querySelector('.map-frame__surface'))
  }

  /**
   * Refresh the content in place — the RF09/RF12 refetch path. Safe to call
   * while open: the header (and focus on the close button) is preserved.
   */
  function update({ map: nextMap, complete: nextComplete, titles: nextTitles } = {}) {
    if (destroyed) return layer
    if (nextMap !== undefined) data = normalizeMap(nextMap)
    if (nextComplete !== undefined) isComplete = Boolean(nextComplete)
    if (nextTitles !== undefined) titleMap = toTitlesMap(nextTitles)
    renderBody()
    return layer
  }

  function focusableElements() {
    return [...sheet.querySelectorAll(FOCUSABLE_SELECTOR)]
  }

  function onKeydown(event) {
    if (!open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      hide()
      return
    }
    if (event.key !== 'Tab') return
    const items = focusableElements()
    if (!items.length) {
      event.preventDefault()
      sheet.focus()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement
    if (event.shiftKey) {
      if (active === first || active === sheet || !sheet.contains(active)) {
        event.preventDefault()
        last.focus()
      }
    } else if (active === last || active === sheet || !sheet.contains(active)) {
      event.preventDefault()
      first.focus()
    }
  }

  function onResize() {
    placeLabels(sheet.querySelector('.map-frame__surface'))
  }

  function show() {
    if (destroyed || open) return layer
    previouslyFocused = document.activeElement
    open = true
    layer.hidden = false
    lockScroll()
    document.addEventListener('keydown', onKeydown)
    window.addEventListener('resize', onResize)
    renderBody()
    const items = focusableElements()
    if (items.length) items[0].focus()
    else sheet.focus()
    return layer
  }

  function hide({ restoreFocus = true } = {}) {
    if (!open) return layer
    open = false
    layer.hidden = true
    unlockScroll()
    document.removeEventListener('keydown', onKeydown)
    window.removeEventListener('resize', onResize)
    if (restoreFocus && previouslyFocused && typeof previouslyFocused.focus === 'function') {
      try {
        if (previouslyFocused.isConnected !== false) previouslyFocused.focus()
      } catch { /* trigger is gone with its screen */ }
    }
    previouslyFocused = null
    if (onClose) {
      try { onClose() } catch { /* listener errors must not strand the lock */ }
    }
    return layer
  }

  function destroy() {
    if (destroyed) return
    if (open) {
      open = false
      unlockScroll()
      document.removeEventListener('keydown', onKeydown)
      window.removeEventListener('resize', onResize)
      previouslyFocused = null
    }
    destroyed = true
    layer.hidden = true
    layer.remove()
  }

  closeButton.addEventListener('click', () => hide())
  backdrop.addEventListener('click', () => hide())

  renderBody()

  layer.sheet = sheet
  layer.panel = sheet
  layer.body = body
  layer.closeButton = closeButton
  layer.show = show
  layer.hide = hide
  layer.close = hide
  layer.update = update
  layer.destroy = destroy
  layer.cleanup = destroy
  layer.isOpen = () => open
  layer.openDialog = show
  layer.closeDialog = hide
  return layer
}
