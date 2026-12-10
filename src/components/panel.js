/**
 * Surface panel modeled on the frontend info-card: square corners,
 * 1px subtle border on surface, optional eyebrow + title. The
 * interactive variant lifts and strengthens its border on hover.
 */

function appendContent(element, content) {
  if (content == null) return
  if (Array.isArray(content)) {
    for (const item of content) appendContent(element, item)
    return
  }
  if (content instanceof Node) element.append(content)
  else element.append(document.createTextNode(String(content)))
}

export function createPanel({
  eyebrow,
  title,
  titleAs = 'h3',
  children,
  content,
  interactive = false,
  as = 'div',
  className = '',
  attrs = {},
} = {}) {
  const panel = document.createElement(as)
  panel.setAttribute('class', `hth-panel${interactive ? ' hth-panel--interactive' : ''}${className ? ` ${className}` : ''}`)
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue
    panel.setAttribute(key, value === true ? '' : String(value))
  }

  if (eyebrow) {
    const eyebrowElement = document.createElement('p')
    eyebrowElement.setAttribute('class', 'hth-panel__eyebrow')
    eyebrowElement.textContent = eyebrow
    panel.append(eyebrowElement)
  }

  if (title) {
    const titleElement = document.createElement(titleAs)
    titleElement.setAttribute('class', 'hth-panel__title')
    if (title instanceof Node) titleElement.append(title)
    else titleElement.textContent = String(title)
    panel.append(titleElement)
  }

  const body = document.createElement('div')
  body.setAttribute('class', 'hth-panel__body')
  appendContent(body, children ?? content)
  panel.append(body)

  panel.body = body
  return panel
}

export const createCard = createPanel
