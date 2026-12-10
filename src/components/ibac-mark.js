import markUrl from '../assets/ibac-mark.png'

/**
 * The IBAC club mark: white pixel lettering on an opaque black square.
 * On dark surfaces it is screen-blended so the black field disappears.
 * @param {{ size?: number }} [options] rendered size in px (minimum 24)
 * @returns {HTMLImageElement}
 */
export function createIbacMark({ size = 24 } = {}) {
  const img = document.createElement('img')
  img.src = markUrl
  img.alt = 'IBAC'
  img.className = 'ibac-mark'
  img.width = size
  img.height = size
  img.style.setProperty('--ibac-size', `${size}px`)
  return img
}
