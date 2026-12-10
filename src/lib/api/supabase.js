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
}
