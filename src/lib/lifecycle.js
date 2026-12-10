/**
 * One active cleanup per mounted screen root.
 *
 * Screens register their teardown (subscriptions, timers) here. A later mount
 * on the same root takes ownership and disposes the previous one first, and
 * the router's older cleanup still disposes whatever is current - so a
 * subscription can never outlive its route or be duplicated by an in-place
 * re-render.
 */

const cleanups = new WeakMap()

/**
 * @param {HTMLElement} root
 * @param {() => void} cleanup
 */
export function registerCleanup(root, cleanup) {
  cleanups.get(root)?.()
  cleanups.set(root, cleanup)
}

/**
 * Run and forget the current cleanup for `root`.
 * @param {HTMLElement} root
 */
export function disposeCleanup(root) {
  const cleanup = cleanups.get(root)
  if (!cleanup) return
  cleanups.delete(root)
  cleanup()
}
