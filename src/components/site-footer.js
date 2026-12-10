/**
 * Site footer adapted from frontend/ .site-footer: brand block with
 * the alpha IBAC logo, link columns and the base line. Columns are
 * overridable via `columns` ({ heading, links: [{label, href, attrs}] }).
 */
import logoUrl from '../assets/ibac-logo.png'

const DEFAULT_COLUMNS = [
  {
    heading: 'Explore',
    links: [
      { label: 'About', href: '#about' },
      { label: 'Programme', href: '#programme' },
      { label: 'Highlights', href: '#highlights' },
      { label: 'Register', href: '#register' },
    ],
  },
  {
    heading: 'The club',
    links: [
      { label: 'IBAC — Astronomy Club', href: '#about' },
      { label: 'IISER Bhopal', href: '#' },
      { label: 'Join the hunt', href: '#register' },
    ],
  },
]

function makeLink(link) {
  const anchor = document.createElement('a')
  anchor.setAttribute('href', link.href || '#')
  anchor.textContent = link.label || ''
  if (link.attrs) {
    for (const [key, value] of Object.entries(link.attrs)) {
      if (value != null && value !== false) anchor.setAttribute(key, value === true ? '' : String(value))
    }
  }
  return anchor
}

export function createSiteFooter({
  columns = DEFAULT_COLUMNS,
  brandText = 'Hunting the Heavens by IBAC.',
  brandSubtext = 'The night sky, hunted together.',
  baseText = 'Hunting the Heavens™ — IBAC, IISER Bhopal Astronomy Club. All rights reserved.',
  baseNote = 'Move your cursor. Click the name. The sky is listening.',
} = {}) {
  const footer = document.createElement('footer')
  footer.setAttribute('class', 'site-footer')

  const grid = document.createElement('div')
  grid.setAttribute('class', 'wrap footer-grid')
  footer.append(grid)

  const brand = document.createElement('div')
  brand.setAttribute('class', 'footer-brand')
  const logo = document.createElement('img')
  logo.setAttribute('src', logoUrl)
  logo.setAttribute('alt', 'IBAC — IISER Bhopal Astronomy Club')
  logo.setAttribute('width', '447')
  logo.setAttribute('height', '447')
  brand.append(logo)
  const brandParagraph = document.createElement('p')
  brandParagraph.append(document.createTextNode(brandText))
  brandParagraph.append(document.createElement('br'))
  brandParagraph.append(document.createTextNode(brandSubtext))
  brand.append(brandParagraph)
  grid.append(brand)

  for (const column of columns) {
    const columnElement = document.createElement('nav')
    columnElement.setAttribute('aria-label', column.heading || 'Footer')
    const heading = document.createElement('p')
    heading.setAttribute('class', 'footer-head')
    heading.textContent = column.heading || ''
    columnElement.append(heading)
    for (const link of column.links || []) columnElement.append(makeLink(link))
    grid.append(columnElement)
  }

  const base = document.createElement('div')
  base.setAttribute('class', 'wrap footer-base')
  const baseParagraph = document.createElement('p')
  baseParagraph.textContent = baseText
  base.append(baseParagraph)
  if (baseNote) {
    const note = document.createElement('p')
    note.setAttribute('class', 'footer-note')
    note.textContent = baseNote
    base.append(note)
  }
  footer.append(base)

  return footer
}

export const createFooter = createSiteFooter
