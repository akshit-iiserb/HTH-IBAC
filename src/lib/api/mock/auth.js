import { DEMO_TEAMS, MOCK_JOIN_CODE, MOCK_REGISTRATION_OPEN } from './fixtures.js'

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
    const code = String(joinCode ?? '').trim()
    const handle = String(username ?? '').trim().toLowerCase()
    const displayName = String(teamName ?? '').trim()
    const secret = String(password ?? '')

    if (!MOCK_REGISTRATION_OPEN) throw registrationError()
    if (code !== MOCK_JOIN_CODE) throw registrationError()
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
    return signIn(team)
  },

  /**
   * Sign in with the same username/password pair a real team uses.
   * @param {{username?: string, password?: string}} credentials
   */
  async login({ username, password } = {}) {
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
    return readSession()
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

/** Test/dev helper: restore the fixture teams and forget the stored session. */
export function resetMockAuth() {
  teams = DEMO_TEAMS.map((team) => ({ ...team }))
  listeners.clear()
  clearSession()
}

/**
 * Read-only team snapshot for the mock admin overview. Mirrors the columns
 * `admin_overview_view` aggregates; never exposes passwords.
 * @returns {Array<{id: string, username: string, displayName: string, isActive: boolean, lastSeenAt: string|null}>}
 */
export function getMockTeamSnapshot() {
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
