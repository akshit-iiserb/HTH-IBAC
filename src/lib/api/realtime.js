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

/* ------------------------------------------------------------------ */
/* Admin realtime (RF12, T11 channel/filter contract)                  */
/* ------------------------------------------------------------------ */

/** Normalized connection states for admin screens (same vocabulary). */
export const ADMIN_REALTIME_STATUS = TEAM_REALTIME_STATUS

/** Screen-level meaning of each admin table binding (same vocabulary). */
export const ADMIN_EVENT_TYPES = TEAM_EVENT_TYPES

/** Channel names from the T11 contract (supabase/README.md 9). */
export const ADMIN_OVERVIEW_CHANNEL = 'admin:overview'
export const ADMIN_FEED_CHANNEL = 'admin:feed'

/**
 * @param {string} teamId
 * @returns {string} `admin:team:<team_id>`
 */
export function adminTeamChannelName(teamId) {
  return `admin:team:${teamId ?? ''}`
}

/** Alias matching the team-channel helper's naming shape. */
export const adminTeamChannel = adminTeamChannelName

const ADMIN_TYPE_BY_TABLE = Object.freeze({
  section_unlocks: TEAM_EVENT_TYPES.sectionUnlock,
  progress: TEAM_EVENT_TYPES.progress,
  submissions: TEAM_EVENT_TYPES.submission,
  teams: TEAM_EVENT_TYPES.team,
})

/**
 * `admin:overview` bindings: all four realtime tables, every event,
 * unfiltered (RLS scopes the admin stream to all rows anyway). The teams
 * list reuses this channel as its unfiltered teams/progress watch — the
 * T11 contract has no separate `admin:teams` channel.
 * @returns {Array<{type: string, table: string, event: string, filter: undefined}>}
 */
export function adminOverviewBindings() {
  return [
    { type: TEAM_EVENT_TYPES.team, table: 'teams', event: '*', filter: undefined },
    { type: TEAM_EVENT_TYPES.progress, table: 'progress', event: '*', filter: undefined },
    { type: TEAM_EVENT_TYPES.submission, table: 'submissions', event: '*', filter: undefined },
    {
      type: TEAM_EVENT_TYPES.sectionUnlock,
      table: 'section_unlocks',
      event: '*',
      filter: undefined,
    },
  ]
}

/**
 * `admin:feed` bindings: pending-queue changes only.
 * @returns {Array<{type: string, table: string, event: string, filter: undefined}>}
 */
export function adminFeedBindings() {
  return [
    { type: TEAM_EVENT_TYPES.submission, table: 'submissions', event: 'INSERT', filter: undefined },
    { type: TEAM_EVENT_TYPES.submission, table: 'submissions', event: 'UPDATE', filter: undefined },
  ]
}

/**
 * `admin:team:<team_id>` bindings: every event for that team's
 * progress / submissions / section_unlocks rows, plus its `teams` row.
 * @param {string} teamId
 * @returns {Array<{type: string, table: string, event: string, filter: string}>}
 */
export function adminTeamBindings(teamId) {
  const id = String(teamId ?? '')
  if (!id) return []
  return [
    {
      type: TEAM_EVENT_TYPES.progress,
      table: 'progress',
      event: '*',
      filter: `team_id=eq.${id}`,
    },
    {
      type: TEAM_EVENT_TYPES.sectionUnlock,
      table: 'section_unlocks',
      event: '*',
      filter: `team_id=eq.${id}`,
    },
    {
      type: TEAM_EVENT_TYPES.submission,
      table: 'submissions',
      event: '*',
      filter: `team_id=eq.${id}`,
    },
    { type: TEAM_EVENT_TYPES.team, table: 'teams', event: '*', filter: `id=eq.${id}` },
  ]
}

/**
 * Bindings for one admin channel name. Unknown channels (including
 * `admin:team:` with no id) have none, which `subscribeAdmin` reports as
 * unavailable rather than guessing a scope.
 * @param {string} channel
 * @returns {Array<object>}
 */
export function adminBindingsForChannel(channel) {
  const name = String(channel ?? '')
  if (name === ADMIN_OVERVIEW_CHANNEL) return adminOverviewBindings()
  if (name === ADMIN_FEED_CHANNEL) return adminFeedBindings()
  if (name.startsWith('admin:team:')) return adminTeamBindings(name.slice('admin:team:'.length))
  return []
}

/**
 * Reduce an admin postgres_changes payload to a hint. Unlike the team
 * reducer the admin bindings use `*`, so any INSERT/UPDATE/DELETE on one
 * of the four realtime tables reduces; anything else is dropped. Only
 * table/eventType are read for routing — `row`/`old` are carried through
 * untouched for callers that want them, but screens must refetch through
 * an adapter instead of rendering payload rows (accepted answers never
 * travel on these channels, and payloads are hints, never state).
 * @param {{table?: string, eventType?: string, new?: object, old?: object}} payload
 * @returns {{type: string, table: string, eventType: string, row: object|null, old: object|null}|null}
 */
export function toAdminEvent(payload) {
  const type = ADMIN_TYPE_BY_TABLE[payload?.table]
  if (!type) return null
  if (!['INSERT', 'UPDATE', 'DELETE'].includes(payload?.eventType)) return null
  return {
    type,
    table: payload.table,
    eventType: payload.eventType,
    row: payload.new ?? null,
    old: payload.old ?? null,
  }
}

/**
 * Subscribe to one admin channel through an adapter transport.
 *
 * A transport implements one method (the same shape the team transport
 * uses, so one Supabase/mock transport serves both):
 *   subscribe({ channel, bindings, onEvent, onStatus }) -> unsubscribe
 *
 * @param {{subscribe?: Function}} transport
 * @param {string} channel `admin:overview` | `admin:feed` | `admin:team:<id>`
 * @param {{onEvent?: (event: object) => void, onStatus?: (status: string) => void}} [handlers]
 * @returns {() => void} unsubscribe; removes the channel exactly once
 */
export function subscribeAdmin(transport, channel, { onEvent, onStatus } = {}) {
  const bindings = adminBindingsForChannel(channel)
  if (!bindings.length || typeof transport?.subscribe !== 'function') {
    onStatus?.(TEAM_REALTIME_STATUS.unavailable)
    return () => {}
  }

  let active = true
  let unsubscribe
  try {
    unsubscribe = transport.subscribe({
      channel: String(channel),
      bindings,
      onEvent: (payload) => {
        if (!active) return
        const event = toAdminEvent(payload)
        if (event) onEvent?.(event)
      },
      onStatus: (status) => {
        if (active) onStatus?.(status)
      },
    })
  } catch {
    onStatus?.(TEAM_REALTIME_STATUS.unavailable)
    return () => {}
  }

  return () => {
    if (!active) return
    active = false
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

/* ------------------------------------------------------------------ */
/* Screen wiring helper (RF12)                                         */
/* ------------------------------------------------------------------ */

/** Burst window: hints arriving inside it coalesce into one refetch. */
export const REALTIME_DEBOUNCE_MS = 150

/** Default disconnected/interval fallback period for contestant screens. */
export const REALTIME_FALLBACK_MS = 30_000

/**
 * Wire a realtime subscription to a screen's silent refetch.
 *
 * - Events are hints only: each (debounced, coalesced) event calls
 *   `refetch`, which re-reads through an adapter — payload rows are never
 *   rendered directly.
 * - Fallback: a `fallbackIntervalMs` interval (+ window-focus refetch,
 *   both skipped while the document is hidden) keeps the screen fresh
 *   when the channel is down. With `fallbackWhileDisconnectedOnly` the
 *   fallback runs until the channel reports `connected` and stops again
 *   on `error`/`unavailable` (contestant screens); admin screens pass
 *   `false` so the interval always runs alongside realtime (realtime
 *   merely makes updates instant — simplest correct behaviour, and the
 *   screens' own refetch guards, e.g. an open dialog, still apply).
 *   A missing/throwing subscription is treated as `unavailable`, so the
 *   fallback runs either way.
 * - The returned dispose function cancels any pending debounced refetch,
 *   clears the fallback and unsubscribes exactly once; screens call it
 *   from their router cleanup so navigating away and back yields exactly
 *   one active subscription.
 *
 * @param {object} options
 * @param {((handlers: {onEvent: Function, onStatus: Function}) => (() => void)|void)|null} [options.subscribe]
 *   Opens the subscription; receives the internal handlers. May be
 *   null/return nothing when an adapter has no realtime (fallback only).
 * @param {() => (Promise<unknown>|unknown)} [options.refetch] silent refetch
 * @param {number} [options.debounceMs]
 * @param {number|false|null} [options.fallbackIntervalMs] `false`/`null` disables the fallback
 * @param {boolean} [options.fallbackWhileDisconnectedOnly]
 * @returns {() => void} dispose
 */
export function wireRealtimeRefetch({
  subscribe = null,
  refetch = null,
  debounceMs = REALTIME_DEBOUNCE_MS,
  fallbackIntervalMs = REALTIME_FALLBACK_MS,
  fallbackWhileDisconnectedOnly = false,
} = {}) {
  let disposed = false
  let debounceTimer = null
  let intervalId = null
  let unsubscribe = null

  const safeRefetch = () => {
    if (disposed || typeof refetch !== 'function') return
    try {
      const result = refetch()
      if (result && typeof result.catch === 'function') result.catch(() => {})
    } catch { /* refetch failures keep the last good reading on screen */ }
  }

  const schedule = () => {
    if (disposed) return
    if (debounceTimer != null) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      safeRefetch()
    }, debounceMs)
  }

  function onFocus() {
    if (disposed) return
    if (typeof document !== 'undefined' && document.hidden) return
    safeRefetch()
  }

  function startFallback() {
    if (disposed || intervalId != null || !fallbackIntervalMs) return
    intervalId = setInterval(() => {
      if (disposed) return
      if (typeof document !== 'undefined' && document.hidden) return
      safeRefetch()
    }, fallbackIntervalMs)
    try { globalThis.window?.addEventListener?.('focus', onFocus) } catch { /* no window (tests/node) */ }
  }

  function stopFallback() {
    if (intervalId != null) {
      clearInterval(intervalId)
      intervalId = null
    }
    try { globalThis.window?.removeEventListener?.('focus', onFocus) } catch { /* no window */ }
  }

  function onStatus(status) {
    if (disposed) return
    if (status === TEAM_REALTIME_STATUS.connected) {
      if (fallbackWhileDisconnectedOnly) stopFallback()
    } else if (fallbackWhileDisconnectedOnly) {
      startFallback()
    }
  }

  // Start in the fallback until a channel proves itself connected
  // (disconnected-only mode) or always (admin mode).
  startFallback()

  try {
    unsubscribe = typeof subscribe === 'function'
      ? subscribe({ onEvent: schedule, onStatus })
      : null
  } catch {
    unsubscribe = null
    onStatus(TEAM_REALTIME_STATUS.unavailable)
  }
  if (typeof unsubscribe !== 'function') {
    unsubscribe = null
    onStatus(TEAM_REALTIME_STATUS.unavailable)
  }

  return () => {
    if (disposed) return
    disposed = true
    if (debounceTimer != null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    stopFallback()
    if (typeof unsubscribe === 'function') {
      try { unsubscribe() } catch { /* channel already gone */ }
    }
    unsubscribe = null
  }
}
