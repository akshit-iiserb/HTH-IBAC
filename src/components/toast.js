/**
 * Toasts: bottom-left mono panels in info / error tones with a 4s
 * auto-dismiss. createToast builds an element (timer starts at
 * creation); showToast appends one to the shared container in <body>.
 */
import { createIconButton } from './button.js'
import { createIcon } from './icon.js'

let container = null

function getContainer() {
  if (container && container.isConnected) return container
  container = document.createElement('div')
  container.setAttribute('class', 'hth-toast-container')
  document.body.append(container)
  return container
}

export function createToast({
  message,
  text,
  tone = 'info',
  duration = 4000,
} = {}) {
  const resolvedTone = tone === 'error' ? 'error' : 'info'
  const toast = document.createElement('div')
  toast.setAttribute('class', `hth-toast hth-toast--${resolvedTone}`)
  toast.setAttribute('role', resolvedTone === 'error' ? 'alert' : 'status')
  toast.setAttribute('aria-live', resolvedTone === 'error' ? 'assertive' : 'polite')

  const iconWrap = document.createElement('span')
  iconWrap.setAttribute('class', 'hth-toast__icon')
  iconWrap.setAttribute('aria-hidden', 'true')
  iconWrap.append(createIcon(resolvedTone === 'error' ? 'x' : 'info', { size: 18 }))
  toast.append(iconWrap)

  const messageElement = document.createElement('span')
  messageElement.setAttribute('class', 'hth-toast__message')
  messageElement.textContent = String(message ?? text ?? '')
  toast.append(messageElement)

  let timer = null
  let dismissed = false

  function dismiss() {
    if (dismissed) return
    dismissed = true
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    toast.remove()
    if (container && container.isConnected && container.children.length === 0) {
      container.remove()
      container = null
    }
  }

  const closeButton = createIconButton({
    icon: 'x',
    ariaLabel: 'Dismiss notification',
    className: 'hth-toast__close',
    onClick: dismiss,
  })
  toast.append(closeButton)

  toast.dismiss = dismiss
  toast.close = dismiss

  if (typeof duration === 'number' && duration > 0) {
    timer = setTimeout(dismiss, duration)
  }

  return toast
}

export function showToast(messageOrOptions, options = {}) {
  const opts = typeof messageOrOptions === 'string'
    ? { ...options, message: messageOrOptions }
    : { ...(messageOrOptions || {}), ...options }
  const toast = createToast(opts)
  getContainer().append(toast)
  return toast
}

export const toast = showToast
