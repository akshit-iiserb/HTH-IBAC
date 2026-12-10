import { appendChildren } from './dom.js'

let panelCount = 0

/**
 * Bordered surface with an optional header, body and action row.
 * @param {object} options
 * @param {string} [options.title]
 * @param {string} [options.eyebrow] small mono label above the title
 * @param {Node|string|Array<Node|string>} [options.children] body content
 * @param {Node|string|Array<Node|string>} [options.actions] footer content
 * @param {'default'|'error'} [options.variant]
 * @param {string} [options.id]
 * @returns {HTMLElement}
 */
export function createPanel({
  title,
  eyebrow,
  children = [],
  actions = [],
  variant = 'default',
  id,
} = {}) {
  panelCount += 1
  const panel = document.createElement('section')
  panel.className = `panel panel--${variant}`
  if (id) panel.id = id

  if (title || eyebrow) {
    const head = document.createElement('header')
    head.className = 'panel__head'
    if (eyebrow) {
      const eyebrowEl = document.createElement('p')
      eyebrowEl.className = 'panel__eyebrow'
      eyebrowEl.textContent = eyebrow
      head.append(eyebrowEl)
    }
    if (title) {
      const titleEl = document.createElement('h2')
      titleEl.className = 'panel__title'
      titleEl.id = `${id || `panel-${panelCount}`}-title`
      titleEl.textContent = title
      head.append(titleEl)
      panel.setAttribute('aria-labelledby', titleEl.id)
    }
    panel.append(head)
  }

  const body = document.createElement('div')
  body.className = 'panel__body'
  appendChildren(body, children)
  panel.append(body)

  if (actions && (!Array.isArray(actions) || actions.length)) {
    const footer = document.createElement('footer')
    footer.className = 'panel__actions'
    appendChildren(footer, actions)
    panel.append(footer)
  }
  return panel
}
