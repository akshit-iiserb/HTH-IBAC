/**
 * Status badge: mono micro uppercase with border, icon + text (never
 * color alone). Tones map onto theme tokens:
 * open/pending -> brand, locked -> muted, solved -> field-lit,
 * failed -> danger.
 */
import { createIcon } from './icon.js'

export const BADGE_STATUSES = ['open', 'locked', 'solved', 'pending', 'failed']

const STATUS_ALIASES = {
  danger: 'failed',
  error: 'failed',
  muted: 'locked',
  success: 'solved',
  lit: 'solved',
  brand: 'pending',
}

const STATUS_ICONS = {
  open: 'arrow-right',
  locked: 'lock',
  solved: 'check',
  pending: 'clock',
  failed: 'x',
}

const STATUS_LABELS = {
  open: 'Open',
  locked: 'Locked',
  solved: 'Solved',
  pending: 'Pending',
  failed: 'Failed',
}

export function normalizeBadgeStatus(status) {
  const aliased = STATUS_ALIASES[status] || status
  return BADGE_STATUSES.includes(aliased) ? aliased : 'open'
}

export function createBadge({
  status = 'open',
  tone,
  label,
  text,
  icon,
  showIcon = true,
  className = '',
} = {}) {
  const resolved = normalizeBadgeStatus(tone || status)
  const badge = document.createElement('span')
  badge.setAttribute('class', `hth-badge hth-badge--${resolved}${className ? ` ${className}` : ''}`)
  badge.dataset.status = resolved

  if (showIcon) {
    const iconName = icon instanceof Node ? null : (icon || STATUS_ICONS[resolved])
    badge.append(icon instanceof Node ? icon : createIcon(iconName, { size: 14, className: 'hth-badge__icon' }))
  }
  const labelNode = document.createElement('span')
  labelNode.setAttribute('class', 'hth-badge__label')
  labelNode.textContent = String(label ?? text ?? STATUS_LABELS[resolved])
  badge.append(labelNode)
  return badge
}

export const createStatusBadge = createBadge
