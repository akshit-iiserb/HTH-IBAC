import { getMockTeamSnapshot } from './auth.js'
import { MOCK_ADMIN_KEY } from './fixtures.js'
import {
  getMockAdminCounts,
  getMockPendingSubmissions,
  reviewMockSubmission,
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
}

/** Test/dev helper: forget the stored admin session. */
export function resetMockAdmin() {
  clearSession()
}
