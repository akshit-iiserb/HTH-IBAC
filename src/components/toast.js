import { createButton } from './button.js'

let region = null

function getRegion() {
  if (!region || !region.isConnected) {
    region = document.createElement('div')
    region.className = 'toast-region'
    region.setAttribute('aria-live', 'polite')
    region.setAttribute('aria-atomic', 'false')
    document.body.append(region)
  }
  return region
}

/**
 * Notification toast in the bottom-left live region. Auto-dismisses after
 * `timeout` ms (4s by default; pass 0 to keep it until dismissed).
 * @param {object} options
 * @param {string} options.message
 * @param {'info'|'error'} [options.tone]
 * @param {number} [options.timeout]
 * @returns {HTMLDivElement & { hide: () => void }}
 */
export function createToast({ message, tone = 'info', timeout = 4000 } = {}) {
  if (!message) throw new Error('createToast: a message is required')
  const toast = document.createElement('div')
  toast.className = `toast toast--${tone}`
  toast.setAttribute('role', tone === 'error' ? 'alert' : 'status')

  const text = document.createElement('p')
  text.className = 'toast__message'
  text.textContent = message

  let timer = null
  function hide() {
    if (timer) clearTimeout(timer)
    timer = null
    toast.remove()
  }

  const dismiss = createButton({
    variant: 'ghost',
    icon: 'close',
    ariaLabel: 'Dismiss notification',
    onClick: hide,
  })
  toast.append(text, dismiss)

  if (timeout > 0) timer = setTimeout(hide, timeout)
  getRegion().append(toast)
  toast.hide = hide
  return toast
}
