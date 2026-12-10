import { game } from '../lib/api/index.js'

/**
 * Contestant heartbeat loop (V1 finding: `heartbeat()` existed server-side
 * but nothing called it, so Supabase-mode `last_seen_at` stayed null and
 * the admin overview's active-team count / session state were always 0 /
 * offline). Beats immediately, then every minute while the tab is visible,
 * and once more when the tab becomes visible again. Fire-and-forget:
 * failures never surface on the contestant screen.
 *
 * @param {number} [intervalMs]
 * @returns {() => void} stop function (clear interval + listener)
 */
export function startHeartbeat(intervalMs = 60_000) {
  let stopped = false

  const beat = () => {
    if (stopped || document.hidden) return
    try {
      const attempt = game.heartbeat()
      if (attempt && typeof attempt.catch === 'function') attempt.catch(() => {})
    } catch {
      // Heartbeat is best-effort presence only.
    }
  }

  const onVisibilityChange = () => {
    if (!document.hidden) beat()
  }

  beat()
  const timer = setInterval(beat, intervalMs)
  document.addEventListener('visibilitychange', onVisibilityChange)

  return () => {
    stopped = true
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
}
