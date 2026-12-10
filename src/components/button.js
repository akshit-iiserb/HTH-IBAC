/**
 * .btn / .btn-primary / .btn-secondary language from frontend/styles.css:
 * 0.5rem radius, mono 15px (14px at nav size), 150ms ease-out transitions,
 * active scale(.96). createButton returns a <button>, or an <a> when href
 * is given.
 */
import { createIcon } from './icon.js'
import { THEME_LABELS, applyTheme, isValidTheme, nextTheme } from '../lib/theme.js'

const VARIANTS = ['primary', 'secondary', 'ghost', 'destructive']
const SIZES = ['default', 'nav', 'hero']

function appendContent(element, content) {
  if (content == null) return
  if (Array.isArray(content)) {
    for (const item of content) appendContent(element, item)
    return
  }
  if (content instanceof Node) element.append(content)
  else element.append(document.createTextNode(String(content)))
}

function applyAttrs(element, attrs) {
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue
    element.setAttribute(key, value === true ? '' : String(value))
  }
}

export function createButton({
  variant = 'primary',
  size = 'default',
  href,
  label,
  text,
  children,
  icon,
  iconPosition = 'start',
  type = 'button',
  disabled = false,
  onClick,
  className = '',
  attrs = {},
  ariaLabel,
} = {}) {
  const resolvedVariant = VARIANTS.includes(variant) ? variant : 'primary'
  const resolvedSize = SIZES.includes(size) ? size : 'default'
  const isLink = Boolean(href)
  const element = document.createElement(isLink ? 'a' : 'button')
  element.setAttribute('class', `btn btn-${resolvedVariant}${resolvedSize !== 'default' ? ` btn-${resolvedSize}` : ''}${className ? ` ${className}` : ''}`)

  const iconNode = icon
    ? (icon instanceof Node ? icon : createIcon(String(icon), { className: 'btn-icon' }))
    : null
  if (iconNode && iconPosition !== 'end') element.append(iconNode)
  appendContent(element, children ?? label ?? text)
  if (iconNode && iconPosition === 'end') element.append(iconNode)

  if (isLink) {
    element.setAttribute('href', href)
    if (disabled) {
      element.setAttribute('aria-disabled', 'true')
      element.setAttribute('tabindex', '-1')
      element.classList.add('is-disabled')
    }
  } else {
    element.setAttribute('type', type)
    if (disabled) element.disabled = true
  }

  if (ariaLabel) element.setAttribute('aria-label', ariaLabel)
  applyAttrs(element, attrs)
  if (onClick) element.addEventListener('click', onClick)
  return element
}

export function createIconButton({
  icon = 'star',
  label,
  ariaLabel,
  onClick,
  className = '',
  attrs = {},
  disabled = false,
  type = 'button',
} = {}) {
  const element = document.createElement('button')
  element.setAttribute('type', type)
  element.setAttribute('class', `icon-btn${className ? ` ${className}` : ''}`)
  const name = ariaLabel || label || 'Icon button'
  element.setAttribute('aria-label', name)
  if (disabled) element.disabled = true
  element.append(icon instanceof Node ? icon : createIcon(icon, { className: 'size-5' }))
  applyAttrs(element, attrs)
  if (onClick) element.addEventListener('click', onClick)
  return element
}

/**
 * Theme orb button used by the contestant header and admin topbar.
 * Its aria-label always names the currently applied theme.
 */
export function createThemeButton({ onThemeChange, className = '' } = {}) {
  const button = createIconButton({
    icon: 'theme',
    ariaLabel: 'Change theme',
    className: `theme-btn${className ? ` ${className}` : ''}`,
  })

  function sync() {
    const current = document.documentElement.dataset.theme
    const theme = isValidTheme(current) ? current : 'heavens'
    const text = `Change theme — ${THEME_LABELS[theme]}`
    button.setAttribute('aria-label', text)
    button.setAttribute('title', text)
    return theme
  }

  button.addEventListener('click', () => {
    const next = applyTheme(nextTheme(document.documentElement.dataset.theme))
    sync()
    if (onThemeChange) onThemeChange(next)
  })

  sync()
  button.syncThemeButton = sync
  return button
}
