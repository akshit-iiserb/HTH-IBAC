/**
 * Team realtime contract (supabase/README.md 9, T11/T12).
 *
 * One channel per team, `team:<team_id>`, with four `postgres_changes`
 * bindings. RLS already scopes the stream to the team's own rows, so the
 * bindings only narrow by `team_id` (and `id` for the team row itself).
 *
 * Events are hints, never state: a subscriber refetches through the game RPCs
 * (`get_team_state`, `get_section_content`) and re-renders from that payload.
 * That keeps unlocks, visibility and accepted answers server-side.
 *
 * The Supabase and mock adapters both go through `subscribeTeam` here, so the
 * channel name, bindings and event shape cannot drift apart.
 */

/** Normalized connection states handed to screens. */
export const TEAM_REALTIME_STATUS = Object.freeze({
  connected: 'connected',
  error: 'error',
  unavailable: 'unavailable',
})

/** Screen-level meaning of each table binding. */
export const TEAM_EVENT_TYPES = Object.freeze({
  sectionUnlock: 'section_unlock',
  progress: 'progress',
  submission: 'submission',
  team: 'team',
})

/**
 * @param {string} teamId
 * @returns {string} the channel name from the T11 contract
 */
export function teamChannelName(teamId) {
  return `team:${teamId}`
}

/**
 * The four postgres_changes bindings for one team channel.
 * `progress` INSERT is deliberately absent: reading content creates progress
 * rows, so subscribing to INSERT would echo the screen's own reads.
 *
 * @param {string} teamId
 * @returns {Array<{type: string, table: string, event: 'INSERT'|'UPDATE', filter: string}>}
 */
export function teamBindings(teamId) {
  const id = String(teamId ?? '')
  if (!id) return []
  return [
    {
      type: TEAM_EVENT_TYPES.sectionUnlock,
      table: 'section_unlocks',
      event: 'INSERT',
      filter: `team_id=eq.${id}`,
    },
    {
      type: TEAM_EVENT_TYPES.progress,
      table: 'progress',
      event: 'UPDATE',
      filter: `team_id=eq.${id}`,
    },
    {
      type: TEAM_EVENT_TYPES.submission,
      table: 'submissions',
      event: 'UPDATE',
      filter: `team_id=eq.${id}`,
    },
    {
      type: TEAM_EVENT_TYPES.team,
      table: 'teams',
      event: 'UPDATE',
      filter: `id=eq.${id}`,
    },
  ]
}

const EVENT_TYPE_BY_TABLE_EVENT = Object.freeze({
  'section_unlocks:INSERT': TEAM_EVENT_TYPES.sectionUnlock,
  'progress:UPDATE': TEAM_EVENT_TYPES.progress,
  'submissions:UPDATE': TEAM_EVENT_TYPES.submission,
  'teams:UPDATE': TEAM_EVENT_TYPES.team,
})

/**
 * Reduce a postgres_changes payload to the hint a screen needs.
 * @param {{table?: string, eventType?: string, new?: object, old?: object}} payload
 * @returns {{type: string, table: string, eventType: string, row: object|null, old: object|null}|null}
 */
export function toTeamEvent(payload) {
  const type = EVENT_TYPE_BY_TABLE_EVENT[`${payload?.table}:${payload?.eventType}`]
  if (!type) return null
  return {
    type,
    table: payload.table,
    eventType: payload.eventType,
    row: payload.new ?? null,
    old: payload.old ?? null,
  }
}

/**
 * Subscribe to one team channel through an adapter transport.
 *
 * A transport implements one method:
 *   subscribe({ teamId, channel, bindings, onEvent, onStatus }) -> unsubscribe
 *
 * @param {{subscribe?: Function}} transport
 * @param {string} teamId
 * @param {{onEvent?: (event: object) => void, onStatus?: (status: string) => void}} [handlers]
 * @returns {() => void} unsubscribe; removes the channel exactly once
 */
export function subscribeTeam(transport, teamId, { onEvent, onStatus } = {}) {
  if (!teamId || typeof transport?.subscribe !== 'function') {
    onStatus?.(TEAM_REALTIME_STATUS.unavailable)
    return () => {}
  }

  let active = true
  let unsubscribe
  try {
    unsubscribe = transport.subscribe({
      teamId,
      channel: teamChannelName(teamId),
      bindings: teamBindings(teamId),
      onEvent: (payload) => {
        if (!active) return
        const event = toTeamEvent(payload)
        if (event) onEvent?.(event)
      },
      onStatus: (status) => {
        if (active) onStatus?.(status)
      },
    })
  } catch {
    // A transport that cannot even open a channel is the same as none:
    // screens fall back to plain refetches.
    onStatus?.(TEAM_REALTIME_STATUS.unavailable)
    return () => {}
  }

  return () => {
    if (!active) return
    active = false
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

/*
 * Admin realtime (Phase C) reuses this transport shape with the T11 channels:
 *   admin:overview   teams, progress, submissions, section_unlocks ('*')
 *   admin:feed       submissions INSERT/UPDATE
 *   admin:team:<id>  progress, section_unlocks, submissions by team_id;
 *                    teams by id=eq.<team_id>
 * No admin screen is wired in T12; `realtime.subscribeAdmin` stays the
 * interface placeholder until the Phase C screens consume it.
 */
