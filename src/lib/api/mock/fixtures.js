/**
 * Mock fixtures for `VITE_USE_MOCKS=1`.
 *
 * The demo teams mirror `supabase/seed-demo.sql`: same usernames and passwords
 * as the staging seed, so a scenario can be replayed in both adapters.
 * T07/T09 extend this module with the section, question, progress and
 * submission fixtures that mirror `supabase/seed.sql`.
 */

/** Join code the mock accepts, matching the seeded development code. */
export const MOCK_JOIN_CODE = 'HTH2027'

/** Registration is open unless a test or fixture flips this. */
export const MOCK_REGISTRATION_OPEN = true

/**
 * Access key the mock admin adapter accepts. Shown in the admin login hint
 * when `VITE_USE_MOCKS=1`; never used against a real backend.
 */
export const MOCK_ADMIN_KEY = 'demo-admin-key'

/**
 * Demo teams. Passwords live here only; sessions never carry them.
 * `lastSeenMinutesAgo` seeds the admin overview's "active teams" count; a
 * sign-in replaces it with the real time.
 * @type {Array<{id: string, username: string, password: string, displayName: string, lastSeenMinutesAgo: number}>}
 */
export const DEMO_TEAMS = [
  {
    id: 'demo-team-andromeda',
    username: 'demo-andromeda',
    password: 'demo-password-1',
    displayName: 'Team Andromeda',
    lastSeenMinutesAgo: 2,
  },
  {
    id: 'demo-team-cassiopeia',
    username: 'demo-cassiopeia',
    password: 'demo-password-2',
    displayName: 'Team Cassiopeia',
    lastSeenMinutesAgo: 12,
  },
]
