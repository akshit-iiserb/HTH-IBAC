import { appendChildren } from './dom.js'
import { createButton } from './button.js'

let dialogCount = 0

/**
 * Modal dialog layer. The returned element is hidden by default and exposes
 * `.show()`, `.hide()` and the inner `.dialog` element.
 * Escape closes it, Tab is trapped inside, and focus returns on close.
 * @param {object} options
 * @param {string} options.title
 * @param {string} [options.description]
 * @param {Node|string|Array<Node|string>} [options.children]
 * @param {Node|string|Array<Node|string>} [options.actions]
 * @param {() => void} [options.onClose]
 * @param {string} [options.id]
 * @returns {HTMLDivElement & { show: () => void, hide: () => void, dialog: HTMLDivElement }}
 */
export function createDialog({
  title,
  description = null,
  children = [],
  actions = [],
  onClose = null,
  id,
} = {}) {
  if (!title) throw new Error('createDialog: a title is required')
  dialogCount += 1
  const dialogId = id || `dialog-${dialogCount}`
  const titleId = `${dialogId}-title`
  const descriptionId = description ? `${dialogId}-description` : null

  const layer = document.createElement('div')
  layer.className = 'dialog-layer'
  layer.hidden = true

  const backdrop = document.createElement('div')
  backdrop.className = 'dialog-backdrop'
  backdrop.setAttribute('aria-hidden', 'true')

  const dialog = document.createElement('div')
  dialog.className = 'dialog'
  dialog.id = dialogId
  dialog.tabIndex = -1
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('aria-labelledby', titleId)
  if (descriptionId) dialog.setAttribute('aria-describedby', descriptionId)

  const head = document.createElement('header')
  head.className = 'dialog__head'
  const titleEl = document.createElement('h2')
  titleEl.className = 'dialog__title'
  titleEl.id = titleId
  titleEl.textContent = title
  const closeButton = createButton({
    variant: 'ghost',
    icon: 'close',
    ariaLabel: 'Close dialog',
    onClick: () => hide(),
  })
  head.append(titleEl, closeButton)

  const body = document.createElement('div')
  body.className = 'dialog__body'
  if (description) {
    const descriptionEl = document.createElement('p')
    descriptionEl.className = 'dialog__description'
    descriptionEl.id = descriptionId
    descriptionEl.textContent = description
    body.append(descriptionEl)
  }
  appendChildren(body, children)

  dialog.append(head, body)
  if (actions && (!Array.isArray(actions) || actions.length)) {
    const footer = document.createElement('footer')
    footer.className = 'dialog__actions'
    appendChildren(footer, actions)
    dialog.append(footer)
  }
  layer.append(backdrop, dialog)

  let restoreTo = null
  let keyHandler = null

  function focusableItems() {
    return [
      ...dialog.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ]
  }

  function show() {
    if (!layer.hidden) return
    restoreTo = document.activeElement
    layer.hidden = false
    const initial =
      body.querySelector('input:not([disabled]), button:not([disabled]), a[href]') || closeButton
    initial.focus()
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
        dialog.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    layer.addEventListener('keydown', keyHandler)
  }

  function hide() {
    if (layer.hidden) return
    layer.hidden = true
    if (keyHandler) layer.removeEventListener('keydown', keyHandler)
    keyHandler = null
    if (restoreTo && typeof restoreTo.focus === 'function') restoreTo.focus()
    restoreTo = null
    if (onClose) onClose()
  }

  backdrop.addEventListener('click', hide)
  layer.show = show
  layer.hide = hide
  layer.dialog = dialog
  return layer
}
