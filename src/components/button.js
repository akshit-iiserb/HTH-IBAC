import { createIcon } from './icon.js'

export const BUTTON_VARIANTS = ['default', 'primary', 'ghost', 'destructive']

/**
 * Square, mono, uppercase button.
 * @param {object} options
 * @param {string} [options.label] visible label; omit only with `ariaLabel`
 * @param {'default'|'primary'|'ghost'|'destructive'} [options.variant]
 * @param {'button'|'submit'|'reset'} [options.type]
 * @param {keyof import('./icon.js')} [options.icon] optional leading icon name
 * @param {boolean} [options.disabled]
 * @param {string} [options.ariaLabel] accessible name for icon-only buttons
 * @param {(event: MouseEvent) => void} [options.onClick]
 * @param {Record<string, string|boolean>} [options.attributes]
 * @returns {HTMLButtonElement}
 */
export function createButton({
  label,
  variant = 'default',
  type = 'button',
  icon = null,
  disabled = false,
  ariaLabel = null,
  onClick = null,
  attributes = {},
} = {}) {
  if (!label && !ariaLabel) {
    throw new Error('createButton: a visible label or an ariaLabel is required')
  }
  const button = document.createElement('button')
  button.type = type
  button.className = `btn btn--${variant}`
  if (!label) button.classList.add('btn--icon')
  if (ariaLabel) button.setAttribute('aria-label', ariaLabel)
  if (icon) button.append(createIcon(icon))
  if (label) {
    const span = document.createElement('span')
    span.className = 'btn__label'
    span.textContent = label
    button.append(span)
  }
  button.disabled = disabled
  for (const [name, value] of Object.entries(attributes)) {
    if (value === false || value == null) continue
    button.setAttribute(name, value === true ? '' : String(value))
  }
  if (onClick) button.addEventListener('click', onClick)
  return button
}
