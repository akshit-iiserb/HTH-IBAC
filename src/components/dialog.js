/**
 * Modal dialog: panel on a scrim with a focus trap, Escape to close,
 * and focus restored to the element that opened it. The returned
 * scrim element carries show() / hide() (plus openDialog /
 * closeDialog aliases, isOpen() and the inner panel/body).
 */
import { createIconButton } from './button.js'

let dialogSequence = 0

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

function appendContent(element, content) {
  if (content == null) return
  if (Array.isArray(content)) {
    for (const item of content) appendContent(element, item)
    return
  }
  if (content instanceof Node) element.append(content)
  else element.append(document.createTextNode(String(content)))
}

export function createDialog({
  title = 'Dialog',
  content,
  children,
  onClose,
  closeOnEscape = true,
  closeOnScrim = true,
  className = '',
  panelClassName = '',
} = {}) {
  dialogSequence += 1
  const titleId = `hth-dialog-title-${dialogSequence}`

  const scrim = document.createElement('div')
  scrim.setAttribute('class', `hth-dialog-scrim${className ? ` ${className}` : ''}`)
  scrim.hidden = true

  const panel = document.createElement('div')
  panel.setAttribute('class', `hth-dialog${panelClassName ? ` ${panelClassName}` : ''}`)
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-modal', 'true')
  panel.setAttribute('aria-labelledby', titleId)
  panel.setAttribute('tabindex', '-1')

  const header = document.createElement('div')
  header.setAttribute('class', 'hth-dialog__header')
  const titleElement = document.createElement('h2')
  titleElement.setAttribute('class', 'hth-dialog__title')
  titleElement.setAttribute('id', titleId)
  titleElement.textContent = String(title)
  header.append(titleElement)

  const closeButton = createIconButton({
    icon: 'x',
    ariaLabel: 'Close dialog',
    className: 'hth-dialog__close',
  })
  header.append(closeButton)
  panel.append(header)

  const body = document.createElement('div')
  body.setAttribute('class', 'hth-dialog__body')
  appendContent(body, children ?? content)
  panel.append(body)
  scrim.append(panel)

  let open = false
  let previouslyFocused = null

  function focusableElements() {
    // T24: skip focusables inside [hidden] subtrees (e.g. the auth dialog's
    // inactive login/register form) — the browser never lands on them, so
    // counting them made a visible last control look non-last and Tab
    // escaped the modal.
    return [...panel.querySelectorAll(FOCUSABLE_SELECTOR)].filter(
      (el) => !el.hidden && !el.closest('[hidden]'),
    )
  }

  function onKeydown(event) {
    if (!open) return
    if (event.key === 'Escape') {
      if (closeOnEscape) {
        event.preventDefault()
        hide()
      }
      return
    }
    if (event.key !== 'Tab') return
    const items = focusableElements()
    if (!items.length) {
      event.preventDefault()
      panel.focus()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement
    if (event.shiftKey) {
      if (active === first || active === panel || !panel.contains(active)) {
        event.preventDefault()
        last.focus()
      }
    } else if (active === last || active === panel || !panel.contains(active)) {
      event.preventDefault()
      first.focus()
    }
  }

  function show() {
    if (open) return scrim
    previouslyFocused = document.activeElement
    open = true
    scrim.hidden = false
    scrim.classList.add('is-open')
    document.addEventListener('keydown', onKeydown)
    const items = focusableElements()
    if (items.length) items[0].focus()
    else panel.focus()
    return scrim
  }

  function hide() {
    if (!open) return scrim
    open = false
    scrim.hidden = true
    scrim.classList.remove('is-open')
    document.removeEventListener('keydown', onKeydown)
    if (onClose) onClose()
    if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
      previouslyFocused.focus()
    }
    previouslyFocused = null
    return scrim
  }

  closeButton.addEventListener('click', hide)
  scrim.addEventListener('click', (event) => {
    if (closeOnScrim && event.target === scrim) hide()
  })

  scrim.panel = panel
  scrim.body = body
  scrim.titleElement = titleElement
  scrim.closeButton = closeButton
  scrim.show = show
  scrim.hide = hide
  scrim.openDialog = show
  scrim.closeDialog = hide
  scrim.isOpen = () => open

  return scrim
}
