import { getMockTeamSnapshot, resetMockTeamAccess } from './auth.js'
import { MOCK_ADMIN_KEY } from './fixtures.js'
import { emitMockAdminEvent } from './realtime.js'
import {
  getMockAdminCounts,
  getMockPendingSubmissions,
  getMockTeamProgressDetail,
  getMockTeamProgressRows,
  resetMockQuestionProgress,
  reviewMockSubmission,
  setMockSectionUnlock,
} from './game.js'

/**
 * In-memory admin adapter for `VITE_USE_MOCKS=1`.
 *
 * It implements the same contract as the Supabase adapter: the access key is
 * exchanged for a session (persisted in localStorage, like supabase-js does),
 * the key itself is never stored, and the overview aggregates the same four
 * numbers as `admin_overview_view`. The demo key is `demo-admin-key`.
 */

const SESSION_KEY = 'hth.mock.admin-session'

/** Generic copy, identical to the Supabase adapter. */
export const MOCK_ADMIN_ERRORS = {
  login: 'Admin sign-in failed. Check your access key and try again.',
  session: 'Sign in to continue.',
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

export const MOCK_ADMIN_SESSION = {
  user: {
    id: 'mock-admin',
    username: 'admin',
    displayName: 'Organizer',
    email: 'admin@hth2027.example',
    isAdmin: true,
  },
}

function storage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    // localStorage can throw in privacy modes; fall back to no persistence.
    return null
  }
}

function readSession() {
  try {
    const raw = storage()?.getItem(SESSION_KEY)
    if (!raw) return null
    const session = JSON.parse(raw)
    return session?.user?.isAdmin ? { user: { ...session.user } } : null
  } catch {
    return null
  }
}

function writeSession(session) {
  try {
    storage()?.setItem(SESSION_KEY, JSON.stringify(session))
  } catch {
    // Persistence is best effort in mock mode.
  }
}

function clearSession() {
  try {
    storage()?.removeItem(SESSION_KEY)
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

/* ------------------------------------------------------------------ */
/* Admin action log (RF17)                                             */
/*                                                                     */
/* Mirrors `admin_actions` (supabase_schema.sql, T13/T18) and the      */
/* `admin-team-reset` Edge Function: every successful mock admin       */
/* action the screens perform appends one entry here, with the same    */
/* action name, target and sanitized details shape the SQL writes.     */
/* The log is kept in this adapter — not in mock/game.js — because     */
/* the SQL RPCs only audit successful, admin-session calls, and this   */
/* wrapper is the equivalent gate (a signed-in admin through          */
/* `login`); `reviewMockSubmission` results already carry every        */
/* field the SQL `review_submission` details record. Details never     */
/* include passwords, join codes, tokens or accepted-answer text.      */
/* ------------------------------------------------------------------ */

let adminActions = []
let adminActionSequence = 0

function cloneAction(entry) {
  return { ...entry, details: { ...(entry.details ?? {}) } }
}

function recordAdminAction({ action, targetType = null, targetId = null, details = {} }) {
  adminActionSequence += 1
  const entry = {
    id: `mock-admin-action-${String(adminActionSequence).padStart(6, '0')}`,
    admin_id: readSession()?.user?.id ?? MOCK_ADMIN_SESSION.user.id,
    action: String(action),
    target_type: targetType == null ? null : String(targetType),
    target_id: targetId == null ? null : String(targetId),
    details: { ...details },
    created_at: new Date().toISOString(),
  }
  adminActions.push(entry)
  return cloneAction(entry)
}

/**
 * Newest-first copy of the in-memory `admin_actions` mirror (test/dev
 * helper; the screens read through `mockAdmin.listHistory`).
 * @returns {Array<object>}
 */
export function getMockAdminActions() {
  return [...adminActions]
    .sort(
      (a, b) =>
        String(b.created_at).localeCompare(String(a.created_at)) ||
        String(b.id).localeCompare(String(a.id)),
    )
    .map(cloneAction)
}

/** Test/dev helper: drop every recorded mock admin action. */
export function clearMockAdminActions() {
  adminActions = []
  adminActionSequence = 0
}

/** Normalize a history date bound the way a PostgREST predicate reads it. */
function historyDateBound(value, endOfDay) {
  if (value == null || value === '') return null
  const text = String(value)
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return endOfDay ? `${text}T23:59:59.999Z` : `${text}T00:00:00.000Z`
  }
  return text
}

export const mockAdmin = {
  /**
   * Exchange the demo access key for a session.
   * @param {{accessKey?: string}} credentials
   * @returns {Promise<{user: object}>}
   */
  async login({ accessKey } = {}) {
    if (String(accessKey ?? '') !== MOCK_ADMIN_KEY) {
      throw new Error(MOCK_ADMIN_ERRORS.login)
    }
    const session = { user: { ...MOCK_ADMIN_SESSION.user } }
    writeSession(session)
    return session
  },

  /** Drop the persisted admin session. */
  async logout() {
    clearSession()
  },

  /** @returns {Promise<{user: object}|null>} */
  async getSession() {
    return readSession()
  },

  /**
   * Mirror `select * from admin_overview_view`: active team count, solved
   * progress rows, pending submissions and teams seen in the last 5 minutes.
   * @returns {Promise<{team_count: number, total_solves: number, pending_count: number, active_teams: number}>}
   */
  async getOverview() {
    if (!readSession()) throw new Error(MOCK_ADMIN_ERRORS.session)

    const teams = getMockTeamSnapshot()
    const { totalSolves, pendingCount } = getMockAdminCounts()
    const fiveMinutesAgo = Date.now() - 5 * 60_000

    return {
      team_count: teams.filter((team) => team.isActive).length,
      total_solves: totalSolves,
      pending_count: pendingCount,
      active_teams: teams.filter(
        (team) => team.lastSeenAt && Date.parse(team.lastSeenAt) > fiveMinutesAgo,
      ).length,
    }
  },

  /**
   * Mirror `select * from pending_submissions_view order by created_at`:
   * pending answers and pointing checks joined with their team and question.
   * @returns {Promise<Array<object>>}
   */
  async listPendingSubmissions() {
    if (!readSession()) throw new Error(MOCK_ADMIN_ERRORS.session)
    return getMockPendingSubmissions().map((row) => ({ ...row }))
  },

  /**
   * Mirror `admin_review_submission(uuid, text, text)`. The decision accepts
   * approve/reject or approved/rejected; a rejection is passed through with
   * the note the team will see.
   * @param {string} submissionId
   * @param {{decision?: 'approve'|'reject'|'approved'|'rejected', note?: string|null}} [options]
   * @returns {Promise<object>} the review result
   */
  async reviewSubmission(submissionId, { decision = 'approve', note = null } = {}) {
    if (!readSession()) throw new Error(MOCK_ADMIN_ERRORS.session)

    const normalized = String(decision ?? '').toLowerCase()
    const resolved =
      normalized === 'approve' || normalized === 'approved'
        ? 'approved'
        : normalized === 'reject' || normalized === 'rejected'
          ? 'rejected'
          : null
    if (!resolved) throw new Error(MOCK_ADMIN_ERRORS.review)

    const result = reviewMockSubmission(String(submissionId ?? ''), {
      decision: resolved,
      note: note == null ? null : String(note),
    })
    // Missing id, or another admin already reviewed it.
    if (!result) throw new Error(MOCK_ADMIN_ERRORS.review)
    // Mirror the SQL `review_submission` audit row (details shape included).
    const loggedNote = result.review_note == null ? null : String(result.review_note).trim()
    recordAdminAction({
      action: 'review_submission',
      targetType: 'submission',
      targetId: result.id,
      details: {
        decision: result.result,
        kind: result.kind,
        team_id: result.team_id,
        question_id: result.question_id,
        note: loggedNote || null,
        points_awarded: result.points_awarded ?? 0,
      },
    })
    return result
  },

  /**
   * Mirror `select * from team_progress_view order by display_name` (the mock
   * also has the team roster, so every registered team appears). Each row
   * carries a heartbeat-derived `session_state` (active <=5min, idle <=24h,
   * otherwise offline) because the admin browser cannot read `auth.sessions`.
   * @returns {Promise<Array<object>>}
   */
  async listTeams() {
    if (!readSession()) throw new Error(MOCK_ADMIN_ERRORS.session)
    return getMockTeamProgressRows().map((row) => ({ ...row }))
  },

  /**
   * Mirror the detail reads: `teams`, `team_progress_view`, `sections`,
   * `section_unlocks` and `progress` joined with `questions`.
   * @param {string} teamId
   * @returns {Promise<{team: object, progress: object, sections: Array<object>, questions: Array<object>}>}
   */
  async getTeam(teamId) {
    if (!readSession()) throw new Error(MOCK_ADMIN_ERRORS.session)
    const detail = getMockTeamProgressDetail(String(teamId ?? ''))
    if (!detail) throw new Error(MOCK_ADMIN_ERRORS.team)
    return detail
  },

  /**
   * Mirror `admin_set_section_unlock(uuid, uuid, boolean)`.
   * @param {string} teamId
   * @param {string} sectionId
   * @param {boolean} unlocked
   * @returns {Promise<{ok: true}>}
   */
  async setSectionUnlock(teamId, sectionId, unlocked) {
    if (!readSession()) throw new Error(MOCK_ADMIN_ERRORS.session)
    try {
      setMockSectionUnlock(String(teamId ?? ''), String(sectionId ?? ''), Boolean(unlocked))
    } catch {
      throw new Error(MOCK_ADMIN_ERRORS.section)
    }
    recordAdminAction({
      action: 'set_section_unlock',
      targetType: 'team',
      targetId: String(teamId ?? ''),
      details: { section_id: String(sectionId ?? ''), unlocked: Boolean(unlocked) },
    })
    return { ok: true }
  },

  /**
   * Mirror `admin_reset_question(uuid, uuid)`.
   * @param {string} teamId
   * @param {string} questionId
   * @returns {Promise<{ok: true, rejected_submissions: number}>}
   */
  async resetQuestion(teamId, questionId) {
    if (!readSession()) throw new Error(MOCK_ADMIN_ERRORS.session)
    let result
    try {
      result = resetMockQuestionProgress(
        String(teamId ?? ''),
        String(questionId ?? ''),
      )
    } catch {
      throw new Error(MOCK_ADMIN_ERRORS.resetQuestion)
    }
    recordAdminAction({
      action: 'reset_question',
      targetType: 'team',
      targetId: String(teamId ?? ''),
      details: {
        question_id: String(questionId ?? ''),
        rejected_submissions: result?.rejected_submissions ?? 0,
      },
    })
    return { ok: true, ...result }
  },

  /**
   * Mirror the `admin-team-reset` Edge Function: optionally set a new
   * password and/or revoke every session. The password is never stored in the
   * admin session, returned or logged.
   * @param {string} teamId
   * @param {{newPassword?: string|null, revokeSessions?: boolean}} [options]
   * @returns {Promise<{ok: true, team_id: string, password_reset: boolean, sessions_revoked: boolean}>}
   */
  async resetTeamAccess(teamId, { newPassword = null, revokeSessions = false } = {}) {
    if (!readSession()) throw new Error(MOCK_ADMIN_ERRORS.session)
    let result
    try {
      result = resetMockTeamAccess(String(teamId ?? ''), {
        newPassword,
        revokeSessions: Boolean(revokeSessions),
      })
    } catch {
      throw new Error(MOCK_ADMIN_ERRORS.teamReset)
    }
    // Mirror the `admin-team-reset` Edge Function's `team_reset` row:
    // booleans only — the password itself is never logged.
    recordAdminAction({
      action: 'team_reset',
      targetType: 'team',
      targetId: String(teamId ?? ''),
      details: {
        password_reset: Boolean(result?.password_reset),
        sessions_revoked: Boolean(result?.sessions_revoked),
      },
    })
    // Realtime hint (RF12): a teams UPDATE for overview/history/team
    // screens. Review/unlock/reset hints come from the mock game store.
    const row = { id: String(teamId ?? '') }
    emitMockAdminEvent('admin:overview', { table: 'teams', eventType: 'UPDATE', new: row, old: {} })
    emitMockAdminEvent(`admin:team:${String(teamId ?? '')}`, {
      table: 'teams',
      eventType: 'UPDATE',
      new: row,
      old: {},
    })
    return result
  },

  /**
   * Mirror `select * from admin_actions order by created_at desc` with
   * PostgREST-expressible predicates: exact `action` (or an
   * `actionPrefix` like-filter such as `create_`), exact `admin_id`,
   * and a `created_at` range, paginated by `limit`/`offset`.
   * @param {{limit?: number, offset?: number, action?: string|null,
   *   actionPrefix?: string|null, adminId?: string|null,
   *   from?: string|null, to?: string|null}} [options]
   * @returns {Promise<Array<{id: string, admin_id: string, action: string,
   *   target_type: string|null, target_id: string|null, details: object,
   *   created_at: string}>>} newest first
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
    if (!readSession()) throw new Error(MOCK_ADMIN_ERRORS.session)

    const safeLimit = Math.min(100, Math.max(1, Math.trunc(Number(limit ?? 25)) || 25))
    const safeOffset = Math.max(0, Math.trunc(Number(offset ?? 0)) || 0)
    const fromBound = historyDateBound(from, false)
    const toBound = historyDateBound(to, true)
    const prefix = actionPrefix == null || actionPrefix === '' ? null : String(actionPrefix)

    const hasExactAction = action != null && action !== ''
    const rows = getMockAdminActions().filter((row) => {
      if (hasExactAction && row.action !== String(action)) return false
      if (!hasExactAction && prefix && !row.action.startsWith(prefix)) return false
      if (adminId != null && adminId !== '' && row.admin_id !== String(adminId)) return false
      if (fromBound && String(row.created_at) < fromBound) return false
      if (toBound && String(row.created_at) > toBound) return false
      return true
    })

    return rows.slice(safeOffset, safeOffset + safeLimit).map(cloneAction)
  },

  /**
   * Interface form of the credential reset; accepts either
   * `({ teamId, newPassword?, revokeSessions })` or `(teamId, options)`.
   */
  resetTeamCredentials(teamIdOrOptions, options) {
    const reset = normalizeTeamResetArgs(teamIdOrOptions, options)
    return mockAdmin.resetTeamAccess(reset.teamId, {
      newPassword: reset.newPassword,
      revokeSessions: reset.revokeSessions,
    })
  },
}

/** Test/dev helper: forget the stored admin session and the action log. */
export function resetMockAdmin() {
  clearSession()
  clearMockAdminActions()
}
