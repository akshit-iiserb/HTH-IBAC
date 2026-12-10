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
import {
  assertMockParentsActivatable,
  cloneContentValue,
  contentValidationError,
  countMockActiveChildren,
  countMockChildren,
  findMockQuestion,
  findMockSection,
  getMockContentQuestions,
  getMockContentSections,
  getMockAcceptedAnswers,
  nextMockContentId,
  resetMockContent,
  validateMockQuestionCandidate,
  validateMockSectionCandidate,
} from './content.js'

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
  content: 'Could not load the content. Check your connection and retry.',
  sectionSave: 'Could not save this section. Check the details and try again.',
  questionSave: 'Could not save this question. Check the details and try again.',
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

/* ------------------------------------------------------------------ */
/* Content editor (T19): sections + questions                          */
/*                                                                     */
/* Rows live in the shared content store (`./content.js`) so contestant */
/* reads in `./game.js` see an edit in the same session, exactly like */
/* the Supabase tables. Audit rows mirror the T18 triggers: action    */
/* `create_section` / `update_section` / `create_question` /           */
/* `update_question`, target_type the table name, and the trigger's    */
/* details shape (activation transition included; a create logs       */
/* `previous_is_active: null`). `deleteSection` is a deactivation      */
/* UPDATE, so it logs `update_section` — there is no hard-delete path. */
/* Validation errors thrown by `./content.js` keep their readable     */
/* message, `.field` and SQLSTATE-shaped `.code`; anything else is    */
/* rethrown untouched by the callers below.                           */
/* ------------------------------------------------------------------ */

function requireContentSession() {
  if (!readSession()) throw new Error(MOCK_ADMIN_ERRORS.session)
}

function contentInputValue(input, snake, camel) {
  if (!input || typeof input !== 'object') return undefined
  if (snake in input) return input[snake]
  if (camel && camel in input) return input[camel]
  return undefined
}

function hasContentInput(input, snake, camel) {
  return contentInputValue(input, snake, camel) !== undefined
}

function toIntOrNull(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? Math.trunc(number) : NaN
}

function toNumberOrNull(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : NaN
}

/** 'up' / 'down' (also -1 / 1, { direction }) -> -1 / 1, else 0. */
export function normalizeMoveDirection(direction) {
  let value = direction
  if (value && typeof value === 'object') {
    value = value.direction ?? value.delta ?? value.move
  }
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    if (text === 'up' || text === 'previous' || text === 'prev') return -1
    if (text === 'down' || text === 'next') return 1
  }
  const number = Number(value)
  if (number < 0) return -1
  if (number > 0) return 1
  return 0
}

function sectionCounts(sectionId) {
  const rows = getMockContentQuestions().filter((q) => q.section_id === sectionId)
  return {
    question_count: rows.length,
    active_question_count: rows.filter((q) => q.is_active).length,
    main_question_count: rows.filter((q) => !q.parent_id).length,
    active_main_count: rows.filter((q) => !q.parent_id && q.is_active).length,
  }
}

function sectionRow(row) {
  return { ...cloneContentValue(row), ...sectionCounts(row.id) }
}

function questionRow(row) {
  const aliases = getMockAcceptedAnswers()[String(row.id ?? '')]
  return {
    ...cloneContentValue(row),
    has_accepted_answers: Array.isArray(aliases) && aliases.length > 0,
    accepted_answer_count: Array.isArray(aliases) ? aliases.length : 0,
    child_count: countMockChildren(row.id),
    active_child_count: countMockActiveChildren(row.id),
  }
}

function sortedSections() {
  return [...getMockContentSections()].sort(
    (a, b) => a.sort_order - b.sort_order || String(a.id).localeCompare(String(b.id)),
  )
}

function sortedQuestions(rows) {
  return [...rows].sort(
    (a, b) =>
      a.sort_order - b.sort_order ||
      String(a.parent_id ?? '').localeCompare(String(b.parent_id ?? '')) ||
      String(a.id).localeCompare(String(b.id)),
  )
}

function nextSectionSortOrder() {
  const rows = getMockContentSections()
  return rows.length ? Math.max(...rows.map((r) => Number(r.sort_order) || 0)) + 1 : 1
}

function nextQuestionSortOrder(sectionId, parentId) {
  const siblings = getMockContentQuestions().filter(
    (q) => q.section_id === sectionId && (q.parent_id ?? null) === (parentId ?? null),
  )
  return siblings.length
    ? Math.max(...siblings.map((r) => Number(r.sort_order) || 0)) + 1
    : 1
}

function sectionAuditDetails(row, previousIsActive) {
  return {
    slug: row.slug,
    title: row.title,
    sort_order: row.sort_order,
    progression: row.progression,
    is_active: Boolean(row.is_active),
    previous_is_active: previousIsActive,
  }
}

function questionAuditDetails(row, previousIsActive) {
  return {
    title: row.title,
    section_id: row.section_id,
    parent_id: row.parent_id ?? null,
    check_mode: row.check_mode,
    requires_answer: Boolean(row.requires_answer),
    has_pointing_task: Boolean(row.has_pointing_task),
    pointing_bonus: row.pointing_bonus,
    is_active: Boolean(row.is_active),
    previous_is_active: previousIsActive,
  }
}

function buildSectionCandidate(input, existing = null) {
  const now = new Date().toISOString()
  const candidate = existing
    ? { ...existing }
    : {
        id: nextMockContentId(),
        slug: '',
        title: '',
        intro_md: '',
        sort_order: nextSectionSortOrder(),
        progression: 'sequential',
        is_active: false,
        created_at: now,
        updated_at: now,
      }
  if (hasContentInput(input, 'slug')) candidate.slug = String(contentInputValue(input, 'slug') ?? '').trim()
  if (hasContentInput(input, 'title')) candidate.title = String(contentInputValue(input, 'title') ?? '').trim()
  if (hasContentInput(input, 'intro_md', 'introMd')) {
    candidate.intro_md = contentInputValue(input, 'intro_md', 'introMd') == null
      ? ''
      : String(contentInputValue(input, 'intro_md', 'introMd'))
  }
  if (hasContentInput(input, 'sort_order', 'sortOrder')) {
    candidate.sort_order = toIntOrNull(contentInputValue(input, 'sort_order', 'sortOrder'))
  }
  if (hasContentInput(input, 'progression')) {
    candidate.progression = String(contentInputValue(input, 'progression') ?? '')
  }
  if (hasContentInput(input, 'is_active', 'isActive')) {
    candidate.is_active = Boolean(contentInputValue(input, 'is_active', 'isActive'))
  }
  return candidate
}

function buildQuestionCandidate(input, existing = null) {
  const now = new Date().toISOString()
  const candidate = existing
    ? { ...cloneContentValue(existing) }
    : {
        id: nextMockContentId(),
        section_id: null,
        parent_id: null,
        sort_order: 1,
        title: '',
        prompt_md: '',
        points: 0,
        max_attempts: null,
        check_mode: 'auto',
        requires_answer: true,
        has_pointing_task: false,
        pointing_bonus: 0,
        solution_meta: null,
        map_x: null,
        map_y: null,
        map_label: null,
        is_active: false,
        created_at: now,
        updated_at: now,
      }
  const pick = (snake, camel) => contentInputValue(input, snake, camel)
  if (hasContentInput(input, 'section_id', 'sectionId')) {
    const value = pick('section_id', 'sectionId')
    candidate.section_id = value == null || value === '' ? null : String(value)
  }
  if (hasContentInput(input, 'parent_id', 'parentId')) {
    const value = pick('parent_id', 'parentId')
    candidate.parent_id = value == null || value === '' ? null : String(value)
  }
  if (hasContentInput(input, 'sort_order', 'sortOrder')) {
    candidate.sort_order = toIntOrNull(pick('sort_order', 'sortOrder'))
  } else if (!existing) {
    candidate.sort_order = nextQuestionSortOrder(candidate.section_id, candidate.parent_id)
  }
  if (hasContentInput(input, 'title')) candidate.title = String(pick('title') ?? '').trim()
  if (hasContentInput(input, 'prompt_md', 'promptMd')) {
    candidate.prompt_md = pick('prompt_md', 'promptMd') == null ? '' : String(pick('prompt_md', 'promptMd'))
  }
  if (hasContentInput(input, 'points')) candidate.points = toIntOrNull(pick('points'))
  if (hasContentInput(input, 'max_attempts', 'maxAttempts')) {
    candidate.max_attempts = toIntOrNull(pick('max_attempts', 'maxAttempts'))
  }
  if (hasContentInput(input, 'check_mode', 'checkMode')) {
    candidate.check_mode = String(pick('check_mode', 'checkMode') ?? '')
  }
  if (hasContentInput(input, 'requires_answer', 'requiresAnswer')) {
    candidate.requires_answer = Boolean(pick('requires_answer', 'requiresAnswer'))
  }
  if (hasContentInput(input, 'has_pointing_task', 'hasPointingTask')) {
    candidate.has_pointing_task = Boolean(pick('has_pointing_task', 'hasPointingTask'))
  }
  if (hasContentInput(input, 'pointing_bonus', 'pointingBonus')) {
    candidate.pointing_bonus = toIntOrNull(pick('pointing_bonus', 'pointingBonus'))
  }
  if (hasContentInput(input, 'solution_meta', 'solutionMeta')) {
    const value = pick('solution_meta', 'solutionMeta')
    candidate.solution_meta =
      value && typeof value === 'object' && !Array.isArray(value)
        ? cloneContentValue(value)
        : null
  }
  if (hasContentInput(input, 'map_x', 'mapX')) candidate.map_x = toNumberOrNull(pick('map_x', 'mapX'))
  if (hasContentInput(input, 'map_y', 'mapY')) candidate.map_y = toNumberOrNull(pick('map_y', 'mapY'))
  if (hasContentInput(input, 'map_label', 'mapLabel')) {
    const value = pick('map_label', 'mapLabel')
    candidate.map_label = value == null || String(value).trim() === '' ? null : String(value)
  }
  if (hasContentInput(input, 'is_active', 'isActive')) {
    candidate.is_active = Boolean(pick('is_active', 'isActive'))
  }
  return candidate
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

  /* ---------------- Content: sections (T19) ---------------- */

  /** All sections (active and inactive), in editor order, with counts. */
  async listSections() {
    requireContentSession()
    return sortedSections().map(sectionRow)
  },

  async getSection(sectionId) {
    requireContentSession()
    const row = findMockSection(sectionId)
    if (!row) throw contentValidationError('Section not found.', 'id', 'validation')
    return sectionRow(row)
  },

  /** Create defaults inactive (editor contract: draft, then activate). */
  async createSection(input = {}) {
    requireContentSession()
    const candidate = buildSectionCandidate(input)
    validateMockSectionCandidate(candidate)
    getMockContentSections().push(candidate)
    recordAdminAction({
      action: 'create_section',
      targetType: 'sections',
      targetId: candidate.id,
      details: sectionAuditDetails(candidate, null),
    })
    return sectionRow(candidate)
  },

  async updateSection(sectionId, input = {}) {
    requireContentSession()
    const existing = findMockSection(sectionId)
    if (!existing) throw contentValidationError('Section not found.', 'id', 'validation')
    const candidate = buildSectionCandidate(input, existing)
    validateMockSectionCandidate(candidate, existing.id)
    const previousIsActive = Boolean(existing.is_active)
    candidate.updated_at = new Date().toISOString()
    Object.assign(existing, candidate)
    recordAdminAction({
      action: 'update_section',
      targetType: 'sections',
      targetId: existing.id,
      details: sectionAuditDetails(existing, previousIsActive),
    })
    return sectionRow(existing)
  },

  /** Soft delete: deactivate only. Progress/history rows are untouched. */
  async deleteSection(sectionId) {
    requireContentSession()
    const existing = findMockSection(sectionId)
    if (!existing) throw contentValidationError('Section not found.', 'id', 'validation')
    if (existing.is_active) {
      const previousIsActive = true
      existing.is_active = false
      existing.updated_at = new Date().toISOString()
      recordAdminAction({
        action: 'update_section',
        targetType: 'sections',
        targetId: existing.id,
        details: sectionAuditDetails(existing, previousIsActive),
      })
    }
    return sectionRow(existing)
  },

  /** Swap sort_order with the neighbouring section ('up' / 'down'). */
  async moveSection(sectionId, direction) {
    requireContentSession()
    const delta = normalizeMoveDirection(direction)
    if (!delta) {
      throw contentValidationError('Move direction must be up or down.', 'direction', 'validation')
    }
    const existing = findMockSection(sectionId)
    if (!existing) throw contentValidationError('Section not found.', 'id', 'validation')
    const ordered = sortedSections()
    const index = ordered.findIndex((row) => row.id === existing.id)
    const neighbor = ordered[index + delta]
    if (!neighbor) return sectionRow(existing)
    const previous = new Map([
      [existing.id, Boolean(existing.is_active)],
      [neighbor.id, Boolean(neighbor.is_active)],
    ])
    const swap = existing.sort_order
    existing.sort_order = neighbor.sort_order
    neighbor.sort_order = swap
    const now = new Date().toISOString()
    existing.updated_at = now
    neighbor.updated_at = now
    for (const row of [existing, neighbor]) {
      recordAdminAction({
        action: 'update_section',
        targetType: 'sections',
        targetId: row.id,
        details: sectionAuditDetails(row, previous.get(row.id)),
      })
    }
    return sectionRow(existing)
  },

  /* ---------------- Content: questions (T19) ---------------- */

  /**
   * Questions (optionally one section's), editor order. Each row carries
   * `has_accepted_answers` / `accepted_answer_count` derived from the mock
   * answers table (never the alias text) plus child counts for mains.
   */
  async listQuestions(sectionId = null) {
    requireContentSession()
    const rows = getMockContentQuestions().filter(
      (row) => sectionId == null || sectionId === '' || row.section_id === String(sectionId),
    )
    return sortedQuestions(rows).map(questionRow)
  },

  async getQuestion(questionId) {
    requireContentSession()
    const row = findMockQuestion(questionId)
    if (!row) throw contentValidationError('Question not found.', 'id', 'validation')
    return questionRow(row)
  },

  /**
   * Create defaults inactive. An explicitly active create is validated as a
   * whole (T18 rules) and leaves no row behind when it fails.
   */
  async createQuestion(input = {}) {
    requireContentSession()
    const candidate = buildQuestionCandidate(input)
    const pool = [...getMockContentQuestions(), candidate]
    validateMockQuestionCandidate(candidate, pool)
    // Creating a sub-question re-validates its parent (T18): an 8th active
    // child under an active S3 main is refused here, not just on update.
    assertMockParentsActivatable([candidate.parent_id], pool)
    getMockContentQuestions().push(candidate)
    recordAdminAction({
      action: 'create_question',
      targetType: 'questions',
      targetId: candidate.id,
      details: questionAuditDetails(candidate, null),
    })
    return questionRow(candidate)
  },

  async updateQuestion(questionId, input = {}) {
    requireContentSession()
    const existing = findMockQuestion(questionId)
    if (!existing) throw contentValidationError('Question not found.', 'id', 'validation')
    const candidate = buildQuestionCandidate(input, existing)
    const pool = getMockContentQuestions().map((row) =>
      row.id === existing.id ? candidate : row,
    )
    validateMockQuestionCandidate(candidate, pool)
    assertMockParentsActivatable([existing.parent_id, candidate.parent_id], pool)
    const previousIsActive = Boolean(existing.is_active)
    candidate.updated_at = new Date().toISOString()
    Object.assign(existing, candidate)
    recordAdminAction({
      action: 'update_question',
      targetType: 'questions',
      targetId: existing.id,
      details: questionAuditDetails(existing, previousIsActive),
    })
    return questionRow(existing)
  },

  /** Activate/deactivate one question through the same validated update. */
  async setQuestionActive(questionId, active) {
    requireContentSession()
    const wants =
      active && typeof active === 'object'
        ? Boolean(active.is_active ?? active.isActive ?? active.active)
        : Boolean(active)
    const existing = findMockQuestion(questionId)
    if (!existing) throw contentValidationError('Question not found.', 'id', 'validation')
    if (Boolean(existing.is_active) === wants) return questionRow(existing)
    return mockAdmin.updateQuestion(questionId, { is_active: wants })
  },

  /** Swap sort_order with the neighbouring sibling (same parent/section). */
  async moveQuestion(questionId, direction) {
    requireContentSession()
    const delta = normalizeMoveDirection(direction)
    if (!delta) {
      throw contentValidationError('Move direction must be up or down.', 'direction', 'validation')
    }
    const existing = findMockQuestion(questionId)
    if (!existing) throw contentValidationError('Question not found.', 'id', 'validation')
    const siblings = sortedQuestions(
      getMockContentQuestions().filter(
        (row) =>
          row.section_id === existing.section_id &&
          (row.parent_id ?? null) === (existing.parent_id ?? null),
      ),
    )
    const index = siblings.findIndex((row) => row.id === existing.id)
    const neighbor = siblings[index + delta]
    if (!neighbor) return questionRow(existing)
    const previous = new Map([
      [existing.id, Boolean(existing.is_active)],
      [neighbor.id, Boolean(neighbor.is_active)],
    ])
    const swap = existing.sort_order
    existing.sort_order = neighbor.sort_order
    neighbor.sort_order = swap
    const now = new Date().toISOString()
    existing.updated_at = now
    neighbor.updated_at = now
    for (const row of [existing, neighbor]) {
      recordAdminAction({
        action: 'update_question',
        targetType: 'questions',
        targetId: row.id,
        details: questionAuditDetails(row, previous.get(row.id)),
      })
    }
    return questionRow(existing)
  },
}

/**
 * Test/dev helper: forget the stored admin session and the action log, and
 * restore the shared content store to its fixture seed (T19) so content
 * edits cannot leak between tests that reset only the admin side.
 */
export function resetMockAdmin() {
  clearSession()
  clearMockAdminActions()
  resetMockContent()
}
