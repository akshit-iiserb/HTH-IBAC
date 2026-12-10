/**
 * Skeleton loading blocks: bordered surface panels whose lines pulse
 * subtly. Purely decorative (aria-hidden) with a screen-reader
 * "Loading" note; the pulse stops under reduced motion.
 */

const DEFAULT_WIDTHS = ['100%', '85%', '60%']

export function createSkeleton({
  lines = 3,
  count = 1,
  widths,
  label = 'Loading',
  className = '',
} = {}) {
  const root = document.createElement('div')
  root.setAttribute('class', `hth-skeleton-root${className ? ` ${className}` : ''}`)

  // Decorative blocks are hidden from AT; the status note must live
  // OUTSIDE that aria-hidden subtree or screen readers never hear it.
  const blocks = document.createElement('div')
  blocks.setAttribute('aria-hidden', 'true')
  blocks.setAttribute('class', 'hth-skeleton-blocks')

  const widthsList = Array.isArray(widths) && widths.length ? widths : DEFAULT_WIDTHS

  for (let blockIndex = 0; blockIndex < count; blockIndex += 1) {
    const block = document.createElement('div')
    block.setAttribute('class', 'hth-skeleton')
    for (let lineIndex = 0; lineIndex < lines; lineIndex += 1) {
      const line = document.createElement('div')
      line.setAttribute('class', 'hth-skeleton__line')
      line.style.width = widthsList[lineIndex % widthsList.length]
      block.append(line)
    }
    blocks.append(block)
  }
  root.append(blocks)

  const note = document.createElement('span')
  note.setAttribute('class', 'sr-only')
  note.setAttribute('role', 'status')
  note.textContent = label
  root.append(note)

  return root
}

export const createSkeletonBlock = createSkeleton
