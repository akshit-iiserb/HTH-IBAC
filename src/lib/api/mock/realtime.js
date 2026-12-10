import {
  subscribeAdmin,
  subscribeTeam,
  TEAM_REALTIME_STATUS,
} from '../realtime.js'

/**
 * In-memory realtime transport for `VITE_USE_MOCKS=1`.
 *
 * It replays the same `postgres_changes` payload shape Supabase Realtime
 * sends, so screens and tests exercise one event contract in both modes:
 *   { schema, table, eventType, new, old, commit_timestamp, errors }
 *
 * Emissions (hints only — subscribers refetch through an adapter):
 *   Team channel (`emitMockTeamEvent(teamId, table, row, old)`):
 *     answer attempts / hops / pointing requests (progress UPDATE),
 *     admin reviews (submissions UPDATE, then progress UPDATE, plus a
 *     section_unlocks INSERT when the review completes a section),
 *     section unlocks (section_unlocks INSERT) and question resets
 *     (progress UPDATE, submissions UPDATE for rejected pendings).
 *   Admin channels (`emitMockAdminEvent(channel, payload)`; see below):
 *     `admin:overview` and `admin:team:<id>` receive progress /
 *     submissions / section_unlocks / teams hints for the mutations
 *     above; `admin:feed` receives submissions INSERT/UPDATE hints.
 *     Team credential resets emit a teams UPDATE hint (overview/team).
 * The mock game adapter emits after its mutations (answer, hop, pointing,
 * review); tests can emit directly with `emitMockTeamEvent` /
 * `emitMockAdminEvent`. Listeners are in-memory per page realm, exactly
 * like the rest of the mock store.
 */

const listeners = new Set()
const adminListeners = new Set()

const EVENT_TYPE_BY_TABLE = {
  section_unlocks: 'INSERT',
  progress: 'UPDATE',
  submissions: 'UPDATE',
  teams: 'UPDATE',
}

function postgresPayload(table, eventType, row = {}, old = {}) {
  return {
    schema: 'public',
    table,
    eventType,
    new: row,
    old,
    commit_timestamp: new Date().toISOString(),
    errors: null,
  }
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
  // Row-filtered delivery (mirrors the realtime bindings): a row carrying
  // another team's id must never reach this team's subscribers (V3 defect 8).
  const rowTeamId = row?.team_id ?? row?.teamId ?? null
  if (rowTeamId != null && String(rowTeamId) !== String(teamId)) return false

  const payload = postgresPayload(table, eventType, row, old)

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

/** True when a row satisfies one binding's `column=eq.value` filter (if any). */
function rowMatchesFilter(binding, row) {
  if (!binding?.filter) return true
  const match = /^([^=]+)=eq\.(.*)$/.exec(String(binding.filter))
  if (!match) return true
  const [, column, value] = match
  // A hint row that carries the filtered column must match it; a row
  // without the column (locked-section DELETE carries only the PK) is
  // not filtered out here — the channel scope already narrowed it.
  if (row == null || !(column in Object(row))) return true
  return String(row[column]) === value
}

/**
 * Normalize the flexible `emitMockAdminEvent` arguments to a payload:
 *   emitMockAdminEvent(channel, { table, eventType, new|row, old })
 *   emitMockAdminEvent(channel, table, row?, old?, eventType?)
 * The object form is the documented one; the positional form mirrors
 * `emitMockTeamEvent` for call-site convenience.
 */
function adminPayloadFromArgs(eventOrTable, row, old, eventTypeArg) {
  if (typeof eventOrTable === 'string') {
    const table = eventOrTable
    const eventType =
      eventTypeArg ??
      (table === 'section_unlocks' ? 'INSERT' : table === 'submissions' ? 'UPDATE' : 'UPDATE')
    return postgresPayload(table, eventType, row ?? {}, old ?? {})
  }
  const event = eventOrTable ?? {}
  const table = event.table
  const eventType = event.eventType ?? event.event_type ?? event.type
  if (!table || !eventType) return null
  return postgresPayload(table, eventType, event.new ?? event.row ?? {}, event.old ?? {})
}

/**
 * Emit one postgres_changes payload to every subscriber of one admin
 * channel whose bindings match the table/event/filter.
 * @param {string} channel `admin:overview` | `admin:feed` | `admin:team:<id>`
 * @param {object|string} event `{ table, eventType, new|row, old }` payload,
 *   or a table name (positional form, see above)
 * @param {object} [row] positional form only: the `new` row
 * @param {object} [old] positional form only: the `old` row
 * @param {string} [eventType] positional form only: INSERT/UPDATE/DELETE
 * @returns {boolean} whether at least one subscriber received it
 */
export function emitMockAdminEvent(channel, event, row = {}, old = {}, eventType) {
  const payload = adminPayloadFromArgs(event, row, old, eventType)
  if (!channel || !payload) return false

  let delivered = 0
  for (const listener of [...adminListeners]) {
    if (listener.channel !== channel) continue
    const bound = listener.bindings.some(
      (binding) =>
        binding.table === payload.table &&
        (binding.event === '*' || binding.event === payload.eventType) &&
        rowMatchesFilter(binding, payload.new),
    )
    if (!bound) continue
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

const mockAdminTransport = {
  subscribe({ channel, bindings, onEvent, onStatus }) {
    const listener = { channel, bindings, onEvent }
    adminListeners.add(listener)
    onStatus?.(TEAM_REALTIME_STATUS.connected)
    return () => {
      adminListeners.delete(listener)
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

  /**
   * @param {string} channel `admin:overview` | `admin:feed` | `admin:team:<id>`
   * @param {{onEvent?: Function, onStatus?: Function}} [handlers]
   * @returns {() => void} unsubscribe
   */
  subscribeAdmin(channel, handlers) {
    return subscribeAdmin(mockAdminTransport, channel, handlers)
  },
}

/** Test/dev helper: drop every mock subscriber (team and admin). */
export function resetMockRealtime() {
  listeners.clear()
  adminListeners.clear()
}

const MOCK_STORAGE_KEYS = new Set([
  'hth.mock.content',
  'hth.mock.gameState',
  'hth.mock.teams',
])

try {
  globalThis.window?.addEventListener?.('storage', (event) => {
    if (!event?.key || !MOCK_STORAGE_KEYS.has(event.key)) return
    for (const listener of [...listeners]) {
      emitMockTeamEvent(listener.teamId, 'progress', { team_id: listener.teamId })
    }
    const adminPayload = postgresPayload('submissions', 'UPDATE', {})
    for (const listener of [...adminListeners]) {
      if (listener.bindings.some((b) => b.table === 'submissions' || b.table === 'progress' || b.table === 'teams')) {
        listener.onEvent(adminPayload)
      }
    }
  })
} catch { /* no window (tests/node) */ }
