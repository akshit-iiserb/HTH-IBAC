import { getSupabaseClient, isSupabaseConfigured } from '../supabase.js'
import { subscribeTeam, TEAM_REALTIME_STATUS } from './realtime.js'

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
 * Supabase Realtime transport for the T11 team channel contract.
 *
 * Kept separate from the client factory so tests can pass a client-shaped
 * object. One channel carries the four bindings; unsubscribe removes it.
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
            filter: binding.filter,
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
}

/** Generic copy: admin failures never leak backend details either. */
export const ADMIN_ERRORS = {
  login: 'Admin sign-in failed. Check your access key and try again.',
  logout: 'Could not sign out. Try again.',
  overview: 'Could not load the overview. Check your connection and retry.',
  feed: 'Could not load the verification feed. Check your connection and retry.',
  review: 'Could not review this submission. Refresh the feed and try again.',
}

/** Columns the admin feed reads from `pending_submissions_view`. */
const FEED_COLUMNS =
  'submission_id, team_id, display_name, question_id, question_title, kind, answer_text, check_source, created_at'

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
}
