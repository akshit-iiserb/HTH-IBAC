import { getMockTeamSnapshot, resetMockTeamAccess } from './auth.js'
import { MOCK_ADMIN_KEY } from './fixtures.js'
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
    try {
      const result = resetMockQuestionProgress(
        String(teamId ?? ''),
        String(questionId ?? ''),
      )
      return { ok: true, ...result }
    } catch {
      throw new Error(MOCK_ADMIN_ERRORS.resetQuestion)
    }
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
    try {
      return resetMockTeamAccess(String(teamId ?? ''), {
        newPassword,
        revokeSessions: Boolean(revokeSessions),
      })
    } catch {
      throw new Error(MOCK_ADMIN_ERRORS.teamReset)
    }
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

/** Test/dev helper: forget the stored admin session. */
export function resetMockAdmin() {
  clearSession()
}
