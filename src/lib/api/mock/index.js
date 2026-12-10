/**
 * Mock adapter entry point (`VITE_USE_MOCKS=1`).
 *
 * T07/T09 extend this folder with game fixtures and a mock game adapter; keep
 * the exports here as the single import surface for `src/lib/api/index.js`.
 */
export { mockAuth, resetMockAuth, resetMockTeamAccess, MOCK_AUTH_ERRORS } from './auth.js'
export { mockGame, resetMockGame } from './game.js'
export {
  getMockAcceptedAnswerRows,
  getMockAcceptedAnswers,
  getMockContentQuestions,
  getMockContentSections,
  getMockGameConfig,
  getMockMedia,
  getMockStoryPages,
  getMockUploads,
  resetMockContent,
  resetMockGameConfig,
} from './content.js'
export { emitMockAdminEvent, emitMockTeamEvent, mockRealtime, resetMockRealtime } from './realtime.js'
export {
  mockAdmin,
  resetMockAdmin,
  getMockAdminActions,
  clearMockAdminActions,
  MOCK_ADMIN_ERRORS,
  MOCK_ADMIN_SESSION,
} from './admin.js'
export { DEMO_TEAMS, MOCK_ADMIN_KEY, MOCK_JOIN_CODE, MOCK_REGISTRATION_OPEN } from './fixtures.js'
export { MOCK_SECTION_IDS } from './game-fixtures.js'
