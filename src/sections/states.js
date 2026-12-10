import {
  createButton,
  createIcon,
  createPanel,
  createSkeleton,
} from '../components/index.js'

/**
 * Shared data-screen states (DESIGN.md 9): loading, empty, error and locked.
 * Every screen that reads from the adapter renders one of these while it has
 * no content to show.
 */

/** Bordered skeleton block with an announced loading label. */
export function createLoadingState({ title = 'Acquiring signal', label = 'Acquiring signal' } = {}) {
  return createPanel({
    eyebrow: 'Loading',
    title,
    children: [
      createSkeleton({ lines: 3, label }),
      createSkeleton({ variant: 'block', label }),
    ],
  })
}

/**
 * Error panel with an optional retry action.
 * @param {{message?: string, title?: string, onRetry?: (() => void)|null, retryLabel?: string}} [options]
 */
export function createErrorState({
  message = 'Signal lost. Check your connection and retry.',
  title = 'Signal lost',
  onRetry = null,
  retryLabel = 'Retry',
} = {}) {
  return createPanel({
    eyebrow: 'Error',
    title,
    variant: 'error',
    children: [message],
    actions: onRetry
      ? [createButton({ label: retryLabel, variant: 'ghost', onClick: onRetry })]
      : [],
  })
}

/**
 * Empty or completed state: icon, one serif line, one optional action.
 * @param {{title?: string, message?: string, icon?: string|null, tone?: 'neutral'|'solved', action?: Node|null}} [options]
 */
export function createEmptyState({
  title = 'Nothing here yet',
  message = '',
  icon = null,
  tone = 'neutral',
  action = null,
} = {}) {
  const body = document.createElement('div')
  body.className = `state state--${tone}`
  if (icon) body.append(createIcon(icon, { size: 24 }))
  if (message) {
    const copy = document.createElement('p')
    copy.className = 'state__copy'
    copy.textContent = message
    body.append(copy)
  }
  if (action) body.append(action)
  return createPanel({ eyebrow: tone === 'solved' ? 'Complete' : 'State', title, children: [body] })
}

/**
 * Locked-section state with the unlock explanation and a way back.
 * @param {{message?: string, backHref?: string, backLabel?: string}} [options]
 */
export function createLockedState({
  message = 'This section is locked. Solve the previous section to unlock it.',
  backHref = '/',
  backLabel = 'Back to menu',
} = {}) {
  const body = document.createElement('div')
  body.className = 'state state--locked'
  body.append(createIcon('lock', { size: 24 }))
  const copy = document.createElement('p')
  copy.className = 'state__copy'
  copy.textContent = message
  const back = document.createElement('a')
  back.className = 'btn btn--ghost'
  back.href = backHref
  back.dataset.link = ''
  back.textContent = backLabel
  body.append(copy, back)
  return createPanel({ eyebrow: 'Locked', title: 'Section locked', children: [body] })
}
