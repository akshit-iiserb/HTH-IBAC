/**
 * Inline SVG icon set modeled on frontend/ (1.5px stroke, square caps,
 * 24px grid, currentColor). Icons are decorative by default; pass a
 * `label` to expose role="img" with an accessible name.
 */

const SVG_NS = 'http://www.w3.org/2000/svg'

function el(name, attrs = {}) {
  const node = document.createElementNS(SVG_NS, name)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  return node
}

function strokePath(d) {
  return el('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'square' })
}

function filledPath(d) {
  return el('path', { d, fill: 'currentColor', stroke: 'none' })
}

function line(x1, y1, x2, y2) {
  return el('line', {
    x1, y1, x2, y2,
    stroke: 'currentColor',
    'stroke-width': '1.5',
    'stroke-linecap': 'square',
  })
}

function circle(cx, cy, r, filled = false) {
  if (filled) return el('circle', { cx, cy, r, fill: 'currentColor', stroke: 'none' })
  return el('circle', {
    cx, cy, r,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.5',
  })
}

const BUILDERS = {
  'arrow-right': () => [
    strokePath('M14 5.75L20.25 12L14 18.25'),
    strokePath('M19.5 12H3.75'),
  ],
  play: () => [filledPath('M5 22V2L22 12L5 22Z')],
  check: () => [strokePath('M4.5 12.5L9.5 17.5L19.5 6.5')],
  lock: () => [
    el('rect', {
      x: '4.5', y: '10.5', width: '15', height: '9.5',
      fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5',
    }),
    strokePath('M8 10.5V7.5a4 4 0 0 1 8 0v3'),
    circle('12', '15.25', '1.3', true),
  ],
  x: () => [
    strokePath('M5 5L19 19'),
    strokePath('M19 5L5 19'),
  ],
  menu: () => [
    line('2.75', '5.75', '21.25', '5.75'),
    line('2.75', '12', '21.25', '12'),
    line('2.75', '18.25', '21.25', '18.25'),
  ],
  theme: () => [
    circle('12', '12', '9.5'),
    circle('12', '12', '2.6', true),
    circle('12', '5.2', '1.3', true),
    circle('18.8', '12', '1.3', true),
    circle('12', '18.8', '1.3', true),
    circle('5.2', '12', '1.3', true),
  ],
  'chevron-down': () => [strokePath('M5.75 9.5L12 15.75L18.25 9.5')],
  'chevron-up': () => [strokePath('M5.75 14.5L12 8.25L18.25 14.5')],
  'chevron-right': () => [strokePath('M9.5 5.75L15.75 12L9.5 18.25')],
  'chevron-left': () => [strokePath('M14.5 5.75L8.25 12L14.5 18.25')],
  star: () => [strokePath('M12 3L13.8 10.2L21 12L13.8 13.8L12 21L10.2 13.8L3 12L10.2 10.2Z')],
  external: () => [
    strokePath('M14 4H20V10'),
    strokePath('M20 4L11.5 12.5'),
    strokePath('M20 14.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h4.5'),
  ],
  clock: () => [
    circle('12', '12', '8.5'),
    strokePath('M12 7.5V12l3 2'),
  ],
  info: () => [
    circle('12', '12', '9'),
    circle('12', '7.8', '1.1', true),
    strokePath('M12 11v5'),
  ],
  map: () => [
    strokePath('M9 4L3.5 5.75v12.5L9 16.5l6 1.75V5.75L9 4Z'),
    strokePath('M15 5.75L20.5 4v12.5L15 18.25'),
    strokePath('M9 4v12.5'),
    strokePath('M15 5.75v12.5'),
  ],
}

const ALIASES = {
  close: 'x',
  orb: 'theme',
  'theme-orb': 'theme',
  chevron: 'chevron-down',
  arrow: 'arrow-right',
  'external-link': 'external',
}

export const ICON_NAMES = [...Object.keys(BUILDERS), ...Object.keys(ALIASES)]

export function resolveIconName(name) {
  return ALIASES[name] || name
}

export function createIcon(name, { size = 20, className = '', label } = {}) {
  const resolved = resolveIconName(name)
  const build = BUILDERS[resolved]
  if (!build) throw new Error(`Unknown icon: ${name}`)
  const svg = el('svg', {
    viewBox: '0 0 24 24',
    width: String(size),
    height: String(size),
    fill: 'none',
    'aria-hidden': label ? 'false' : 'true',
    focusable: 'false',
  })
  svg.setAttribute('class', `hth-icon hth-icon--${resolved}${className ? ` ${className}` : ''}`)
  if (label) {
    svg.setAttribute('role', 'img')
    svg.setAttribute('aria-label', label)
  }
  for (const child of build()) svg.append(child)
  return svg
}

export const icon = createIcon
