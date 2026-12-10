import { DEMO_TEAMS } from './fixtures.js'
import { isMockRegistrationOpen, resetMockGameConfig, validateMockJoinCode } from './content.js'

/**
 * In-memory auth adapter for `VITE_USE_MOCKS=1`.
 *
 * It implements the same contract and the same rules as the Supabase adapter:
 * join-code registration, lowercase unique usernames, 2-40 character display
 * names, 8+ character passwords and a generic error for every credential
 * failure. The session is persisted in localStorage so a reload restores it,
 * exactly like supabase-js persists a real session.
 */

const SESSION_KEY = 'hth.mock.session'
const TEAMS_KEY = 'hth.mock.teams'
const USERNAME_PATTERN = /^[a-z0-9_-]{3,32}$/
const EMAIL_DOMAIN = 'hth2027.example'

/** Generic copy, deliberately identical for every credential failure. */
export const MOCK_AUTH_ERRORS = {
  login: 'Could not sign in. Check your username and password and try again.',
  register: 'Registration failed. Check your details and try again.',
}

let teams = DEMO_TEAMS.map((team) => ({ ...team }))
const listeners = new Set()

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
    return session?.user ? { user: { ...session.user } } : null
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

function writeTeams(list) {
  try {
    storage()?.setItem(TEAMS_KEY, JSON.stringify(list))
  } catch {
    // Persistence is best effort in mock mode.
  }
}

function clearTeams() {
  try {
    storage()?.removeItem(TEAMS_KEY)
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

function syncTeams() {
  try {
    const raw = storage()?.getItem(TEAMS_KEY)
    if (!raw) return teams
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return teams
    const valid = parsed.filter(
      (item) => item && typeof item.id === 'string' && typeof item.username === 'string',
    )
    if (valid.length) teams = valid.map((team) => ({ ...team }))
  } catch {
    // Keep current in-memory list when storage is unreadable.
  }
  return teams
}

function emit(session) {
  for (const listener of listeners) listener(session)
}

function createSession(team) {
  return {
    user: {
      id: team.id,
      username: team.username,
      displayName: team.displayName,
      email: `${team.username}@${EMAIL_DOMAIN}`,
    },
  }
}

function signIn(team) {
  team.lastSeenAt = new Date().toISOString()
  writeTeams(teams)
  const session = createSession(team)
  writeSession(session)
  emit(session)
  return session
}

function registrationError() {
  return new Error(MOCK_AUTH_ERRORS.register)
}

export const mockAuth = {
  /**
   * Create a team from a join code and sign it in.
   * @param {{joinCode?: string, teamName?: string, username?: string, password?: string}} details
   */
  async register({ joinCode, teamName, username, password } = {}) {
    syncTeams()
    const code = String(joinCode ?? '').trim()
    const handle = String(username ?? '').trim().toLowerCase()
    const displayName = String(teamName ?? '').trim()
    const secret = String(password ?? '')

    // Registration state and the accepted code come from the shared mock
    // config store (T21), so an admin rotation/closure applies in-session.
    if (!isMockRegistrationOpen()) throw registrationError()
    if (!validateMockJoinCode(code)) throw registrationError()
    if (!USERNAME_PATTERN.test(handle)) throw registrationError()
    if (displayName.length < 2 || displayName.length > 40) throw registrationError()
    if (secret.length < 8) throw registrationError()
    if (teams.some((team) => team.username === handle)) throw registrationError()

    const team = {
      id: `mock-team-${handle}`,
      username: handle,
      password: secret,
      displayName,
    }
    teams.push(team)
    writeTeams(teams)
    return signIn(team)
  },

  /**
   * Sign in with the same username/password pair a real team uses.
   * @param {{username?: string, password?: string}} credentials
   */
  async login({ username, password } = {}) {
    syncTeams()
    const handle = String(username ?? '').trim().toLowerCase()
    const team = teams.find(
      (candidate) => candidate.username === handle && candidate.password === password,
    )
    if (!team) throw new Error(MOCK_AUTH_ERRORS.login)
    return signIn(team)
  },

  /** Clear the persisted session and notify subscribers. */
  async logout() {
    clearSession()
    emit(null)
  },

  /** @returns {Promise<{user: {id: string, username: string, displayName: string, email: string}}|null>} */
  async getSession() {
    syncTeams()
    const session = readSession()
    if (!session) return null
    // A persisted session for a team that no longer exists in this realm
    // (e.g. after a reload reset the in-memory store, or a forged
    // localStorage entry) must not authenticate (V3 defect 6).
    const known = teams.some(
      (team) => team.id === session.user?.id && team.username === session.user?.username,
    )
    if (!known) {
      clearSession()
      return null
    }
    return session
  },

  /**
   * Subscribe to sign-in/sign-out events.
   * @param {(session: object|null) => void} listener
   * @returns {() => void} unsubscribe
   */
  onChange(listener) {
    if (typeof listener !== 'function') return () => {}
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}

/**
 * Mirror of the `admin-team-reset` Edge Function for the mock: replace a
 * team's password and/or revoke its current session. The new password is
 * stored only in this in-memory "auth user" row - it is never returned,
 * logged or written to the session. Revoking clears the persisted team
 * session (and notifies listeners) when that team is the one signed in.
 * @param {string} teamId
 * @param {{newPassword?: string|null, revokeSessions?: boolean}} [options]
 * @returns {{ok: true, team_id: string, password_reset: boolean, sessions_revoked: boolean}}
 */
export function resetMockTeamAccess(teamId, { newPassword = null, revokeSessions = false } = {}) {
  syncTeams()
  const team = teams.find((candidate) => candidate.id === teamId)
  if (!team) throw new Error('Team not found.')
  const secret = newPassword == null ? null : String(newPassword)
  // Same rules as the Edge Function: a password, when set, is at least 8
  // chars, and a call that does neither is a silent no-op worth refusing.
  if (secret !== null && secret.length < 8) throw new Error('Password is too short.')
  if (secret === null && !revokeSessions) throw new Error('Nothing to reset.')

  if (secret !== null) {
    team.password = secret
    writeTeams(teams)
  }
  if (revokeSessions) {
    const session = readSession()
    if (session?.user?.id === teamId) {
      clearSession()
      emit(null)
    }
  }
  return {
    ok: true,
    team_id: teamId,
    password_reset: secret !== null,
    sessions_revoked: Boolean(revokeSessions),
  }
}

/** Test/dev helper: restore the fixture teams and forget the stored session. */
export function touchMockTeamSeen(teamId = null) {
  syncTeams()
  const session = readSession()
  const id = teamId ?? session?.user?.id ?? null
  if (!id) return false
  const team = teams.find((candidate) => candidate.id === id)
  if (!team) return false
  team.lastSeenAt = new Date().toISOString()
  writeTeams(teams)
  return true
}

export function resetMockAuth() {
  teams = DEMO_TEAMS.map((team) => ({ ...team }))
  listeners.clear()
  clearSession()
  clearTeams()
  // T21: a fresh auth fixture also restores the seeded join code and the
  // open-registration default, so a rotation cannot leak between tests
  // that reset only the auth side.
  resetMockGameConfig()
}

/**
 * Read-only team snapshot for the mock admin overview. Mirrors the columns
 * `admin_overview_view` aggregates; never exposes passwords.
 * @returns {Array<{id: string, username: string, displayName: string, isActive: boolean, lastSeenAt: string|null}>}
 */
export function getMockTeamSnapshot() {
  syncTeams()
  const now = Date.now()
  return teams.map((team) => ({
    id: team.id,
    username: team.username,
    displayName: team.displayName,
    isActive: team.isActive !== false,
    lastSeenAt:
      team.lastSeenAt ??
      (typeof team.lastSeenMinutesAgo === 'number'
        ? new Date(now - team.lastSeenMinutesAgo * 60_000).toISOString()
        : null),
  }))
}
