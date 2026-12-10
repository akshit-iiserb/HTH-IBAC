/**
 * Inline SVG icons on a 20px grid, 1.5px stroke, square caps.
 * Icons are decorative by default; pass `label` when the icon carries meaning.
 */

const PATHS = {
  menu: ['M3 5h14', 'M3 10h14', 'M3 15h14'],
  close: ['M5 5l10 10', 'M15 5L5 15'],
  map: ['M3 5l4-2 6 2 4-2v12l-4 2-6-2-4 2z', 'M7 3v12', 'M13 5v12'],
  arrow: ['M3 10h13', 'M11 5l5 5-5 5'],
  lock: ['M5 9h10v8H5z', 'M7 9V6a3 3 0 0 1 6 0v3'],
  check: ['M4 10l4 4 8-8'],
  alert: ['M10 3l7 13H3z', 'M10 8v4', 'M10 14h.01'],
  plus: ['M10 4v12', 'M4 10h12'],
}

const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * @param {keyof typeof PATHS} name
 * @param {{ size?: number, label?: string | null }} [options]
 * @returns {SVGSVGElement}
 */
export function createIcon(name, { size = 20, label = null } = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 20 20')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.5')
  svg.setAttribute('stroke-linecap', 'square')
  svg.setAttribute('stroke-linejoin', 'miter')
  svg.setAttribute('class', 'icon')
  if (label) {
    svg.setAttribute('role', 'img')
    svg.setAttribute('aria-label', label)
  } else {
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('focusable', 'false')
  }
  for (const d of PATHS[name] ?? []) {
    const path = document.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}
