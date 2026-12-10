import { subscribeTeam, TEAM_REALTIME_STATUS } from '../realtime.js'

/**
 * In-memory realtime transport for `VITE_USE_MOCKS=1`.
 *
 * It replays the same `postgres_changes` payload shape Supabase Realtime
 * sends, so screens and tests exercise one event contract in both modes:
 *   { schema, table, eventType, new, old, commit_timestamp, errors }
 *
 * The mock game adapter emits after its mutations (answer, hop, pointing,
 * review); tests can emit directly with `emitMockTeamEvent`.
 */

const listeners = new Set()

const EVENT_TYPE_BY_TABLE = {
  section_unlocks: 'INSERT',
  progress: 'UPDATE',
  submissions: 'UPDATE',
  teams: 'UPDATE',
}

/**
 * Emit one postgres_changes payload to every team subscriber bound to it.
 * @param {string} teamId
 * @param {'section_unlocks'|'progress'|'submissions'|'teams'} table
 * @param {object} [row] the `new` row
 * @param {object} [old] the `old` row
 * @returns {boolean} whether at least one subscriber received it
 */
export function emitMockTeamEvent(teamId, table, row = {}, old = {}) {
  const eventType = EVENT_TYPE_BY_TABLE[table]
  if (!teamId || !eventType) return false

  const payload = {
    schema: 'public',
    table,
    eventType,
    new: row,
    old,
    commit_timestamp: new Date().toISOString(),
    errors: null,
  }

  let delivered = 0
  for (const listener of [...listeners]) {
    if (listener.teamId !== teamId) continue
    if (!listener.bindings.some((binding) => binding.table === table && binding.event === eventType)) {
      continue
    }
    listener.onEvent(payload)
    delivered += 1
  }
  return delivered > 0
}

const mockTransport = {
  subscribe({ teamId, bindings, onEvent, onStatus }) {
    const listener = { teamId, bindings, onEvent }
    listeners.add(listener)
    onStatus?.(TEAM_REALTIME_STATUS.connected)
    return () => {
      listeners.delete(listener)
    }
  },
}

export const mockRealtime = {
  /**
   * @param {string} teamId
   * @param {{onEvent?: Function, onStatus?: Function}} [handlers]
   * @returns {() => void} unsubscribe
   */
  subscribeTeam(teamId, handlers) {
    return subscribeTeam(mockTransport, teamId, handlers)
  },
}

/** Test/dev helper: drop every mock subscriber. */
export function resetMockRealtime() {
  listeners.clear()
}
