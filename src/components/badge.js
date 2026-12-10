export const BADGE_STATUSES = ['open', 'locked', 'solved', 'pending', 'failed', 'bonus']

/**
 * Status stamp: a shape glyph plus text, never color alone.
 * @param {object} options
 * @param {string} options.label
 * @param {'open'|'locked'|'solved'|'pending'|'failed'|'bonus'} [options.status]
 * @returns {HTMLSpanElement}
 */
export function createBadge({ label, status = 'open' } = {}) {
  if (!label) throw new Error('createBadge: a label is required')
  const badge = document.createElement('span')
  badge.className = `badge badge--${status}`
  const text = document.createElement('span')
  text.className = 'badge__label'
  text.textContent = label
  badge.append(text)
  return badge
}
