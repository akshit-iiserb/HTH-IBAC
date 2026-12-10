/**
 * Data-access interface.
 *
 * Every screen imports from this module - never from an adapter or from
 * Supabase directly. Two adapters implement the same contract:
 *   - `./supabase.js`  real backend (env-configured)
 *   - `./mock/`        in-memory fixtures for VITE_USE_MOCKS=1
 *
 * Shapes and rules are documented in `specs/DATA_MODEL.md`.
 *
 * Bundle hygiene (T23): the mock adapter is loaded with a dynamic import
 * behind the build-time `VITE_USE_MOCKS` check below, never a static one.
 * A production build (mock off) therefore contains no mock fixtures at
 * all - no demo teams/passwords, no demo admin key, no join code and no
 * accepted answers (see `loadMockModule`). The mock module graph is only
 * fetched when the app actually runs in mock mode: `main.js` preloads it
 * before first render, adapter calls await it, and the two synchronous
 * surfaces (`auth.onChange`, `realtime.subscribe*`) defer registration
 * until it arrives while still returning an unsubscribe function
 * immediately.
 */

import {
  supabaseAdmin,
  supabaseAuth,
  supabaseGame,
  supabaseRealtime,
} from './supabase.js'

export function isMockMode() {
  const value = import.meta.env.VITE_USE_MOCKS
  return value === '1' || value === 'true'
}

/**
 * The one dynamic-import site for the mock adapter. The condition is a
 * direct `import.meta.env` comparison (not via `isMockMode()`) so Vite's
 * build-time replacement lets Rollup drop the import - and the whole
 * mock chunk - from a production build where mocks are off. In dev and
 * in Vitest the same comparisons evaluate at runtime, so stubbing
 * `VITE_USE_MOCKS=1` still loads the mock adapter on demand.
 */
function loadMockModule() {
  // Evaluated per call (not at module load) so Vitest's stubEnv - which
  // flips the flag after import - still loads the mock adapter.
  if (import.meta.env.VITE_USE_MOCKS === '1' || import.meta.env.VITE_USE_MOCKS === 'true') {
    return import('./mock/index.js')
  }
  return Promise.resolve(null)
}

let mockModule = null
let mockModulePromise = null

/**
 * Load (once) and cache the mock adapter module. Resolves to null outside
 * mock mode. `main.js` awaits this before the first render in mock mode
 * so the synchronous surfaces below can delegate directly.
 * @returns {Promise<object|null>}
 */
export function preloadMockAdapter() {
  if (!isMockMode()) return Promise.resolve(null)
  if (mockModule) return Promise.resolve(mockModule)
  mockModulePromise ??= loadMockModule().then((module) => {
    mockModule = module
    return module
  })
  return mockModulePromise
}

/**
 * The mock admin key, for the admin login hint in mock mode only. Returns
 * null in Supabase mode (where no key material may reach the bundle).
 * @returns {Promise<string|null>}
 */
export async function getMockAdminKeyHint() {
  if (!isMockMode()) return null
  const module = await preloadMockAdapter()
  return module?.MOCK_ADMIN_KEY ?? null
}

const SUPABASE_ADAPTERS = {
  auth: supabaseAuth,
  game: supabaseGame,
  admin: supabaseAdmin,
  realtime: supabaseRealtime,
}

const MOCK_EXPORTS = {
  auth: 'mockAuth',
  game: 'mockGame',
  admin: 'mockAdmin',
  realtime: 'mockRealtime',
}

async function adapterFor(kind) {
  if (isMockMode()) {
    const module = await preloadMockAdapter()
    return module?.[MOCK_EXPORTS[kind]] ?? SUPABASE_ADAPTERS[kind]
  }
  return SUPABASE_ADAPTERS[kind]
}

/**
 * Run a call that must stay synchronous (subscription registration). In
 * mock mode before the module has loaded, registration is deferred until
 * the preload resolves; the returned unsubscribe works immediately and
 * cancels a pending registration. In Supabase mode `start` is not used.
 */
function deferredMockCall(start) {
  if (mockModule) return start(mockModule)
  let cancelled = false
  let unsubscribe = null
  preloadMockAdapter()
    .then((module) => {
      if (module && !cancelled) {
        try {
          unsubscribe = start(module)
        } catch {
          unsubscribe = null
        }
      }
    })
    .catch(() => {
      /* mock load failed: no subscription, screens keep their fallback */
    })
  return () => {
    cancelled = true
    try {
      unsubscribe?.()
    } catch {
      /* already unsubscribed */
    }
  }
}

function notImplemented(name) {
  return () => {
    throw new Error(`API method "${name}" is not implemented yet`)
  }
}

/**
 * Auth: register (join code), login, logout, session persistence.
 * Adapter is resolved per call so `VITE_USE_MOCKS` stays the single switch.
 */
export const auth = {
  register: async (details) => (await adapterFor('auth')).register(details),
  login: async (details) => (await adapterFor('auth')).login(details),
  logout: async () => (await adapterFor('auth')).logout(),
  getSession: async () => (await adapterFor('auth')).getSession(),
  onChange: (listener) => {
    if (!isMockMode()) return supabaseAuth.onChange(listener)
    return deferredMockCall((module) => module.mockAuth.onChange(listener))
  },
}

/** Contestant game reads and actions. */
export const game = {
  getTeamState: async () => (await adapterFor('game')).getTeamState(),
  getSectionContent: async (sectionId) =>
    (await adapterFor('game')).getSectionContent(sectionId),
  submitAnswer: async (questionId, answer) =>
    (await adapterFor('game')).submitAnswer(questionId, answer),
  completeStoryHop: async (questionId) =>
    (await adapterFor('game')).completeStoryHop(questionId),
  requestPointing: async (questionId) =>
    (await adapterFor('game')).requestPointing(questionId),
  heartbeat: notImplemented('game.heartbeat'),
}

/** Admin reads and actions. */
export const admin = {
  login: async (details) => (await adapterFor('admin')).login(details),
  logout: async () => (await adapterFor('admin')).logout(),
  getSession: async () => (await adapterFor('admin')).getSession(),
  getOverview: async () => (await adapterFor('admin')).getOverview(),
  listPendingSubmissions: async () =>
    (await adapterFor('admin')).listPendingSubmissions(),
  listTeams: async () => (await adapterFor('admin')).listTeams(),
  getTeam: async (teamId) => (await adapterFor('admin')).getTeam(teamId),
  reviewSubmission: async (submissionId, options) =>
    (await adapterFor('admin')).reviewSubmission(submissionId, options),
  setSectionUnlock: async (teamId, sectionId, unlocked) =>
    (await adapterFor('admin')).setSectionUnlock(teamId, sectionId, unlocked),
  resetQuestion: async (teamId, questionId) =>
    (await adapterFor('admin')).resetQuestion(teamId, questionId),
  // Canonical interface form is resetTeamCredentials({ teamId, newPassword?,
  // revokeSessions }); adapters also accept the positional (teamId, options)
  // form, so both are passed through unchanged.
  resetTeamCredentials: async (teamIdOrOptions, options) => {
    const adapter = await adapterFor('admin')
    const fn = adapter.resetTeamCredentials ?? adapter.resetTeamAccess
    return fn(teamIdOrOptions, options)
  },
  resetTeamAccess: async (teamId, options) => {
    const adapter = await adapterFor('admin')
    const fn = adapter.resetTeamAccess ?? adapter.resetTeamCredentials
    return fn(teamId, options)
  },
  // Game config + join code (T21): getConfig returns only the public-safe
  // keys (event_name, registration_open, map_image_url, map_width,
  // map_height — never join-code material); setConfig writes one
  // whitelisted key through admin_set_config; rotateJoinCode sends the
  // new code once through admin_rotate_join_code and returns nothing of it.
  getConfig: async () => (await adapterFor('admin')).getConfig(),
  rotateJoinCode: async (newCode) => (await adapterFor('admin')).rotateJoinCode(newCode),
  setConfig: async (key, value) => (await adapterFor('admin')).setConfig(key, value),
  // Audit log page (RF17): both adapters accept
  // { limit, offset, action?, actionPrefix?, adminId?, from?, to? } and
  // return normalized rows newest first.
  listHistory: async (options) => (await adapterFor('admin')).listHistory(options),
  // Content editor (T19): sections + questions over direct table access
  // (admin RLS). Rows use the table columns (snake_case); question rows
  // also carry `has_accepted_answers` / `accepted_answer_count` (a flag,
  // never answer text) and child counts. Creates default inactive;
  // `deleteSection` and `setQuestionActive(id, false)` are the only
  // destructive-looking paths and both merely deactivate (soft delete).
  // `moveSection` / `moveQuestion(id, 'up' | 'down')` swap sort_order
  // with the neighbouring row/sibling.
  listSections: async () => (await adapterFor('admin')).listSections(),
  getSection: async (sectionId) => (await adapterFor('admin')).getSection(sectionId),
  createSection: async (input) => (await adapterFor('admin')).createSection(input),
  updateSection: async (sectionId, input) =>
    (await adapterFor('admin')).updateSection(sectionId, input),
  deleteSection: async (sectionId) => (await adapterFor('admin')).deleteSection(sectionId),
  moveSection: async (sectionId, direction) =>
    (await adapterFor('admin')).moveSection(sectionId, direction),
  listQuestions: async (sectionId) => (await adapterFor('admin')).listQuestions(sectionId),
  getQuestion: async (questionId) => (await adapterFor('admin')).getQuestion(questionId),
  createQuestion: async (input) => (await adapterFor('admin')).createQuestion(input),
  updateQuestion: async (questionId, input) =>
    (await adapterFor('admin')).updateQuestion(questionId, input),
  setQuestionActive: async (questionId, active) =>
    (await adapterFor('admin')).setQuestionActive(questionId, active),
  moveQuestion: async (questionId, direction) =>
    (await adapterFor('admin')).moveQuestion(questionId, direction),
  // Content editor (T20): story pages, accepted answers, media. Story
  // pages have no is_active column, so deleteStoryPage removes the row
  // (audited delete_story_page). Accepted answers are an admin-only
  // surface — list/add/delete here, never on the contestant side — with
  // the T18 add-first/delete-last guard on active auto questions.
  // Media rows have exactly one owner (question or story page) and a
  // required non-blank alt; uploadMedia lands files in the hth-media
  // bucket under questions/{id}/{uuid}.ext or story/{id}/{uuid}.ext
  // (mock: in-memory data URLs keyed by the same path shape).
  listStoryPages: async (questionId) =>
    (await adapterFor('admin')).listStoryPages(questionId),
  createStoryPage: async (input) => (await adapterFor('admin')).createStoryPage(input),
  updateStoryPage: async (storyPageId, input) =>
    (await adapterFor('admin')).updateStoryPage(storyPageId, input),
  deleteStoryPage: async (storyPageId) =>
    (await adapterFor('admin')).deleteStoryPage(storyPageId),
  moveStoryPage: async (storyPageId, direction) =>
    (await adapterFor('admin')).moveStoryPage(storyPageId, direction),
  listAcceptedAnswers: async (questionId) =>
    (await adapterFor('admin')).listAcceptedAnswers(questionId),
  addAcceptedAnswer: async (questionId, answer) =>
    (await adapterFor('admin')).addAcceptedAnswer(questionId, answer),
  deleteAcceptedAnswer: async (answerId) =>
    (await adapterFor('admin')).deleteAcceptedAnswer(answerId),
  listMedia: async (filter) => (await adapterFor('admin')).listMedia(filter),
  createMedia: async (input) => (await adapterFor('admin')).createMedia(input),
  updateMedia: async (mediaId, input) =>
    (await adapterFor('admin')).updateMedia(mediaId, input),
  deleteMedia: async (mediaId) => (await adapterFor('admin')).deleteMedia(mediaId),
  moveMedia: async (mediaId, direction) =>
    (await adapterFor('admin')).moveMedia(mediaId, direction),
  uploadMedia: async (input, options) =>
    (await adapterFor('admin')).uploadMedia(input, options),
}

/** Realtime subscriptions; adapters must clean up on unsubscribe. */
export const realtime = {
  subscribeTeam: (teamId, handlers) => {
    if (!isMockMode()) return supabaseRealtime.subscribeTeam(teamId, handlers)
    return deferredMockCall((module) => module.mockRealtime.subscribeTeam(teamId, handlers))
  },
  // Admin channels (admin:overview / admin:feed / admin:team:<id>) per the
  // T11 contract in ./realtime.js; screens treat events as refetch hints.
  subscribeAdmin: (channel, handlers) => {
    if (!isMockMode()) return supabaseRealtime.subscribeAdmin(channel, handlers)
    return deferredMockCall((module) =>
      module.mockRealtime.subscribeAdmin(channel, handlers),
    )
  },
}
