import { getSupabaseClient, isSupabaseConfigured } from '../supabase.js'
import { subscribeAdmin, subscribeTeam, TEAM_REALTIME_STATUS } from './realtime.js'

/**
 * Supabase auth adapter.
 *
 * Teams are Supabase Auth users with a synthetic email
 * (`{username}@hth2027.example`); registration goes through the `register-team`
 * Edge Function and login uses `signInWithPassword`. Errors are always
 * generic: Supabase messages can reveal whether an account exists.
 */

const SYNTHETIC_EMAIL_DOMAIN = 'hth2027.example'

export const AUTH_ERRORS = {
  login: 'Could not sign in. Check your username and password and try again.',
  register: 'Registration failed. Check your details and try again.',
  logout: 'Could not sign out. Try again.',
}

/**
 * Map a team username to the hidden email Supabase Auth uses.
 * @param {string} username
 * @returns {string}
 */
export function toSyntheticEmail(username) {
  return `${String(username ?? '').trim().toLowerCase()}@${SYNTHETIC_EMAIL_DOMAIN}`
}

/**
 * Reduce a Supabase session to what the UI needs. Tokens stay in the Supabase
 * client's own persistence; screens get the identity only.
 * @param {object|null} session
 * @returns {{user: {id: string|null, username: string|null, displayName: string, email: string|null}}|null}
 */
export function normalizeSession(session) {
  const user = session?.user
  if (!user) return null

  const metadata = user.user_metadata ?? {}
  const metadataUsername =
    typeof metadata.username === 'string' ? metadata.username.trim().toLowerCase() : ''
  const username = metadataUsername || user.email?.split('@')[0] || null
  const metadataDisplayName =
    typeof metadata.display_name === 'string' ? metadata.display_name.trim() : ''
  const displayName = metadataDisplayName || username || 'Team'

  return {
    user: {
      id: user.id ?? null,
      username,
      displayName,
      email: user.email ?? null,
    },
  }
}

export const supabaseAuth = {
  /**
   * Register a team through the Edge Function, then restore the returned
   * session in the browser client.
   * @param {{joinCode?: string, teamName?: string, username?: string, password?: string}} details
   */
  async register({ joinCode, teamName, username, password } = {}) {
    const client = getSupabaseClient()
    const { data, error } = await client.functions.invoke('register-team', {
      body: {
        join_code: String(joinCode ?? '').trim(),
        username: String(username ?? '').trim().toLowerCase(),
        display_name: String(teamName ?? '').trim(),
        password,
      },
    })

    if (error || data?.error || !data?.session) throw new Error(AUTH_ERRORS.register)

    const { data: restored, error: restoreError } = await client.auth.setSession({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    })
    if (restoreError) throw new Error(AUTH_ERRORS.register)

    return normalizeSession(restored?.session ?? data.session)
  },

  /**
   * Sign in with username + password.
   * @param {{username?: string, password?: string}} credentials
   */
  async login({ username, password } = {}) {
    const client = getSupabaseClient()
    const { data, error } = await client.auth.signInWithPassword({
      email: toSyntheticEmail(username),
      password,
    })
    if (error || !data?.session) throw new Error(AUTH_ERRORS.login)
    return normalizeSession(data.session)
  },

  /** End the session. Safe when Supabase is not configured. */
  async logout() {
    if (!isSupabaseConfigured()) return
    const { error } = await getSupabaseClient().auth.signOut()
    if (error) throw new Error(AUTH_ERRORS.logout)
  },

  /**
   * Read the persisted session (restores across reloads). Returns null when
   * signed out, unconfigured or offline.
   */
  async getSession() {
    if (!isSupabaseConfigured()) return null
    try {
      const { data, error } = await getSupabaseClient().auth.getSession()
      if (error) return null
      return normalizeSession(data?.session ?? null)
    } catch {
      return null
    }
  },

  /**
   * Subscribe to Supabase auth events.
   * @param {(session: object|null, event?: string) => void} listener
   * @returns {() => void} unsubscribe
   */
  onChange(listener) {
    if (typeof listener !== 'function' || !isSupabaseConfigured()) return () => {}

    let cancelled = false
    const { data } = getSupabaseClient().auth.onAuthStateChange((event, session) => {
      // Defer: listeners may call back into the auth client, which deadlocks
      // while the callback is running inside supabase-js.
      queueMicrotask(() => {
        if (!cancelled) listener(normalizeSession(session), event)
      })
    })

    const subscription = data?.subscription
    return () => {
      cancelled = true
      subscription?.unsubscribe()
    }
  },
}

/** Generic copy: RPC errors never leak backend details to the team. */
export const GAME_ERRORS = {
  teamState: 'Could not load your hunt. Check your connection and retry.',
  sectionContent: 'Could not load this section. Check your connection and retry.',
  submitAnswer: 'Could not check your answer. Check your connection and retry.',
  completeHop: 'Could not complete this hop. Check your connection and retry.',
  requestPointing: 'Could not request a pointing check. Check your connection and retry.',
}

async function callRpc(name, args, message) {
  const { data, error } = await getSupabaseClient().rpc(name, args)
  if (error) throw new Error(message)
  return data
}

/**
 * Supabase game read adapter. The RPCs derive the team from the session JWT
 * and return the JSON shapes documented in `supabase/README.md` (T06).
 */
export const supabaseGame = {
  /** @returns {Promise<object>} `get_team_state()` payload */
  getTeamState() {
    return callRpc('get_team_state', undefined, GAME_ERRORS.teamState)
  },

  /**
   * @param {string} sectionId
   * @returns {Promise<object>} `get_section_content(uuid)` payload, including
   *   the documented `{ error: 'locked' | 'not_found' }` shapes
   */
  getSectionContent(sectionId) {
    return callRpc(
      'get_section_content',
      { p_section_id: sectionId },
      GAME_ERRORS.sectionContent,
    )
  },

  /**
   * Touch `teams.last_seen_at` for the session team (drives the admin
   * overview's active-team count and session_state). Fire-and-forget from
   * the app shell; failures are irrelevant to the contestant screen.
   * @returns {Promise<null>} `heartbeat()` is void server-side
   */
  heartbeat() {
    return callRpc('heartbeat', undefined, GAME_ERRORS.teamState)
  },

  /**
   * Submit an answer for checking or admin review.
   * @param {string} questionId
   * @param {string} answer
   * @returns {Promise<object>} `{ result, attempts_left, points_awarded, message, review_note }`
   */
  submitAnswer(questionId, answer) {
    return callRpc(
      'submit_answer',
      { p_question_id: questionId, p_answer: answer },
      GAME_ERRORS.submitAnswer,
    )
  },

  /**
   * Complete a no-answer story hop.
   * @param {string} questionId
   * @returns {Promise<object>} the answer-engine result shape
   */
  completeStoryHop(questionId) {
    return callRpc(
      'complete_story_hop',
      { p_question_id: questionId },
      GAME_ERRORS.completeHop,
    )
  },

  /**
   * Request a pointing check for a solved pointing question.
   * @param {string} questionId
   * @returns {Promise<object>} the answer-engine result shape
   */
  requestPointing(questionId) {
    return callRpc(
      'request_pointing',
      { p_question_id: questionId },
      GAME_ERRORS.requestPointing,
    )
  },
}

/**
 * Supabase Realtime transport for the T11 channel contracts (team and
 * admin share this shape: one channel, N bindings, removeChannel on
 * unsubscribe).
 *
 * Kept separate from the client factory so tests can pass a client-shaped
 * object. One channel carries its bindings; unsubscribe removes it.
 * Bindings without a filter (admin overview/feed) omit `filter` entirely.
 * @param {{channel: Function, removeChannel: Function}} client
 */
export function createSupabaseRealtimeTransport(client) {
  return {
    subscribe({ channel: topic, bindings, onEvent, onStatus }) {
      const channel = client.channel(topic)
      for (const binding of bindings) {
        channel.on(
          'postgres_changes',
          {
            event: binding.event,
            schema: 'public',
            table: binding.table,
            ...(binding.filter ? { filter: binding.filter } : {}),
          },
          onEvent,
        )
      }
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') onStatus(TEAM_REALTIME_STATUS.connected)
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          onStatus(TEAM_REALTIME_STATUS.error)
        } else onStatus(TEAM_REALTIME_STATUS.unavailable)
      })
      return () => {
        client.removeChannel(channel)
      }
    },
  }
}

/**
 * Realtime adapter. The channel name, bindings and event shape come from
 * `./realtime.js`; this only supplies the Supabase transport.
 */
export const supabaseRealtime = {
  /**
   * @param {string} teamId
   * @param {{onEvent?: Function, onStatus?: Function}} [handlers]
   * @returns {() => void} unsubscribe
   */
  subscribeTeam(teamId, handlers) {
    const transport = isSupabaseConfigured()
      ? createSupabaseRealtimeTransport(getSupabaseClient())
      : null
    return subscribeTeam(transport, teamId, handlers)
  },

  /**
   * Subscribe to one admin channel (`admin:overview`, `admin:feed` or
   * `admin:team:<id>`); channel name and bindings come from
   * `./realtime.js`, this only supplies the Supabase transport.
   * @param {string} channel
   * @param {{onEvent?: Function, onStatus?: Function}} [handlers]
   * @returns {() => void} unsubscribe
   */
  subscribeAdmin(channel, handlers) {
    const transport = isSupabaseConfigured()
      ? createSupabaseRealtimeTransport(getSupabaseClient())
      : null
    return subscribeAdmin(transport, channel, handlers)
  },
}

/** Generic copy: admin failures never leak backend details either. */
export const ADMIN_ERRORS = {
  login: 'Admin sign-in failed. Check your access key and try again.',
  logout: 'Could not sign out. Try again.',
  overview: 'Could not load the overview. Check your connection and retry.',
  feed: 'Could not load the verification feed. Check your connection and retry.',
  review: 'Could not review this submission. Refresh the feed and try again.',
  teams: 'Could not load the team list. Check your connection and retry.',
  team: 'Could not load this team. Check your connection and retry.',
  section: 'Could not change the section lock. Refresh the team and try again.',
  resetQuestion: 'Could not reset this question. Refresh the team and try again.',
  teamReset: 'Could not reset this team. Check the details and try again.',
  history: 'Could not load the history. Check your connection and retry.',
  content: 'Could not load the content. Check your connection and retry.',
  sectionSave: 'Could not save this section. Check the details and try again.',
  questionSave: 'Could not save this question. Check the details and try again.',
  storySave: 'Could not save this story page. Check the details and try again.',
  answerSave: 'Could not save this accepted answer. Check the details and try again.',
  mediaSave: 'Could not save this media. Check the details and try again.',
  config: 'Could not load game settings. Check your connection and retry.',
  configSave: 'Could not save this setting. Check the details and try again.',
  rotateJoinCode: 'Could not rotate the join code. Check the new code and try again.',
}

/** Public-safe `game_config` keys (the `admin_set_config` whitelist, T13). */
export const GAME_CONFIG_KEYS = [
  'event_name',
  'registration_open',
  'map_image_url',
  'map_width',
  'map_height',
]

/** Shortest accepted join code (adapter, screen and SQL all enforce 6). */
export const JOIN_CODE_MIN_LENGTH = 6

function configValidationError(message, field = null) {
  const error = new Error(message)
  error.field = field
  error.code = 'validation'
  return error
}

/**
 * Validate one config value against the `admin_set_config` whitelist and
 * type rules before any RPC call. Throws a readable, field-tagged error;
 * returns the value to send (strings trimmed, sizes as integers).
 */
export function validateConfigValue(key, value) {
  const name = String(key ?? '').trim()
  if (!GAME_CONFIG_KEYS.includes(name)) {
    throw configValidationError('That setting cannot be changed here.', name || 'key')
  }
  if (value == null) {
    throw configValidationError('Give this setting a value.', name)
  }
  if (name === 'registration_open') {
    if (typeof value !== 'boolean') {
      throw configValidationError('Registration can only be on or off.', name)
    }
    return value
  }
  if (name === 'map_width' || name === 'map_height') {
    const number =
      typeof value === 'number'
        ? value
        : typeof value === 'string' && /^\d+$/.test(value.trim())
          ? Number(value.trim())
          : NaN
    const label = name === 'map_width' ? 'Map width' : 'Map height'
    if (!Number.isInteger(number) || number <= 0) {
      throw configValidationError(`${label} must be a positive whole number.`, name)
    }
    return number
  }
  const text = String(value).trim()
  if (!text) {
    throw configValidationError(
      name === 'event_name' ? 'Give the event a name.' : 'Give the map an image URL.',
      name,
    )
  }
  return text
}

/**
 * Normalize `game_config` rows to the public-safe settings shape. Only the
 * whitelist keys are ever copied, so a hash row returned by an over-broad
 * read can never reach screen state. Accepts `{key, value}` rows or a flat
 * object; missing keys normalize to null.
 */
export function normalizeGameConfigRows(rows) {
  const byKey = {}
  const list = Array.isArray(rows) ? rows : rows && typeof rows === 'object' ? [rows] : []
  for (const row of list) {
    if (!row || typeof row !== 'object') continue
    if ('key' in row && 'value' in row) {
      if (GAME_CONFIG_KEYS.includes(String(row.key))) byKey[String(row.key)] = row.value
    } else {
      for (const key of GAME_CONFIG_KEYS) {
        if (key in row) byKey[key] = row[key]
      }
    }
  }
  const textOrNull = (value) => {
    if (value == null) return null
    const text = String(value).trim()
    return text ? text : null
  }
  const intOrNull = (value) => {
    if (value == null || value === '') return null
    const number = Number(value)
    return Number.isInteger(number) && number > 0 ? number : null
  }
  return {
    event_name: textOrNull(byKey.event_name),
    registration_open:
      byKey.registration_open == null ? null : byKey.registration_open === true || byKey.registration_open === 'true',
    map_image_url: textOrNull(byKey.map_image_url),
    map_width: intOrNull(byKey.map_width),
    map_height: intOrNull(byKey.map_height),
  }
}

/** Columns the admin feed reads from `pending_submissions_view`. */
const FEED_COLUMNS =
  'submission_id, team_id, display_name, question_id, question_title, kind, answer_text, check_source, created_at'

/** Columns the team list and detail header read from `team_progress_view`. */
const TEAM_PROGRESS_COLUMNS =
  'team_id, username, display_name, current_section, solved_count, attempts_used, total_points, last_seen_at'

/** Columns the history screen reads from `admin_actions`. */
const HISTORY_COLUMNS = 'id, admin_id, action, target_type, target_id, details, created_at'

/**
 * Normalize one `admin_actions` row to the history contract. `details`
 * always arrives as an object (or null); anything else is dropped to {}
 * so the screen never has to guess. Sensitive keys are not stripped
 * here — the screen renders details through an allowlist (RF17) — but
 * the SQL writers never put secrets in `details` in the first place.
 * @param {object} row
 * @returns {{id: string|null, admin_id: string|null, action: string,
 *   target_type: string|null, target_id: string|null, details: object,
 *   created_at: string|null}}
 */
export function normalizeAdminActionRow(row) {
  const details =
    row?.details && typeof row.details === 'object' && !Array.isArray(row.details)
      ? row.details
      : {}
  return {
    id: row?.id ?? null,
    admin_id: row?.admin_id ?? null,
    action: row?.action == null ? '' : String(row.action),
    target_type: row?.target_type ?? null,
    target_id: row?.target_id ?? null,
    details,
    created_at: row?.created_at ?? null,
  }
}

/**
 * A bare `YYYY-MM-DD` day bound expands to the start (or, for `to`, the
 * end) of that day in UTC, matching the mock adapter's bound handling;
 * full timestamps pass through unchanged for the PostgREST predicate.
 */
export function historyDateBound(value, endOfDay = false) {
  if (value == null || value === '') return null
  const text = String(value)
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return endOfDay ? `${text}T23:59:59.999Z` : `${text}T00:00:00.000Z`
  }
  return text
}

function toNumber(value) {
  return Number(value ?? 0)
}

/**
 * Session state a browser admin can infer from `last_seen_at`. The admin
 * client cannot read `auth.sessions`, so this is a heartbeat-derived
 * estimate only: active within 5 minutes, idle within 24 hours, offline
 * after that (or never seen). Mirrors the mock adapter.
 */
export function sessionStateFromLastSeen(lastSeenAt, now = Date.now()) {
  const then = Date.parse(lastSeenAt ?? '')
  if (!Number.isFinite(then)) return 'offline'
  const age = Math.max(0, now - then)
  if (age <= 5 * 60_000) return 'active'
  if (age <= 24 * 60 * 60_000) return 'idle'
  return 'offline'
}

/** Keep view counts numeric; Postgres bigint arrives as a string in JSON. */
function normalizeTeamProgressRow(row) {
  return {
    team_id: row.team_id,
    username: row.username,
    display_name: row.display_name,
    current_section: row.current_section ?? null,
    solved_count: toNumber(row.solved_count),
    attempts_used: toNumber(row.attempts_used),
    total_points: toNumber(row.total_points),
    last_seen_at: row.last_seen_at ?? null,
    session_state: sessionStateFromLastSeen(row.last_seen_at),
  }
}

/**
 * Accept both call shapes for credential resets: the interface form
 * `resetTeamCredentials({ teamId, newPassword, revokeSessions })` and the
 * positional prior-art form `resetTeamCredentials(teamId, options)`.
 */
export function normalizeTeamResetArgs(teamIdOrOptions, options = {}) {
  if (teamIdOrOptions && typeof teamIdOrOptions === 'object') {
    const source = teamIdOrOptions
    return {
      teamId: String(source.teamId ?? source.team_id ?? ''),
      newPassword: source.newPassword ?? source.new_password ?? null,
      revokeSessions: Boolean(source.revokeSessions ?? source.revoke_sessions ?? false),
    }
  }
  const source = options ?? {}
  return {
    teamId: String(teamIdOrOptions ?? ''),
    newPassword: source.newPassword ?? source.new_password ?? null,
    revokeSessions: Boolean(source.revokeSessions ?? source.revoke_sessions ?? false),
  }
}

/**
 * Keep only a session that carries the admin claim the RLS policies read.
 * @param {object|null} session raw Supabase session
 * @returns {object|null} normalized session with `user.isAdmin`
 */
export function normalizeAdminSession(session) {
  const normalized = normalizeSession(session)
  if (!normalized) return null
  if (session?.user?.app_metadata?.is_admin !== true) return null
  return { user: { ...normalized.user, isAdmin: true } }
}

/* ------------------------------------------------------------------ */
/* Content editor (T19): sections + questions                          */
/*                                                                     */
/* Direct table access under admin RLS (T18): the server triggers      */
/* validate activation and write the audit rows, so this adapter only */
/* maps rows, adds derived flags the editor needs (question counts,     */
/* `has_accepted_answers` — counted from `accepted_answers.question_id`*/
/* only, the alias text is never selected), and translates Postgres    */
/* errors into readable inline copy. Raw backend messages never reach  */
/* the screen: `mapContentError` matches the T18 trigger phrases and   */
/* check constraints, and everything else falls back to generic copy.  */
/* ------------------------------------------------------------------ */

/** Columns the content editor reads/writes on `sections`. */
const SECTION_COLUMNS =
  'id, slug, title, intro_md, sort_order, progression, is_active, created_at, updated_at'

/** Columns the content editor reads/writes on `questions`. */
const QUESTION_COLUMNS =
  'id, section_id, parent_id, sort_order, title, prompt_md, points, max_attempts, check_mode, requires_answer, has_pointing_task, pointing_bonus, solution_meta, map_x, map_y, map_label, is_active, created_at, updated_at'

/** Columns the content editor reads/writes on `story_pages` (T20). */
const STORY_PAGE_COLUMNS = 'id, question_id, sort_order, title, body_md, created_at, updated_at'

/** Columns the content editor reads/writes on `media` (T20). */
const MEDIA_COLUMNS = 'id, question_id, story_page_id, url, alt, sort_order, created_at'

/** Columns the admin answers surface reads on `accepted_answers` (T20). */
const ACCEPTED_ANSWER_COLUMNS = 'id, question_id, answer, created_at'

export const MEDIA_ALT_REQUIRED_MESSAGE =
  'Alt text is required. Describe the image for teams who cannot see it.'
export const MEDIA_OWNER_MESSAGE =
  'Choose exactly one owner for this media: a question or a story page.'
export const LAST_ACCEPTED_ANSWER_MESSAGE =
  'Add a replacement accepted answer first, or deactivate this question before removing its last accepted answer.'

const SECTION_COUNT_KEYS = [
  'question_count',
  'active_question_count',
  'main_question_count',
  'active_main_count',
]

const QUESTION_META_KEYS = [
  'has_accepted_answers',
  'accepted_answer_count',
  'child_count',
  'active_child_count',
]

/** Normalize one `sections` row to the editor contract (counts carried through). */
export function normalizeSectionRow(row = {}) {
  const normalized = {
    id: row?.id ?? null,
    slug: row?.slug ?? '',
    title: row?.title ?? '',
    intro_md: row?.intro_md ?? '',
    sort_order: toNumber(row?.sort_order),
    progression: row?.progression ?? 'sequential',
    is_active: row?.is_active !== false,
    created_at: row?.created_at ?? null,
    updated_at: row?.updated_at ?? null,
  }
  for (const key of SECTION_COUNT_KEYS) {
    if (key in row) normalized[key] = toNumber(row[key])
  }
  return normalized
}

/** Normalize one `questions` row to the editor contract (meta carried through). */
export function normalizeQuestionRow(row = {}) {
  const meta =
    row?.solution_meta && typeof row.solution_meta === 'object' && !Array.isArray(row.solution_meta)
      ? { ...row.solution_meta }
      : (row?.solution_meta ?? null)
  const normalized = {
    id: row?.id ?? null,
    section_id: row?.section_id ?? null,
    parent_id: row?.parent_id ?? null,
    sort_order: toNumber(row?.sort_order),
    title: row?.title ?? '',
    prompt_md: row?.prompt_md ?? '',
    points: toNumber(row?.points),
    max_attempts: row?.max_attempts == null ? null : toNumber(row.max_attempts),
    check_mode: row?.check_mode ?? 'auto',
    requires_answer: row?.requires_answer !== false,
    has_pointing_task: Boolean(row?.has_pointing_task),
    pointing_bonus: toNumber(row?.pointing_bonus),
    solution_meta: meta,
    map_x: row?.map_x == null ? null : Number(row.map_x),
    map_y: row?.map_y == null ? null : Number(row.map_y),
    map_label: row?.map_label ?? null,
    is_active: row?.is_active !== false,
    created_at: row?.created_at ?? null,
    updated_at: row?.updated_at ?? null,
  }
  for (const key of QUESTION_META_KEYS) {
    if (key in row) {
      normalized[key] = key === 'has_accepted_answers' ? Boolean(row[key]) : toNumber(row[key])
    }
  }
  return normalized
}

/** Normalize one `story_pages` row to the editor contract. */
export function normalizeStoryPageRow(row = {}) {
  return {
    id: row?.id ?? null,
    question_id: row?.question_id ?? null,
    sort_order: toNumber(row?.sort_order),
    title: row?.title ?? '',
    body_md: row?.body_md ?? '',
    created_at: row?.created_at ?? null,
    updated_at: row?.updated_at ?? null,
  }
}

/** Normalize one `media` row to the editor contract. */
export function normalizeMediaRow(row = {}) {
  const normalized = {
    id: row?.id ?? null,
    question_id: row?.question_id ?? null,
    story_page_id: row?.story_page_id ?? null,
    url: row?.url ?? '',
    alt: row?.alt ?? '',
    sort_order: toNumber(row?.sort_order),
    created_at: row?.created_at ?? null,
  }
  if (row?.path) normalized.path = row.path
  if (row?.storage_path) normalized.storage_path = row.storage_path
  return normalized
}

/** Normalize one `accepted_answers` row (admin surface only). */
export function normalizeAcceptedAnswerRow(row = {}) {
  return {
    id: row?.id ?? null,
    question_id: row?.question_id ?? null,
    answer: row?.answer ?? '',
    created_at: row?.created_at ?? null,
  }
}

function localContentError(message, field = null, code = 'validation') {
  const error = new Error(message)
  error.field = field
  error.code = code
  return error
}

/**
 * Translate a PostgREST/Postgres error into a readable inline error. The
 * T18 deferred-trigger messages (SQLSTATE 23514) are matched by phrase and
 * rewritten without ids or raw SQL; check/unique/FK failures name their
 * field; anything unrecognized falls back to `fallbackMessage`.
 * @param {object} error raw Supabase error
 * @param {string} [fallbackMessage]
 * @param {{notFoundMessage?: string}} [options]
 * @returns {Error} with `.code` and `.field` (null when no field applies)
 */
export function mapContentError(error, fallbackMessage = ADMIN_ERRORS.content, options = {}) {
  const raw = [error?.message, error?.details, error?.hint].filter(Boolean).join(' ')
  const code = error?.code == null ? '' : String(error.code)
  const make = (message, field = null, errCode = code) => {
    const mapped = new Error(message)
    if (errCode) mapped.code = errCode
    mapped.field = field
    mapped.cause = error
    return mapped
  }

  if (code === 'PGRST116') {
    return make(options.notFoundMessage ?? 'That content was not found. It may have been removed.', null, code)
  }
  if (/5-7 active sub-questions/.test(raw)) {
    const count = raw.match(/has (\d+)\)/)
    return make(
      count
        ? `This S3 main question needs 5-7 active sub-questions to be active (has ${count[1]}).`
        : 'This S3 main question needs 5-7 active sub-questions to be active.',
      'is_active',
    )
  }
  if (options?.lastAnswer && /no accepted answers|at least one accepted answer/.test(raw)) {
    return make(LAST_ACCEPTED_ANSWER_MESSAGE, 'answer')
  }
  if (/no accepted answers|at least one accepted answer/.test(raw)) {
    return make(
      'An auto-checked question needs at least one accepted answer before it can be active.',
      'check_mode',
    )
  }
  if (
    /media_alt_required/.test(raw) ||
    (code === '23514' && /alt/.test(raw) && /required|empty|blank/.test(raw)) ||
    (code === '23502' && /column "alt"/.test(raw))
  ) {
    return make(MEDIA_ALT_REQUIRED_MESSAGE, 'alt', code || '23514')
  }
  if (/media_one_owner|exactly one owner|num_nonnulls\(question_id, story_page_id\)/.test(raw)) {
    return make(MEDIA_OWNER_MESSAGE, 'owner', code || '23514')
  }
  if (/pointing task but|positive bonus is required/.test(raw)) {
    return make('A pointing task needs a pointing bonus greater than 0 to activate.', 'pointing_bonus')
  }
  if (/is a sub-question, not a main question/.test(raw)) {
    return make('A sub-question’s parent must be a main question in the same section.', 'parent_id')
  }
  if (/parent [0-9a-f-]+ does not exist|parent .* does not exist/.test(raw)) {
    return make('The parent question was not found.', 'parent_id')
  }
  if (/has sub-questions and cannot become one/.test(raw)) {
    return make('A question with sub-questions cannot become a sub-question itself.', 'parent_id')
  }
  if (/map_x/.test(raw) && (/between 0 and 100/.test(raw) || /map_x_check/.test(raw))) {
    return make('Map X must be between 0 and 100.', 'map_x')
  }
  if (/map_y/.test(raw) && (/between 0 and 100/.test(raw) || /map_y_check/.test(raw))) {
    return make('Map Y must be between 0 and 100.', 'map_y')
  }
  if ((code === '23505' && /slug/.test(raw)) || /sections_slug_key/.test(raw)) {
    return make('That slug is already in use. Choose a different slug.', 'slug', code || '23505')
  }
  if (/questions_points_check|points >= 0/.test(raw)) {
    return make('Points must be 0 or more.', 'points')
  }
  if (/max_attempts/.test(raw)) {
    return make('Max attempts must be above 0, or blank for unlimited.', 'max_attempts')
  }
  if (/questions_pointing_bonus_check|pointing_bonus >= 0/.test(raw)) {
    return make('The pointing bonus must be 0 or more.', 'pointing_bonus')
  }
  if (/progression/.test(raw)) {
    return make('Progression must be open or sequential.', 'progression')
  }
  if (/check_mode/.test(raw)) {
    return make('Check mode must be admin or auto.', 'check_mode')
  }
  if (code === '23503') {
    if (/parent/.test(raw)) return make('The parent question was not found.', 'parent_id', code)
    if (/story_page/.test(raw)) {
      return make('That story page was not found. It may have been removed.', 'story_page_id', code)
    }
    if (/media/.test(raw) && /question/.test(raw)) {
      return make('That question was not found. It may have been removed.', 'question_id', code)
    }
    if (/story_pages/.test(raw) || /accepted_answers/.test(raw)) {
      return make('That question was not found. It may have been removed.', 'question_id', code)
    }
    return make('Section not found for this question. Choose a section and try again.', 'section_id', code)
  }
  return make(fallbackMessage, null, code)
}

function throwContentError(error, fallbackMessage, options) {
  if (error) throw mapContentError(error, fallbackMessage, options)
}

function notFoundContentError(message) {
  return mapContentError({ code: 'PGRST116', message: 'not found' }, ADMIN_ERRORS.content, {
    notFoundMessage: message,
  })
}

function contentInputValue(input, snake, camel) {
  if (!input || typeof input !== 'object') return undefined
  if (snake in input) return input[snake]
  if (camel && camel in input) return input[camel]
  return undefined
}

function hasContentInput(input, snake, camel) {
  return contentInputValue(input, snake, camel) !== undefined
}

function dbInt(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  // Fractional values pass through untouched so DB/validation rejects them
  // readably instead of silently truncating (V3 defect 5).
  return Number.isFinite(number) ? number : value
}

function dbNumber(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : value
}

/** Editor input -> `sections` insert/patch row (only provided keys; create defaults inactive). */
export function sectionToDbRow(input = {}, { create = false } = {}) {
  const row = {}
  if (hasContentInput(input, 'slug')) row.slug = String(contentInputValue(input, 'slug') ?? '').trim()
  if (hasContentInput(input, 'title')) row.title = String(contentInputValue(input, 'title') ?? '').trim()
  if (hasContentInput(input, 'intro_md', 'introMd')) {
    const value = contentInputValue(input, 'intro_md', 'introMd')
    row.intro_md = value == null ? '' : String(value)
  }
  if (hasContentInput(input, 'sort_order', 'sortOrder')) {
    row.sort_order = dbInt(contentInputValue(input, 'sort_order', 'sortOrder'))
  }
  if (hasContentInput(input, 'progression')) {
    row.progression = String(contentInputValue(input, 'progression') ?? '')
  }
  if (hasContentInput(input, 'is_active', 'isActive')) {
    row.is_active = Boolean(contentInputValue(input, 'is_active', 'isActive'))
  } else if (create) {
    row.is_active = false
  }
  return row
}

/** Editor input -> `questions` insert/patch row (only provided keys; create defaults inactive). */
export function questionToDbRow(input = {}, { create = false } = {}) {
  const row = {}
  const pick = (snake, camel) => contentInputValue(input, snake, camel)
  if (hasContentInput(input, 'section_id', 'sectionId')) {
    const value = pick('section_id', 'sectionId')
    row.section_id = value == null || value === '' ? null : String(value)
  }
  if (hasContentInput(input, 'parent_id', 'parentId')) {
    const value = pick('parent_id', 'parentId')
    row.parent_id = value == null || value === '' ? null : String(value)
  }
  if (hasContentInput(input, 'sort_order', 'sortOrder')) {
    row.sort_order = dbInt(pick('sort_order', 'sortOrder'))
  }
  if (hasContentInput(input, 'title')) row.title = String(pick('title') ?? '').trim()
  if (hasContentInput(input, 'prompt_md', 'promptMd')) {
    const value = pick('prompt_md', 'promptMd')
    row.prompt_md = value == null ? '' : String(value)
  }
  if (hasContentInput(input, 'points')) row.points = dbInt(pick('points'))
  if (hasContentInput(input, 'max_attempts', 'maxAttempts')) {
    row.max_attempts = dbInt(pick('max_attempts', 'maxAttempts'))
  }
  if (hasContentInput(input, 'check_mode', 'checkMode')) {
    row.check_mode = String(pick('check_mode', 'checkMode') ?? '')
  }
  if (hasContentInput(input, 'requires_answer', 'requiresAnswer')) {
    row.requires_answer = Boolean(pick('requires_answer', 'requiresAnswer'))
  }
  if (hasContentInput(input, 'has_pointing_task', 'hasPointingTask')) {
    row.has_pointing_task = Boolean(pick('has_pointing_task', 'hasPointingTask'))
  }
  if (hasContentInput(input, 'pointing_bonus', 'pointingBonus')) {
    row.pointing_bonus = dbInt(pick('pointing_bonus', 'pointingBonus'))
  }
  if (hasContentInput(input, 'solution_meta', 'solutionMeta')) {
    const value = pick('solution_meta', 'solutionMeta')
    row.solution_meta =
      value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : null
  }
  if (hasContentInput(input, 'map_x', 'mapX')) row.map_x = dbNumber(pick('map_x', 'mapX'))
  if (hasContentInput(input, 'map_y', 'mapY')) row.map_y = dbNumber(pick('map_y', 'mapY'))
  if (hasContentInput(input, 'map_label', 'mapLabel')) {
    const value = pick('map_label', 'mapLabel')
    row.map_label = value == null || String(value).trim() === '' ? null : String(value)
  }
  if (hasContentInput(input, 'is_active', 'isActive')) {
    row.is_active = Boolean(pick('is_active', 'isActive'))
  }
  if (create) {
    if (!('parent_id' in row)) row.parent_id = null
    if (!('prompt_md' in row)) row.prompt_md = ''
    if (!('points' in row)) row.points = 0
    if (!('max_attempts' in row)) row.max_attempts = null
    if (!('check_mode' in row)) row.check_mode = 'auto'
    if (!('requires_answer' in row)) row.requires_answer = true
    if (!('has_pointing_task' in row)) row.has_pointing_task = false
    if (!('pointing_bonus' in row)) row.pointing_bonus = 0
    if (!('solution_meta' in row)) row.solution_meta = null
    if (!('map_x' in row)) row.map_x = null
    if (!('map_y' in row)) row.map_y = null
    if (!('map_label' in row)) row.map_label = null
    if (!('is_active' in row)) row.is_active = false
  }
  return row
}

/** Editor input -> `story_pages` insert/patch row (only provided keys). */
export function storyPageToDbRow(input = {}, { create = false } = {}) {
  const row = {}
  if (hasContentInput(input, 'question_id', 'questionId')) {
    const value = contentInputValue(input, 'question_id', 'questionId')
    row.question_id = value == null || value === '' ? null : String(value)
  }
  if (hasContentInput(input, 'sort_order', 'sortOrder')) {
    row.sort_order = dbInt(contentInputValue(input, 'sort_order', 'sortOrder'))
  }
  if (hasContentInput(input, 'title')) {
    const value = contentInputValue(input, 'title')
    row.title = value == null ? '' : String(value).trim()
  }
  if (hasContentInput(input, 'body_md', 'bodyMd')) {
    const value = contentInputValue(input, 'body_md', 'bodyMd')
    row.body_md = value == null ? '' : String(value)
  }
  if (create) {
    if (!('title' in row)) row.title = ''
    if (!('body_md' in row)) row.body_md = ''
    if (!('sort_order' in row)) row.sort_order = null
  }
  return row
}

/** 'question' | 'story_page' | 'story' | 'map' (camelCase tolerated). Mirrors the mock adapter. */
export function normalizeMediaOwnerKind(value) {
  const text = String(value ?? '').trim().toLowerCase().replace(/[-\s]/g, '_')
  if (text === 'question' || text === 'questions') return 'question'
  if (text === 'story_page' || text === 'storypage' || text === 'story' || text === 'story_pages') {
    return 'story_page'
  }
  if (text === 'map') return 'map'
  return null
}

function mediaOwnerIds(input = {}) {
  const questionRaw = contentInputValue(input, 'question_id', 'questionId')
  const storyRaw = contentInputValue(input, 'story_page_id', 'storyPageId')
  return {
    questionId: questionRaw == null || questionRaw === '' ? null : String(questionRaw),
    storyPageId: storyRaw == null || storyRaw === '' ? null : String(storyRaw),
  }
}

/** Editor input -> `media` insert/patch row (only provided keys). */
export function mediaToDbRow(input = {}, { create = false } = {}) {
  const row = {}
  if (hasContentInput(input, 'question_id', 'questionId')) {
    const value = contentInputValue(input, 'question_id', 'questionId')
    row.question_id = value == null || value === '' ? null : String(value)
  }
  if (hasContentInput(input, 'story_page_id', 'storyPageId')) {
    const value = contentInputValue(input, 'story_page_id', 'storyPageId')
    row.story_page_id = value == null || value === '' ? null : String(value)
  }
  if (hasContentInput(input, 'url')) {
    const value = contentInputValue(input, 'url')
    row.url = value == null ? '' : String(value).trim()
  }
  if (hasContentInput(input, 'alt')) {
    const value = contentInputValue(input, 'alt')
    row.alt = value == null ? '' : String(value).trim()
  }
  if (hasContentInput(input, 'sort_order', 'sortOrder')) {
    row.sort_order = dbInt(contentInputValue(input, 'sort_order', 'sortOrder'))
  }
  if (create) {
    if (!('question_id' in row)) row.question_id = null
    if (!('story_page_id' in row)) row.story_page_id = null
    if (!('sort_order' in row)) row.sort_order = null
  }
  return row
}

const MEDIA_MIME_EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/svg+xml': 'svg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
}

/** Lowercase file extension for a storage path (from the name, else the MIME type). */
export function mediaFileExtension(file) {
  const fromName = String(file?.name ?? '').match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase()
  if (fromName) return fromName
  return MEDIA_MIME_EXTENSIONS[String(file?.type ?? '').toLowerCase()] ?? 'bin'
}

function newStorageUuid() {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  } catch { /* fall through */ }
  const hex = (length) => {
    let out = ''
    for (let index = 0; index < length; index += 1) {
      out += Math.floor(Math.random() * 16).toString(16)
    }
    return out
  }
  return `${hex(8)}-${hex(4)}-4000-8000-${hex(12)}`
}

/**
 * The T18 storage path for an upload:
 * `questions/{question_id}/{uuid}.{ext}`, `story/{story_page_id}/{uuid}.{ext}`
 * or `map/{uuid}.{ext}` — a fresh UUID per file.
 */
export function mediaStoragePath(ownerKind, ownerId, file) {
  const kind = normalizeMediaOwnerKind(ownerKind)
  const ext = mediaFileExtension(file)
  const uuid = newStorageUuid()
  if (kind === 'question') return `questions/${ownerId}/${uuid}.${ext}`
  if (kind === 'story_page') return `story/${ownerId}/${uuid}.${ext}`
  return `map/${uuid}.${ext}`
}

async function nextDbSortOrder(client, table, filters = []) {
  let query = client.from(table).select('sort_order')
  for (const [field, value] of filters) query = query.eq(field, value)
  const { data, error } = await query
  throwContentError(error, ADMIN_ERRORS.content)
  const rows = Array.isArray(data) ? data : []
  return rows.length ? Math.max(...rows.map((r) => Number(r?.sort_order) || 0)) + 1 : 1
}

/** 'up' / 'down' (also -1 / 1, { direction }) -> -1 / 1, else 0. Mirrors the mock adapter. */
export function normalizeMoveDirection(direction) {
  let value = direction
  if (value && typeof value === 'object') {
    value = value.direction ?? value.delta ?? value.move
  }
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    if (text === 'up' || text === 'previous' || text === 'prev') return -1
    if (text === 'down' || text === 'next') return 1
  }
  const number = Number(value)
  if (number < 0) return -1
  if (number > 0) return 1
  return 0
}

function invalidMoveDirectionError() {
  const error = new Error('Move direction must be up or down.')
  error.field = 'direction'
  error.code = 'validation'
  return error
}

/**
 * Accepted-answer counts per question id, from `accepted_answers` selecting
 * only `question_id` — alias text is never fetched, so it can never render.
 */
async function acceptedAnswerCounts(client, questionIds) {
  const ids = [...new Set((questionIds ?? []).filter(Boolean).map(String))]
  if (!ids.length) return new Map()
  const { data, error } = await client
    .from('accepted_answers')
    .select('question_id')
    .in('question_id', ids)
  throwContentError(error, ADMIN_ERRORS.content)
  const counts = new Map()
  for (const row of Array.isArray(data) ? data : []) {
    if (row?.question_id == null) continue
    const key = String(row.question_id)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/** Add child counts (derived from a full sibling list) to normalized rows. */
function withChildCounts(rows) {
  const counts = new Map()
  for (const row of rows) {
    if (!row?.parent_id) continue
    const key = String(row.parent_id)
    const entry = counts.get(key) ?? { child_count: 0, active_child_count: 0 }
    entry.child_count += 1
    if (row.is_active !== false) entry.active_child_count += 1
    counts.set(key, entry)
  }
  return rows.map((row) => {
    const normalized = normalizeQuestionRow(row)
    const entry = counts.get(String(normalized.id)) ?? { child_count: 0, active_child_count: 0 }
    return { ...normalized, child_count: entry.child_count, active_child_count: entry.active_child_count }
  })
}

async function enrichQuestionList(client, rows) {
  if (!rows.length) return []
  const counts = await acceptedAnswerCounts(client, rows.map((row) => row.id))
  return withChildCounts(rows).map((row) => {
    const count = counts.get(String(row.id)) ?? 0
    return { ...row, has_accepted_answers: count > 0, accepted_answer_count: count }
  })
}

async function enrichSingleQuestion(client, row) {
  const counts = await acceptedAnswerCounts(client, [row.id])
  const { data, error } = await client
    .from('questions')
    .select('id, is_active')
    .eq('parent_id', row.id)
  throwContentError(error, ADMIN_ERRORS.content)
  const children = Array.isArray(data) ? data : []
  const count = counts.get(String(row.id)) ?? 0
  return {
    ...normalizeQuestionRow(row),
    has_accepted_answers: count > 0,
    accepted_answer_count: count,
    child_count: children.length,
    active_child_count: children.filter((child) => child?.is_active !== false).length,
  }
}

async function enrichSections(client, rows) {
  if (!rows.length) return []
  const ids = rows.map((row) => row.id).filter(Boolean)
  const { data, error } = await client
    .from('questions')
    .select('section_id, parent_id, is_active')
    .in('section_id', ids)
  throwContentError(error, ADMIN_ERRORS.content)
  const stats = new Map()
  for (const row of Array.isArray(data) ? data : []) {
    if (row?.section_id == null) continue
    const key = String(row.section_id)
    const entry =
      stats.get(key) ??
      { question_count: 0, active_question_count: 0, main_question_count: 0, active_main_count: 0 }
    entry.question_count += 1
    if (row.is_active !== false) entry.active_question_count += 1
    if (!row.parent_id) {
      entry.main_question_count += 1
      if (row.is_active !== false) entry.active_main_count += 1
    }
    stats.set(key, entry)
  }
  return rows.map((row) => {
    const normalized = normalizeSectionRow(row)
    const entry =
      stats.get(String(normalized.id)) ??
      { question_count: 0, active_question_count: 0, main_question_count: 0, active_main_count: 0 }
    return { ...normalized, ...entry }
  })
}

/**
 * Supabase admin adapter. The access key is exchanged by the `admin-login`
 * Edge Function; the returned session is restored locally and the key is
 * dropped - only the session persists.
 */
export const supabaseAdmin = {
  /**
   * @param {{accessKey?: string}} credentials
   * @returns {Promise<{user: object}>}
   */
  async login({ accessKey } = {}) {
    const key = String(accessKey ?? '')
    if (!key) throw new Error(ADMIN_ERRORS.login)

    const client = getSupabaseClient()
    const { data, error } = await client.functions.invoke('admin-login', {
      body: { access_key: key },
    })
    if (error || data?.error || !data?.session) throw new Error(ADMIN_ERRORS.login)

    const { data: restored, error: restoreError } = await client.auth.setSession({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    })
    if (restoreError) throw new Error(ADMIN_ERRORS.login)

    const session = normalizeAdminSession(restored?.session ?? data.session)
    if (!session) throw new Error(ADMIN_ERRORS.login)
    return session
  },

  /** End the admin session. Safe when Supabase is not configured. */
  async logout() {
    if (!isSupabaseConfigured()) return
    const { error } = await getSupabaseClient().auth.signOut()
    if (error) throw new Error(ADMIN_ERRORS.logout)
  },

  /**
   * Read the persisted session only when it belongs to the admin user.
   * @returns {Promise<{user: object}|null>}
   */
  async getSession() {
    if (!isSupabaseConfigured()) return null
    try {
      const { data, error } = await getSupabaseClient().auth.getSession()
      if (error) return null
      return normalizeAdminSession(data?.session ?? null)
    } catch {
      return null
    }
  },

  /**
   * Read the one aggregate row of `admin_overview_view` (T13 contract: the
   * view returns nothing to non-admin sessions).
   * @returns {Promise<{team_count: number, total_solves: number, pending_count: number, active_teams: number}>}
   */
  async getOverview() {
    const { data, error } = await getSupabaseClient()
      .from('admin_overview_view')
      .select('team_count, total_solves, pending_count, active_teams')
      .single()
    if (error || !data) throw new Error(ADMIN_ERRORS.overview)
    return {
      team_count: Number(data.team_count ?? 0),
      total_solves: Number(data.total_solves ?? 0),
      pending_count: Number(data.pending_count ?? 0),
      active_teams: Number(data.active_teams ?? 0),
    }
  },

  /**
   * Read the pending verification queue, oldest first. The security-invoker
   * view returns nothing to non-admin sessions (T13 contract).
   * @returns {Promise<Array<object>>}
   */
  async listPendingSubmissions() {
    const { data, error } = await getSupabaseClient()
      .from('pending_submissions_view')
      .select(FEED_COLUMNS)
      .order('created_at', { ascending: true })
    if (error) throw new Error(ADMIN_ERRORS.feed)
    return (data ?? []).map((row) => ({
      submission_id: row.submission_id,
      team_id: row.team_id,
      display_name: row.display_name,
      question_id: row.question_id,
      question_title: row.question_title,
      kind: row.kind,
      answer_text: row.answer_text ?? null,
      check_source: row.check_source ?? 'admin',
      created_at: row.created_at,
    }))
  },

  /**
   * Approve or reject a pending submission through `admin_review_submission`.
   * The RPC does the scoring, solve and pointing bookkeeping server-side.
   * @param {string} submissionId
   * @param {{decision?: 'approve'|'reject'|'approved'|'rejected', note?: string|null}} [options]
   * @returns {Promise<object>} `{ result, kind, team_id, question_id, points_awarded,
   *   progress_status, pointing_status, message }`
   */
  reviewSubmission(submissionId, { decision = 'approve', note = null } = {}) {
    return callRpc(
      'admin_review_submission',
      { p_submission_id: submissionId, p_decision: decision, p_note: note },
      ADMIN_ERRORS.review,
    )
  },

  /**
   * Roster rows from `team_progress_view` (current section, solves, attempts,
   * points and last seen), ordered by display name. Each row also carries a
   * heartbeat-derived `session_state` (see `sessionStateFromLastSeen`).
   * @returns {Promise<Array<object>>}
   */
  async listTeams() {
    const { data, error } = await getSupabaseClient()
      .from('team_progress_view')
      .select(TEAM_PROGRESS_COLUMNS)
      .order('display_name', { ascending: true })
    if (error) throw new Error(ADMIN_ERRORS.teams)
    return (data ?? []).map(normalizeTeamProgressRow)
  },

  /**
   * One team's detail: its row from `teams` and `team_progress_view` (plus
   * `team_scores` totals), its section unlocks and its progress joined with
   * the question titles. Admin RLS allows every read.
   * @param {string} teamId
   * @returns {Promise<{team: object, progress: object, sections: Array<object>, questions: Array<object>}>}
   */
  async getTeam(teamId) {
    const id = String(teamId ?? '')
    if (!id) throw new Error(ADMIN_ERRORS.team)

    const client = getSupabaseClient()
    const [teamRes, progressRes, scoresRes, sectionsRes, unlocksRes, rowsRes, pendingRes] =
      await Promise.all([
        client
          .from('teams')
          .select('id, username, display_name, is_active, last_seen_at, created_at')
          .eq('id', id)
          .maybeSingle(),
        client
          .from('team_progress_view')
          .select(TEAM_PROGRESS_COLUMNS)
          .eq('team_id', id)
          .maybeSingle(),
        client
          .from('team_scores')
          .select('team_id, display_name, solved_count, total_points')
          .eq('team_id', id)
          .maybeSingle(),
        client
          .from('sections')
          .select('id, slug, title, sort_order, is_active')
          .order('sort_order', { ascending: true }),
        client.from('section_unlocks').select('section_id, unlocked_at').eq('team_id', id),
        client
          .from('progress')
          .select(
            'question_id, status, attempts_used, points_awarded, pointing_status, solved_at, questions(title, section_id, sort_order, max_attempts, points)',
          )
          .eq('team_id', id),
        client
          .from('submissions')
          .select('question_id, kind, status')
          .eq('team_id', id)
          .eq('status', 'pending'),
      ])

    if (teamRes.error || !teamRes.data) throw new Error(ADMIN_ERRORS.team)
    if (
      progressRes.error ||
      sectionsRes.error ||
      unlocksRes.error ||
      rowsRes.error ||
      pendingRes.error
    ) {
      throw new Error(ADMIN_ERRORS.team)
    }

    const unlockMap = new Map(
      (unlocksRes.data ?? []).map((row) => [row.section_id, row.unlocked_at]),
    )
    const sectionById = new Map((sectionsRes.data ?? []).map((row) => [row.id, row]))
    const sections = (sectionsRes.data ?? [])
      .filter((section) => section.is_active !== false)
      .map((section) => ({
        id: section.id,
        slug: section.slug,
        title: section.title,
        sort_order: section.sort_order,
        unlocked: unlockMap.has(section.id),
        unlocked_at: unlockMap.get(section.id) ?? null,
      }))

    const pending = new Set(
      (pendingRes.data ?? [])
        .filter((row) => row.status === 'pending')
        .map((row) => row.question_id),
    )
    const questions = (rowsRes.data ?? [])
      .map((row) => {
        const question = Array.isArray(row.questions) ? row.questions[0] : row.questions
        const section = question?.section_id ? sectionById.get(question.section_id) : null
        return {
          question_id: row.question_id,
          title: question?.title ?? 'Unknown question',
          section_id: question?.section_id ?? null,
          section_title: section?.title ?? 'Unknown section',
          section_sort_order: section?.sort_order ?? 0,
          sort_order: question?.sort_order ?? 0,
          status: row.status,
          pending: pending.has(row.question_id),
          attempts_used: toNumber(row.attempts_used),
          max_attempts: question?.max_attempts ?? null,
          points_awarded: toNumber(row.points_awarded),
          pointing_status: row.pointing_status ?? 'none',
          solved_at: row.solved_at ?? null,
        }
      })
      .sort(
        (a, b) =>
          a.section_sort_order - b.section_sort_order ||
          a.sort_order - b.sort_order ||
          a.question_id.localeCompare(b.question_id),
      )

    const lastSeenAt =
      progressRes.data?.last_seen_at ?? teamRes.data.last_seen_at ?? null
    const sessionState = sessionStateFromLastSeen(lastSeenAt)
    // team_scores holds the same totals as the progress view; prefer it when
    // the row is readable and fall back to the view.
    return {
      team: {
        id: teamRes.data.id,
        username: teamRes.data.username,
        display_name: teamRes.data.display_name,
        is_active: teamRes.data.is_active !== false,
        last_seen_at: teamRes.data.last_seen_at ?? null,
        created_at: teamRes.data.created_at ?? null,
        session_state: sessionState,
      },
      progress: {
        current_section: progressRes.data?.current_section ?? null,
        solved_count: toNumber(
          scoresRes.data?.solved_count ?? progressRes.data?.solved_count,
        ),
        attempts_used: toNumber(progressRes.data?.attempts_used),
        total_points: toNumber(scoresRes.data?.total_points ?? progressRes.data?.total_points),
        last_seen_at: lastSeenAt,
        session_state: sessionState,
      },
      sections,
      questions,
    }
  },

  /**
   * Unlock or lock one section for a team through `admin_set_section_unlock`.
   * @param {string} teamId
   * @param {string} sectionId
   * @param {boolean} unlocked
   * @returns {Promise<{ok: true}>}
   */
  async setSectionUnlock(teamId, sectionId, unlocked) {
    await callRpc(
      'admin_set_section_unlock',
      { p_team_id: teamId, p_section_id: sectionId, p_unlocked: Boolean(unlocked) },
      ADMIN_ERRORS.section,
    )
    return { ok: true }
  },

  /**
   * Reopen a stuck question through `admin_reset_question`; pending rows are
   * rejected with a note server-side.
   * @param {string} teamId
   * @param {string} questionId
   * @returns {Promise<{ok: true}>}
   */
  async resetQuestion(teamId, questionId) {
    await callRpc(
      'admin_reset_question',
      { p_team_id: teamId, p_question_id: questionId },
      ADMIN_ERRORS.resetQuestion,
    )
    return { ok: true }
  },

  /**
   * Reset a team's password and/or revoke its sessions through the
   * `admin-team-reset` Edge Function ({ team_id, new_password?,
   * revoke_sessions }). The password is sent once and never stored in the
   * admin session, returned or logged.
   * @param {string} teamId
   * @param {{newPassword?: string|null, revokeSessions?: boolean}} [options]
   * @returns {Promise<{ok: true, password_reset: boolean, sessions_revoked: boolean}>}
   */
  async resetTeamAccess(teamId, { newPassword = null, revokeSessions = false } = {}) {
    const body = { team_id: teamId, revoke_sessions: Boolean(revokeSessions) }
    if (newPassword != null && String(newPassword) !== '') body.new_password = String(newPassword)

    const { data, error } = await getSupabaseClient().functions.invoke('admin-team-reset', {
      body,
    })
    if (error || data?.error || data?.ok !== true) throw new Error(ADMIN_ERRORS.teamReset)
    return {
      ok: true,
      password_reset: Boolean(body.new_password),
      sessions_revoked: Boolean(revokeSessions),
    }
  },

  /**
   * Interface form of the credential reset; accepts either
   * `({ teamId, newPassword?, revokeSessions })` or `(teamId, options)`.
   */
  resetTeamCredentials(teamIdOrOptions, options) {
    const reset = normalizeTeamResetArgs(teamIdOrOptions, options)
    return supabaseAdmin.resetTeamAccess(reset.teamId, {
      newPassword: reset.newPassword,
      revokeSessions: reset.revokeSessions,
    })
  },

  /* ---------------- Game config + join code (T21) ---------------- */
  /* Reads select only the whitelist keys and normalizeGameConfigRows     */
  /* copies nothing else, so hash material can never reach the screen.    */
  /* Writes go only through the two T13 RPCs; raw backend errors are      */
  /* mapped to generic copy (validation failures are caught locally).     */

  /** Public-safe game settings (event name, registration, map). */
  async getConfig() {
    const { data, error } = await getSupabaseClient()
      .from('game_config')
      .select('key, value')
      .in('key', [...GAME_CONFIG_KEYS])
    if (error) throw new Error(ADMIN_ERRORS.config)
    return normalizeGameConfigRows(Array.isArray(data) ? data : [])
  },

  /**
   * Set one whitelisted setting through `admin_set_config`.
   * @param {string} key
   * @param {*} value
   * @returns {Promise<{ok: true, key: string}>}
   */
  async setConfig(key, value) {
    const name = String(key ?? '').trim()
    const checked = validateConfigValue(name, value)
    await callRpc(
      'admin_set_config',
      { p_key: name, p_value: checked },
      ADMIN_ERRORS.configSave,
    )
    return { ok: true, key: name }
  },

  /**
   * Replace the join code through `admin_rotate_join_code`. The code is
   * sent once, never returned, logged or stored by this adapter.
   * @param {string|object} newCode bare string, or `{code|newCode|joinCode}`
   * @returns {Promise<{ok: true}>}
   */
  async rotateJoinCode(newCode) {
    const raw =
      newCode && typeof newCode === 'object'
        ? (newCode.code ?? newCode.newCode ?? newCode.joinCode ?? newCode.p_code ?? '')
        : newCode
    const trimmed = String(raw ?? '').trim()
    if (trimmed.length < JOIN_CODE_MIN_LENGTH || trimmed.length > 128) {
      throw configValidationError(
        `The new join code needs at least ${JOIN_CODE_MIN_LENGTH} characters.`,
        'join_code',
      )
    }
    await callRpc(
      'admin_rotate_join_code',
      { p_code: trimmed },
      ADMIN_ERRORS.rotateJoinCode,
    )
    return { ok: true }
  },

  /**
   * One page of the audit log from `admin_actions` (admin RLS select),
   * newest first. Filters stay PostgREST-expressible: exact `action`
   * (`eq`), an `actionPrefix` like-filter (`like 'create_%'`) for the
   * T18 content families, exact `admin_id`, and a `created_at` range
   * (`gte`/`lte`); pagination is `range(offset, offset + limit - 1)`.
   * @param {{limit?: number, offset?: number, action?: string|null,
   *   actionPrefix?: string|null, adminId?: string|null,
   *   from?: string|null, to?: string|null}} [options]
   * @returns {Promise<Array<object>>} normalized rows, newest first
   */
  async listHistory({
    limit = 25,
    offset = 0,
    action = null,
    actionPrefix = null,
    adminId = null,
    from = null,
    to = null,
  } = {}) {
    const safeLimit = Math.min(100, Math.max(1, Math.trunc(Number(limit ?? 25)) || 25))
    const safeOffset = Math.max(0, Math.trunc(Number(offset ?? 0)) || 0)

    let query = getSupabaseClient().from('admin_actions').select(HISTORY_COLUMNS)
    if (action != null && action !== '') {
      query = query.eq('action', String(action))
    } else if (actionPrefix != null && actionPrefix !== '') {
      query = query.like('action', `${String(actionPrefix)}%`)
    }
    if (adminId != null && adminId !== '') {
      query = query.eq('admin_id', String(adminId))
    }
    const fromBound = historyDateBound(from, false)
    if (fromBound) query = query.gte('created_at', fromBound)
    const toBound = historyDateBound(to, true)
    if (toBound) query = query.lte('created_at', toBound)

    const { data, error } = await query
      .order('created_at', { ascending: false })
      .range(safeOffset, safeOffset + safeLimit - 1)
    if (error) throw new Error(ADMIN_ERRORS.history)
    return (data ?? []).map(normalizeAdminActionRow)
  },

  /* ---------------- Content: sections (T19) ---------------- */

  /** All sections (active and inactive) in editor order, with question counts. */
  async listSections() {
    const client = getSupabaseClient()
    const { data, error } = await client
      .from('sections')
      .select(SECTION_COLUMNS)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true })
    throwContentError(error, ADMIN_ERRORS.content)
    return enrichSections(client, Array.isArray(data) ? data : [])
  },

  async getSection(sectionId) {
    const client = getSupabaseClient()
    const { data, error } = await client
      .from('sections')
      .select(SECTION_COLUMNS)
      .eq('id', String(sectionId ?? ''))
      .maybeSingle()
    throwContentError(error, ADMIN_ERRORS.content, { notFoundMessage: 'Section not found.' })
    if (!data) throw notFoundContentError('Section not found.')
    return (await enrichSections(client, [data]))[0] ?? normalizeSectionRow(data)
  },

  /** Create defaults inactive; the T18 audit trigger logs the insert. */
  async createSection(input = {}) {
    const client = getSupabaseClient()
    const row = sectionToDbRow(input, { create: true })
    const { data, error } = await client
      .from('sections')
      .insert(row)
      .select(SECTION_COLUMNS)
      .single()
    throwContentError(error, ADMIN_ERRORS.sectionSave)
    if (!data) throw new Error(ADMIN_ERRORS.sectionSave)
    return (await enrichSections(client, [data]))[0] ?? normalizeSectionRow(data)
  },

  async updateSection(sectionId, input = {}) {
    const client = getSupabaseClient()
    const patch = sectionToDbRow(input)
    if (!Object.keys(patch).length) return supabaseAdmin.getSection(sectionId)
    const { data, error } = await client
      .from('sections')
      .update(patch)
      .eq('id', String(sectionId ?? ''))
      .select(SECTION_COLUMNS)
      .single()
    throwContentError(error, ADMIN_ERRORS.sectionSave, { notFoundMessage: 'Section not found.' })
    if (!data) throw notFoundContentError('Section not found.')
    return (await enrichSections(client, [data]))[0] ?? normalizeSectionRow(data)
  },

  /** Soft delete: deactivate only (an UPDATE, so the audit row is `update_section`). */
  async deleteSection(sectionId) {
    return supabaseAdmin.updateSection(sectionId, { is_active: false })
  },

  /** Swap sort_order with the neighbouring section ('up' / 'down'). */
  async moveSection(sectionId, direction) {
    const delta = normalizeMoveDirection(direction)
    if (!delta) throw invalidMoveDirectionError()
    const client = getSupabaseClient()
    const { data, error } = await client
      .from('sections')
      .select(SECTION_COLUMNS)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true })
    throwContentError(error, ADMIN_ERRORS.content)
    const rows = (Array.isArray(data) ? data : []).map(normalizeSectionRow)
    const index = rows.findIndex((row) => row.id === String(sectionId ?? ''))
    if (index < 0) throw notFoundContentError('Section not found.')
    const current = rows[index]
    const neighbor = rows[index + delta]
    if (!neighbor) return current
    const first = await client
      .from('sections')
      .update({ sort_order: neighbor.sort_order })
      .eq('id', current.id)
    throwContentError(first.error, ADMIN_ERRORS.sectionSave)
    const second = await client
      .from('sections')
      .update({ sort_order: current.sort_order })
      .eq('id', neighbor.id)
    throwContentError(second.error, ADMIN_ERRORS.sectionSave)
    // The screen refetches after a move, so the returned row carries no counts.
    return { ...current, sort_order: neighbor.sort_order }
  },

  /* ---------------- Content: questions (T19) ---------------- */

  /**
   * Questions (optionally one section's) in editor order. Rows carry
   * `has_accepted_answers` (counted, never the alias text) and child counts.
   */
  async listQuestions(sectionId = null) {
    const client = getSupabaseClient()
    let query = client
      .from('questions')
      .select(QUESTION_COLUMNS)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true })
    if (sectionId != null && sectionId !== '') {
      query = query.eq('section_id', String(sectionId))
    }
    const { data, error } = await query
    throwContentError(error, ADMIN_ERRORS.content)
    return enrichQuestionList(client, Array.isArray(data) ? data : [])
  },

  async getQuestion(questionId) {
    const client = getSupabaseClient()
    const { data, error } = await client
      .from('questions')
      .select(QUESTION_COLUMNS)
      .eq('id', String(questionId ?? ''))
      .maybeSingle()
    throwContentError(error, ADMIN_ERRORS.content, { notFoundMessage: 'Question not found.' })
    if (!data) throw notFoundContentError('Question not found.')
    return enrichSingleQuestion(client, data)
  },

  /**
   * Create defaults inactive. An explicitly active create is checked by the
   * deferred T18 trigger at commit and leaves no row when it fails; the
   * mapped error is what the editor shows inline.
   */
  async createQuestion(input = {}) {
    const client = getSupabaseClient()
    const row = questionToDbRow(input, { create: true })
    const { data, error } = await client
      .from('questions')
      .insert(row)
      .select(QUESTION_COLUMNS)
      .single()
    throwContentError(error, ADMIN_ERRORS.questionSave)
    if (!data) throw new Error(ADMIN_ERRORS.questionSave)
    return enrichSingleQuestion(client, data)
  },

  async updateQuestion(questionId, input = {}) {
    const client = getSupabaseClient()
    const patch = questionToDbRow(input)
    if (!Object.keys(patch).length) return supabaseAdmin.getQuestion(questionId)
    const { data, error } = await client
      .from('questions')
      .update(patch)
      .eq('id', String(questionId ?? ''))
      .select(QUESTION_COLUMNS)
      .single()
    throwContentError(error, ADMIN_ERRORS.questionSave, { notFoundMessage: 'Question not found.' })
    if (!data) throw notFoundContentError('Question not found.')
    return enrichSingleQuestion(client, data)
  },

  /** Activate/deactivate through the validated update (trigger-checked server-side). */
  async setQuestionActive(questionId, active) {
    const wants =
      active && typeof active === 'object'
        ? Boolean(active.is_active ?? active.isActive ?? active.active)
        : Boolean(active)
    return supabaseAdmin.updateQuestion(questionId, { is_active: wants })
  },

  /** Swap sort_order with the neighbouring sibling (same parent/section). */
  async moveQuestion(questionId, direction) {
    const delta = normalizeMoveDirection(direction)
    if (!delta) throw invalidMoveDirectionError()
    const client = getSupabaseClient()
    const found = await client
      .from('questions')
      .select(QUESTION_COLUMNS)
      .eq('id', String(questionId ?? ''))
      .maybeSingle()
    throwContentError(found.error, ADMIN_ERRORS.content, { notFoundMessage: 'Question not found.' })
    if (!found.data) throw notFoundContentError('Question not found.')
    const current = normalizeQuestionRow(found.data)

    let siblingsQuery = client
      .from('questions')
      .select('id, section_id, parent_id, sort_order')
      .eq('section_id', current.section_id)
    siblingsQuery = current.parent_id
      ? siblingsQuery.eq('parent_id', current.parent_id)
      : siblingsQuery.is('parent_id', null)
    const siblingsRes = await siblingsQuery
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true })
    throwContentError(siblingsRes.error, ADMIN_ERRORS.content)
    const siblings = (Array.isArray(siblingsRes.data) ? siblingsRes.data : []).map(
      normalizeQuestionRow,
    )
    const index = siblings.findIndex((row) => row.id === current.id)
    const neighbor = siblings[index + delta]
    if (!neighbor) return current
    const first = await client
      .from('questions')
      .update({ sort_order: neighbor.sort_order })
      .eq('id', current.id)
    throwContentError(first.error, ADMIN_ERRORS.questionSave)
    const second = await client
      .from('questions')
      .update({ sort_order: current.sort_order })
      .eq('id', neighbor.id)
    throwContentError(second.error, ADMIN_ERRORS.questionSave)
    // The screen refetches after a move, so the returned row carries no meta.
    return { ...current, sort_order: neighbor.sort_order }
  },

  /* ---------------- Content: story pages (T20) ---------------- */
  /* Direct table access under admin RLS; the T18 audit trigger writes */
  /* create_/update_/delete_story_page rows server-side.              */

  /** One question's story pages in order. */
  async listStoryPages(questionId) {
    const client = getSupabaseClient()
    let query = client
      .from('story_pages')
      .select(STORY_PAGE_COLUMNS)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true })
    if (questionId != null && questionId !== '') {
      query = query.eq('question_id', String(questionId))
    }
    const { data, error } = await query
    throwContentError(error, ADMIN_ERRORS.content)
    return (Array.isArray(data) ? data : []).map(normalizeStoryPageRow)
  },

  async createStoryPage(input = {}) {
    const client = getSupabaseClient()
    const row = storyPageToDbRow(input, { create: true })
    if (row.sort_order == null && row.question_id) {
      row.sort_order = await nextDbSortOrder(client, 'story_pages', [['question_id', row.question_id]])
    }
    const { data, error } = await client
      .from('story_pages')
      .insert(row)
      .select(STORY_PAGE_COLUMNS)
      .single()
    throwContentError(error, ADMIN_ERRORS.storySave)
    if (!data) throw new Error(ADMIN_ERRORS.storySave)
    return normalizeStoryPageRow(data)
  },

  async updateStoryPage(storyPageId, input = {}) {
    const client = getSupabaseClient()
    const patch = storyPageToDbRow(input)
    if (!Object.keys(patch).length) {
      const { data, error } = await client
        .from('story_pages')
        .select(STORY_PAGE_COLUMNS)
        .eq('id', String(storyPageId ?? ''))
        .maybeSingle()
      throwContentError(error, ADMIN_ERRORS.storySave, { notFoundMessage: 'Story page not found.' })
      if (!data) throw notFoundContentError('Story page not found.')
      return normalizeStoryPageRow(data)
    }
    const { data, error } = await client
      .from('story_pages')
      .update(patch)
      .eq('id', String(storyPageId ?? ''))
      .select(STORY_PAGE_COLUMNS)
      .single()
    throwContentError(error, ADMIN_ERRORS.storySave, { notFoundMessage: 'Story page not found.' })
    if (!data) throw notFoundContentError('Story page not found.')
    return normalizeStoryPageRow(data)
  },

  /** Hard delete (story_pages has no is_active); media cascades server-side. */
  async deleteStoryPage(storyPageId) {
    const client = getSupabaseClient()
    const { error } = await client
      .from('story_pages')
      .delete()
      .eq('id', String(storyPageId ?? ''))
    throwContentError(error, ADMIN_ERRORS.storySave, { notFoundMessage: 'Story page not found.' })
    return { ok: true, id: String(storyPageId ?? '') }
  },

  /** Swap sort_order with the neighbouring page of the same question. */
  async moveStoryPage(storyPageId, direction) {
    const delta = normalizeMoveDirection(direction)
    if (!delta) throw invalidMoveDirectionError()
    const client = getSupabaseClient()
    const found = await client
      .from('story_pages')
      .select(STORY_PAGE_COLUMNS)
      .eq('id', String(storyPageId ?? ''))
      .maybeSingle()
    throwContentError(found.error, ADMIN_ERRORS.content, { notFoundMessage: 'Story page not found.' })
    if (!found.data) throw notFoundContentError('Story page not found.')
    const current = normalizeStoryPageRow(found.data)
    const siblingsRes = await client
      .from('story_pages')
      .select(STORY_PAGE_COLUMNS)
      .eq('question_id', current.question_id)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true })
    throwContentError(siblingsRes.error, ADMIN_ERRORS.content)
    const siblings = (Array.isArray(siblingsRes.data) ? siblingsRes.data : []).map(normalizeStoryPageRow)
    const index = siblings.findIndex((row) => row.id === current.id)
    const neighbor = siblings[index + delta]
    if (!neighbor) return current
    const first = await client
      .from('story_pages')
      .update({ sort_order: neighbor.sort_order })
      .eq('id', current.id)
    throwContentError(first.error, ADMIN_ERRORS.storySave)
    const second = await client
      .from('story_pages')
      .update({ sort_order: current.sort_order })
      .eq('id', neighbor.id)
    throwContentError(second.error, ADMIN_ERRORS.storySave)
    return { ...current, sort_order: neighbor.sort_order }
  },

  /* ---------------- Content: accepted answers (T20) ---------------- */
  /* Admin-only surface: alias text is read/written here and nowhere    */
  /* else. The T18 trigger refuses deleting the last answer of an       */
  /* active auto question; `lastAnswer` maps that refusal to the       */
  /* add-first copy. Audit details carry only `question_id` (server).  */

  async listAcceptedAnswers(questionId) {
    const client = getSupabaseClient()
    let query = client
      .from('accepted_answers')
      .select(ACCEPTED_ANSWER_COLUMNS)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
    if (questionId != null && questionId !== '') {
      query = query.eq('question_id', String(questionId))
    }
    const { data, error } = await query
    throwContentError(error, ADMIN_ERRORS.content)
    return (Array.isArray(data) ? data : []).map(normalizeAcceptedAnswerRow)
  },

  async addAcceptedAnswer(questionIdOrInput, answer) {
    let questionId
    let text
    if (questionIdOrInput && typeof questionIdOrInput === 'object') {
      questionId = contentInputValue(questionIdOrInput, 'question_id', 'questionId')
      text = questionIdOrInput.answer
    } else {
      questionId = questionIdOrInput
      text = answer
    }
    const qid = questionId == null || questionId === '' ? '' : String(questionId)
    if (!qid) throw localContentError('Question not found.', 'question_id')
    const trimmed = String(text ?? '').trim()
    if (!trimmed) throw localContentError('Give the accepted answer text.', 'answer')
    const client = getSupabaseClient()
    const { data, error } = await client
      .from('accepted_answers')
      .insert({ question_id: qid, answer: trimmed })
      .select(ACCEPTED_ANSWER_COLUMNS)
      .single()
    throwContentError(error, ADMIN_ERRORS.answerSave)
    if (!data) throw new Error(ADMIN_ERRORS.answerSave)
    return normalizeAcceptedAnswerRow(data)
  },

  async deleteAcceptedAnswer(answerId) {
    const client = getSupabaseClient()
    const { error } = await client
      .from('accepted_answers')
      .delete()
      .eq('id', String(answerId ?? ''))
    throwContentError(error, ADMIN_ERRORS.answerSave, { lastAnswer: true })
    return { ok: true, id: String(answerId ?? '') }
  },

  /* ---------------- Content: media (T20) ---------------- */

  /**
   * Media for one owner (`{questionId}` or `{storyPageId}`), in order;
   * with neither filter, every media row. Both owners at once is
   * refused locally (exactly-one-owner, `media_one_owner`).
   */
  async listMedia(filter = {}) {
    const raw = filter && typeof filter === 'object' ? filter : {}
    const { questionId, storyPageId } = mediaOwnerIds(raw)
    if (questionId && storyPageId) throw localContentError(MEDIA_OWNER_MESSAGE, 'owner', '23514')
    const client = getSupabaseClient()
    let query = client
      .from('media')
      .select(MEDIA_COLUMNS)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true })
    if (questionId) query = query.eq('question_id', questionId)
    else if (storyPageId) query = query.eq('story_page_id', storyPageId)
    const { data, error } = await query
    throwContentError(error, ADMIN_ERRORS.content)
    return (Array.isArray(data) ? data : []).map(normalizeMediaRow)
  },

  async createMedia(input = {}) {
    const { questionId, storyPageId } = mediaOwnerIds(input)
    if ((questionId ? 1 : 0) + (storyPageId ? 1 : 0) !== 1) {
      throw localContentError(MEDIA_OWNER_MESSAGE, 'owner', '23514')
    }
    const row = mediaToDbRow(input, { create: true })
    if (!String(row.alt ?? '').trim()) {
      throw localContentError(MEDIA_ALT_REQUIRED_MESSAGE, 'alt', '23514')
    }
    if (!String(row.url ?? '').trim()) {
      throw localContentError('Give the media an image URL or upload a file.', 'url')
    }
    const client = getSupabaseClient()
    if (row.sort_order == null) {
      row.sort_order = await nextDbSortOrder(
        client,
        'media',
        questionId ? [['question_id', questionId]] : [['story_page_id', storyPageId]],
      )
    }
    const { data, error } = await client
      .from('media')
      .insert(row)
      .select(MEDIA_COLUMNS)
      .single()
    throwContentError(error, ADMIN_ERRORS.mediaSave)
    if (!data) throw new Error(ADMIN_ERRORS.mediaSave)
    return normalizeMediaRow(data)
  },

  async updateMedia(mediaId, input = {}) {
    const client = getSupabaseClient()
    const patch = mediaToDbRow(input)
    if ('alt' in patch && !String(patch.alt ?? '').trim()) {
      throw localContentError(MEDIA_ALT_REQUIRED_MESSAGE, 'alt', '23514')
    }
    if ('url' in patch && !String(patch.url ?? '').trim()) {
      throw localContentError('Give the media an image URL or upload a file.', 'url')
    }
    if (!Object.keys(patch).length) {
      const { data, error } = await client
        .from('media')
        .select(MEDIA_COLUMNS)
        .eq('id', String(mediaId ?? ''))
        .maybeSingle()
      throwContentError(error, ADMIN_ERRORS.mediaSave, { notFoundMessage: 'Media not found.' })
      if (!data) throw notFoundContentError('Media not found.')
      return normalizeMediaRow(data)
    }
    const { data, error } = await client
      .from('media')
      .update(patch)
      .eq('id', String(mediaId ?? ''))
      .select(MEDIA_COLUMNS)
      .single()
    throwContentError(error, ADMIN_ERRORS.mediaSave, { notFoundMessage: 'Media not found.' })
    if (!data) throw notFoundContentError('Media not found.')
    return normalizeMediaRow(data)
  },

  async deleteMedia(mediaId) {
    const client = getSupabaseClient()
    const { error } = await client
      .from('media')
      .delete()
      .eq('id', String(mediaId ?? ''))
    throwContentError(error, ADMIN_ERRORS.mediaSave, { notFoundMessage: 'Media not found.' })
    return { ok: true, id: String(mediaId ?? '') }
  },

  /** Swap sort_order with the neighbouring media row of the same owner. */
  async moveMedia(mediaId, direction) {
    const delta = normalizeMoveDirection(direction)
    if (!delta) throw invalidMoveDirectionError()
    const client = getSupabaseClient()
    const found = await client
      .from('media')
      .select(MEDIA_COLUMNS)
      .eq('id', String(mediaId ?? ''))
      .maybeSingle()
    throwContentError(found.error, ADMIN_ERRORS.content, { notFoundMessage: 'Media not found.' })
    if (!found.data) throw notFoundContentError('Media not found.')
    const current = normalizeMediaRow(found.data)
    let siblingsQuery = client.from('media').select(MEDIA_COLUMNS)
    siblingsQuery = current.question_id
      ? siblingsQuery.eq('question_id', current.question_id)
      : siblingsQuery.eq('story_page_id', current.story_page_id)
    const siblingsRes = await siblingsQuery
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true })
    throwContentError(siblingsRes.error, ADMIN_ERRORS.content)
    const siblings = (Array.isArray(siblingsRes.data) ? siblingsRes.data : []).map(normalizeMediaRow)
    const index = siblings.findIndex((row) => row.id === current.id)
    const neighbor = siblings[index + delta]
    if (!neighbor) return current
    const first = await client
      .from('media')
      .update({ sort_order: neighbor.sort_order })
      .eq('id', current.id)
    throwContentError(first.error, ADMIN_ERRORS.mediaSave)
    const second = await client
      .from('media')
      .update({ sort_order: current.sort_order })
      .eq('id', neighbor.id)
    throwContentError(second.error, ADMIN_ERRORS.mediaSave)
    return { ...current, sort_order: neighbor.sort_order }
  },

  /**
   * Upload a file to the public `hth-media` bucket under the T18 path
   * shape (`questions/{id}/{uuid}.ext` / `story/{id}/{uuid}.ext`), then
   * — when an `alt` is supplied, as the editor always does — insert the
   * media row with the public URL and audit it via the T18 trigger.
   * Without `alt`, just `{ url, path }` comes back for a follow-up
   * `createMedia` (alt text stays required either way).
   */
  async uploadMedia(input = {}, options = {}) {
    const source = input && typeof input === 'object' ? input : {}
    const merged = { ...source, ...(options && typeof options === 'object' ? options : {}) }
    const ownerKind = normalizeMediaOwnerKind(
      merged.ownerKind ?? merged.owner_kind ?? merged.ownerType,
    )
    if (!ownerKind) throw localContentError(MEDIA_OWNER_MESSAGE, 'owner')
    const file = merged.file ?? null
    if (!file) throw localContentError('Choose a file to upload.', 'file')
    const { questionId, storyPageId } = mediaOwnerIds(merged)
    const ownerId =
      merged.ownerId ?? merged.owner_id ??
      (ownerKind === 'question' ? questionId : null) ??
      (ownerKind === 'story_page' ? storyPageId : null)
    if (ownerKind !== 'map' && (ownerId == null || ownerId === '')) {
      throw localContentError(
        ownerKind === 'question' ? 'Choose a question for this media.' : 'Choose a story page for this media.',
        ownerKind === 'question' ? 'question_id' : 'story_page_id',
      )
    }
    const altProvided = 'alt' in merged && merged.alt !== undefined
    const alt = altProvided ? String(merged.alt ?? '').trim() : null
    if (altProvided && !alt) throw localContentError(MEDIA_ALT_REQUIRED_MESSAGE, 'alt', '23514')

    const client = getSupabaseClient()
    const path = mediaStoragePath(ownerKind, ownerId, file)
    const bucket = client.storage.from('hth-media')
    const { error: uploadError } = await bucket.upload(path, file)
    if (uploadError) {
      const failure = localContentError(
        'Could not upload this image. Check the file and try again.',
        'file',
        uploadError.code ?? 'validation',
      )
      failure.cause = uploadError
      throw failure
    }
    const published = await bucket.getPublicUrl(path)
    const publicUrl =
      published?.data?.publicUrl ?? published?.publicUrl ?? published?.data?.public_url ?? null
    if (!publicUrl) throw new Error(ADMIN_ERRORS.mediaSave)

    if (!altProvided || ownerKind === 'map') {
      return {
        url: publicUrl,
        path,
        storage_path: path,
        question_id: ownerKind === 'question' ? String(ownerId) : null,
        story_page_id: ownerKind === 'story_page' ? String(ownerId) : null,
      }
    }
    const row = {
      question_id: ownerKind === 'question' ? String(ownerId) : null,
      story_page_id: ownerKind === 'story_page' ? String(ownerId) : null,
      url: publicUrl,
      alt,
      sort_order: dbInt(merged.sort_order ?? merged.sortOrder),
    }
    if (row.sort_order == null) {
      row.sort_order = await nextDbSortOrder(
        client,
        'media',
        ownerKind === 'question'
          ? [['question_id', row.question_id]]
          : [['story_page_id', row.story_page_id]],
      )
    }
    const { data, error } = await client
      .from('media')
      .insert(row)
      .select(MEDIA_COLUMNS)
      .single()
    throwContentError(error, ADMIN_ERRORS.mediaSave)
    if (!data) throw new Error(ADMIN_ERRORS.mediaSave)
    return { ...normalizeMediaRow(data), path, storage_path: path }
  },
}
