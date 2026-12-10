import { createIbacMark } from './ibac-mark.js'

/**
 * Quiet contestant footer: club mark, event line and edition stamp.
 * @param {{ note?: string }} [options]
 * @returns {HTMLElement}
 */
export function createFooter({ note = 'Hunting the Heavens 2027' } = {}) {
  const footer = document.createElement('footer')
  footer.className = 'site-footer'

  const mark = createIbacMark({ size: 24 })
  const noteEl = document.createElement('p')
  noteEl.className = 'site-footer__note'
  noteEl.textContent = note
  const stamp = document.createElement('p')
  stamp.className = 'site-footer__stamp'
  stamp.textContent = 'EST. 2027'

  footer.append(mark, noteEl, stamp)
  return footer
}
