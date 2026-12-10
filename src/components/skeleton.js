/**
 * Loading placeholder: a stack of shimmering lines or one block.
 * @param {object} options
 * @param {number} [options.lines]
 * @param {string} [options.label] announced to assistive tech
 * @param {'text'|'block'} [options.variant]
 * @returns {HTMLDivElement}
 */
export function createSkeleton({ lines = 3, label = 'Loading', variant = 'text' } = {}) {
  const root = document.createElement('div')
  root.className = `skeleton skeleton--${variant}`
  root.setAttribute('role', 'status')
  root.setAttribute('aria-label', label)

  if (variant === 'block') {
    const block = document.createElement('span')
    block.className = 'skeleton__block'
    root.append(block)
    return root
  }

  for (let index = 0; index < lines; index += 1) {
    const line = document.createElement('span')
    line.className = 'skeleton__line'
    if (lines > 1 && index === lines - 1) line.classList.add('skeleton__line--short')
    root.append(line)
  }
  return root
}
