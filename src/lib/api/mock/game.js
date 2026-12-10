import {
  isSectionComplete,
  nextAttemptState,
  normalizeAnswer,
} from '../../game-logic.js'
import { getMockTeamSnapshot, mockAuth, touchMockTeamSeen } from './auth.js'
import { emitMockAdminEvent, emitMockTeamEvent } from './realtime.js'
import { MOCK_MAP, MOCK_TEAM_SEEDS } from './game-fixtures.js'
import {
  findMockQuestion,
  findMockSection,
  getMockAcceptedAnswers,
  getMockContentQuestions,
  getMockContentSections,
  getMockGameConfig,
  getMockMedia,
  getMockStoryPages,
  resetMockContent,
} from './content.js'

/**
 * In-memory game adapter for `VITE_USE_MOCKS=1`.
 *
 * It mirrors the SQL game layer in `supabase_schema.sql`: the read model
 * (`get_team_state`, `get_section_content`) and the answer engine
 * (`submit_answer`, `complete_story_hop`, `request_pointing`). Same
 * visibility rules (section unlock, open vs sequential progression, S3 child
 * sequencing), same payload shapes, same spoiler gate and the same attempt
 * state machine via `src/lib/game-logic.js`. The team is derived from the mock
 * session, never from an argument, like `auth.uid()`.
 */

/**
 * Accepted answers, mirroring `supabase/seed.sql`.
 *
 * The read model never returns these; only the mock "server" compares them,
 * exactly like `accepted_answers` stays behind the SQL RPC. The live map now
 * lives in the shared content store (`./content.js`, T19): admin content
 * edits change the sections/questions this module serves, and this export
 * keeps the same object identity across `resetMockContent()`.
 */
export const MOCK_ACCEPTED_ANSWERS = getMockAcceptedAnswers()

function nowIso() {
  return new Date().toISOString()
}

function createTeamStates() {
  const states = new Map()
  for (const [teamId, seed] of Object.entries(MOCK_TEAM_SEEDS)) {
    states.set(teamId, {
      unlocks: new Map(seed.unlocks.map((unlock) => [unlock.section_id, unlock.unlocked_at])),
      progress: new Map(
        seed.progress.map(([questionId, row]) => [
          questionId,
          {
            status: 'available',
            attempts_used: 0,
            pointing_status: 'none',
            points_awarded: 0,
            solved_at: null,
            ...row,
          },
        ]),
      ),
      submissions: seed.submissions.map((submission) => ({ ...submission })),
    })
  }
  return states
}

let teamStates = createTeamStates()
let submissionCount = 0
const GAME_STATE_KEY = 'hth.mock.gameState'

function gameStorage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function serializeTeamStates() {
  const entries = []
  for (const [teamId, state] of teamStates) {
    entries.push([
      teamId,
      {
        unlocks: [...state.unlocks.entries()],
        progress: [...state.progress.entries()],
        submissions: state.submissions,
      },
    ])
  }
  return { submissionCount, teams: entries }
}

function writeTeamStates() {
  try {
    gameStorage()?.setItem(GAME_STATE_KEY, JSON.stringify(serializeTeamStates()))
  } catch {
    // Persistence is best effort in mock mode.
  }
}

function clearTeamStatesStorage() {
  try {
    gameStorage()?.removeItem(GAME_STATE_KEY)
  } catch {
    // Ignore when storage is unavailable.
  }
}

function syncTeamStates() {
  try {
    const raw = gameStorage()?.getItem(GAME_STATE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw)
    if (!parsed || !Array.isArray(parsed.teams)) return
    const next = new Map()
    for (const [teamId, state] of parsed.teams) {
      if (typeof teamId !== 'string' || !state) continue
      next.set(teamId, {
        unlocks: new Map(Array.isArray(state.unlocks) ? state.unlocks : []),
        progress: new Map(Array.isArray(state.progress) ? state.progress : []),
        submissions: Array.isArray(state.submissions) ? state.submissions : [],
      })
    }
    teamStates = next
    if (Number.isFinite(parsed.submissionCount)) submissionCount = parsed.submissionCount
  } catch {
    // Keep current in-memory state when storage is unreadable.
  }
}

function nextSubmissionId() {
  submissionCount += 1
  return `mock-submission-${String(submissionCount).padStart(6, '0')}`
}

function activeSections() {
  return getMockContentSections().filter((section) => section.is_active).sort(
    (a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id),
  )
}

function firstSectionId() {
  return activeSections()[0]?.id ?? null
}

async function currentUser() {
  const session = await mockAuth.getSession()
  if (!session?.user) throw new Error('Sign in to continue.')
  return session.user
}

function ensureTeamState(user) {
  let state = teamStates.get(user.id)
  if (!state) {
    // Registration unlocks the first active section (provision_team in SQL).
    const sectionId = firstSectionId()
    state = {
      unlocks: new Map(sectionId ? [[sectionId, nowIso()]] : []),
      progress: new Map(),
      submissions: [],
    }
    teamStates.set(user.id, state)
    writeTeamStates()
  }
  return state
}

function isSolved(state, questionId) {
  return state.progress.get(questionId)?.status === 'solved'
}

/** Mirror of `public.is_question_visible`: unlock, progression, child sequence. */
function isQuestionVisible(state, question) {
  const section = findMockSection(question.section_id)
  if (!question.is_active || !section?.is_active) return false
  if (!state.unlocks.has(question.section_id)) return false

  if (!question.parent_id) {
    if (section.progression === 'open') return true
    if (isSolved(state, question.id)) return true
    const firstUnsolved = getMockContentQuestions().filter(
      (candidate) =>
        candidate.section_id === question.section_id &&
        candidate.is_active &&
        !candidate.parent_id &&
        !isSolved(state, candidate.id),
    ).sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))[0]
    return firstUnsolved?.id === question.id
  }

  const parent = findMockQuestion(question.parent_id)
  if (!parent || !isQuestionVisible(state, parent)) return false
  if (isSolved(state, question.id)) return true
  const firstUnsolved = getMockContentQuestions().filter(
    (candidate) =>
      candidate.parent_id === question.parent_id &&
      candidate.is_active &&
      !isSolved(state, candidate.id),
  ).sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))[0]
  return firstUnsolved?.id === question.id
}

function hasPendingAnswer(state, questionId) {
  return state.submissions.some(
    (submission) =>
      submission.question_id === questionId &&
      submission.kind === 'answer' &&
      submission.status === 'pending',
  )
}

/** Progress status with `pending` layered on while a submission awaits review. */
function statusOf(state, question) {
  const stored = state.progress.get(question.id)?.status ?? 'available'
  if (stored === 'solved' || stored === 'failed') return stored
  return hasPendingAnswer(state, question.id) ? 'pending' : 'available'
}

function reviewNoteOf(state, question) {
  const latest = state.submissions
    .filter(
      (submission) => submission.question_id === question.id && submission.kind === 'answer',
    )
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))[0]
  return latest?.review_note ?? null
}

function storyPagesOf(questionId) {
  // T20: story pages + media live in the shared content store, so an admin
  // edit is what teams read in the same session (fixtures stay pristine).
  return getMockStoryPages().filter((page) => page.question_id === questionId)
    .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))
    .map((page) => ({
      id: page.id,
      sort_order: page.sort_order,
      title: page.title,
      body_md: page.body_md,
      media: mediaFor({ storyPageId: page.id }),
    }))
}

function mediaFor({ questionId = null, storyPageId = null } = {}) {
  return getMockMedia().filter((item) =>
    storyPageId
      ? item.story_page_id === storyPageId
      : item.question_id === questionId && !item.story_page_id,
  )
    .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))
    .map((item) => ({
      id: item.id,
      url: item.url,
      alt: item.alt,
      sort_order: item.sort_order,
    }))
}

function answerAvailable(state, question) {
  if (question.parent_id) return true
  const children = getMockContentQuestions().filter(
    (candidate) => candidate.parent_id === question.id && candidate.is_active,
  )
  if (!children.length) return true
  return children.every((child) => isSolved(state, child.id))
}

function childrenTotal(question) {
  return getMockContentQuestions().filter(
    (candidate) => candidate.parent_id === question.id && candidate.is_active,
  ).length
}

function childrenSolved(state, question) {
  return getMockContentQuestions().filter(
    (candidate) =>
      candidate.parent_id === question.id &&
      candidate.is_active &&
      isSolved(state, candidate.id),
  ).length
}

function questionPayload(state, question) {
  const progress = state.progress.get(question.id)
  const solved = progress?.status === 'solved'
  const payload = {
    id: question.id,
    parent_id: question.parent_id,
    sort_order: question.sort_order,
    title: question.title,
    prompt_md: question.prompt_md,
    points: question.points,
    max_attempts: question.max_attempts,
    attempts_used: progress?.attempts_used ?? 0,
    status: statusOf(state, question),
    pointing_status: progress?.pointing_status ?? 'none',
    review_note: reviewNoteOf(state, question),
    requires_answer: question.requires_answer,
    has_pointing_task: question.has_pointing_task,
    pointing_bonus: question.pointing_bonus,
    answer_available: answerAvailable(state, question),
    children_total: childrenTotal(question),
    children_solved: childrenSolved(state, question),
    story_pages: storyPagesOf(question.id),
    media: mediaFor({ questionId: question.id }),
  }
  if (solved && question.solution_meta) payload.solution_meta = question.solution_meta
  return payload
}

function sectionStatus(state, section) {
  if (!state.unlocks.has(section.id)) return 'locked'
  const mains = getMockContentQuestions().filter(
    (question) =>
      question.section_id === section.id && question.is_active && !question.parent_id,
  )
  return mains.every((main) => isSolved(state, main.id)) ? 'completed' : 'unlocked'
}

/** `get_section_content` ordering: main, its children in order, next main. */
function visibleQuestions(state, sectionId) {
  return getMockContentQuestions().filter(
    (question) =>
      question.section_id === sectionId &&
      isQuestionVisible(state, question),
  ).sort((a, b) => {
    const aMain = a.parent_id ? findMockQuestion(a.parent_id) : a
    const bMain = b.parent_id ? findMockQuestion(b.parent_id) : b
    const aKey = aMain?.sort_order ?? a.sort_order
    const bKey = bMain?.sort_order ?? b.sort_order
    if (aKey !== bKey) return aKey - bKey
    const aIsChild = a.parent_id ? 1 : 0
    const bIsChild = b.parent_id ? 1 : 0
    if (aIsChild !== bIsChild) return aIsChild - bIsChild
    if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order
    return a.id.localeCompare(b.id)
  })
}

function mapPayload(state, sectionId) {
  const solvedPoints = getMockContentQuestions().filter((question) => {
    const main = question.parent_id ? findMockQuestion(question.parent_id) : null
    return (
      question.section_id === sectionId &&
      main &&
      isSolved(state, question.id) &&
      question.map_x != null &&
      question.map_y != null
    )
  })
    .map((question) => ({ question, main: findMockQuestion(question.parent_id) }))
    .sort(
      (a, b) =>
        a.main.sort_order - b.main.sort_order ||
        a.question.sort_order - b.question.sort_order ||
        a.question.id.localeCompare(b.question.id),
    )

  const points = solvedPoints.map(({ question, main }) => ({
    question_id: question.id,
    main_question_id: main.id,
    x: question.map_x,
    y: question.map_y,
    label: question.map_label,
    sort_order: question.sort_order,
  }))

  const groups = new Map()
  for (const { main } of solvedPoints) {
    if (!groups.has(main.id)) {
      groups.set(main.id, { main, segments: [] })
    }
  }
  for (let index = 0; index < solvedPoints.length - 1; index += 1) {
    const current = solvedPoints[index]
    const next = solvedPoints[index + 1]
    if (current.main.id !== next.main.id) continue
    groups.get(current.main.id).segments.push({
      x1: current.question.map_x,
      y1: current.question.map_y,
      x2: next.question.map_x,
      y2: next.question.map_y,
    })
  }

  const lines = [...groups.values()]
    .filter(({ segments }) => segments.length > 0)
    .sort((a, b) => a.main.sort_order - b.main.sort_order)
    .map(({ main, segments }) => ({
      main_question_id: main.id,
      label: main.title,
      segments,
    }))

  // T21: map settings come from the shared config store, so an admin edit
  // in the settings screen is what the overlay reads in the same session.
  const config = getMockGameConfig()
  return {
    image_url: config.map_image_url ?? MOCK_MAP.image_url,
    width: config.map_width ?? MOCK_MAP.width,
    height: config.map_height ?? MOCK_MAP.height,
    points,
    lines,
  }
}

/* ------------------------------------------------------------------------- */
/* Answer engine helpers (mirror the T08 SQL RPCs)                            */
/* ------------------------------------------------------------------------- */

/** The JSON shape every answer-engine RPC returns (supabase/README.md 8). */
function reply(result, attemptsLeft, pointsAwarded, message, reviewNote = null) {
  return {
    result,
    attempts_left: attemptsLeft,
    points_awarded: pointsAwarded,
    message,
    review_note: reviewNote,
  }
}

function locked(message, attemptsLeft = null) {
  return reply('locked', attemptsLeft, 0, message)
}

function activeQuestion(questionId) {
  const question = findMockQuestion(questionId)
  const section = question ? findMockSection(question.section_id) : null
  if (!question?.is_active || !section?.is_active) return null
  return { question, section }
}

function attemptsLeftFor(question, progress) {
  if (question.max_attempts == null) return null
  return Math.max(question.max_attempts - (progress?.attempts_used ?? 0), 0)
}

function childrenLeft(state, question) {
  return getMockContentQuestions().filter(
    (candidate) =>
      candidate.parent_id === question.id &&
      candidate.is_active &&
      !isSolved(state, candidate.id),
  ).length
}

/** `insert into progress ... on conflict do nothing` then read the row. */
function ensureProgressRow(state, questionId) {
  if (!state.progress.has(questionId)) {
    state.progress.set(questionId, {
      status: 'available',
      attempts_used: 0,
      pointing_status: 'none',
      points_awarded: 0,
      solved_at: null,
    })
  }
  return state.progress.get(questionId)
}

/**
 * Mirror of `complete_section_if_done`: unlock the next active section once
 * every active main question of `sectionId` is solved.
 * @returns {string|null} the unlocked section id
 */
function completeSectionIfDone(state, sectionId) {
  const section = findMockSection(sectionId)
  if (!section) return null
  const complete = isSectionComplete(
    getMockContentQuestions().filter(
      (question) =>
        question.section_id === sectionId && question.is_active && !question.parent_id,
    ).map((main) => ({ status: isSolved(state, main.id) ? 'solved' : 'available' })),
  )
  if (!complete) return null

  const next = activeSections().find(
    (candidate) =>
      candidate.sort_order > section.sort_order ||
      (candidate.sort_order === section.sort_order && candidate.id > section.id),
  )
  if (!next) return null
  if (!state.unlocks.has(next.id)) state.unlocks.set(next.id, nowIso())
  return next.id
}

export const mockGame = {
  /**
   * Touch the signed-in team's last-seen stamp (mirrors the `heartbeat()`
   * RPC). No-ops when signed out; never throws.
   */
  async heartbeat() {
    const session = await mockAuth.getSession().catch(() => null)
    if (session?.user?.id) touchMockTeamSeen(session.user.id)
  },

  /**
   * Menu state. Mirrors `get_team_state()`: every active section with its
   * lock status, totals and map availability.
   * @returns {Promise<object>}
   */
  async getTeamState() {
    syncTeamStates()
    const user = await currentUser()
    const state = ensureTeamState(user)

    const sections = activeSections().map((section) => ({
      id: section.id,
      slug: section.slug,
      title: section.title,
      sort_order: section.sort_order,
      progression: section.progression,
      status: sectionStatus(state, section),
      unlocked_at: state.unlocks.get(section.id) ?? null,
      intro_md: state.unlocks.has(section.id) ? section.intro_md : null,
    }))

    let solved = 0
    let points = 0
    for (const row of state.progress.values()) {
      if (row.status !== 'solved') continue
      solved += 1
      points += row.points_awarded ?? 0
    }

    const revealedPoints = getMockContentQuestions().filter((question) => {
      const progress = state.progress.get(question.id)
      return (
        progress?.status === 'solved' &&
        question.parent_id &&
        question.map_x != null &&
        question.map_y != null
      )
    }).length

    return {
      team: { display_name: user.displayName, username: user.username },
      sections,
      totals: { solved_count: solved, points },
      map: { available: revealedPoints > 0, revealed_points: revealedPoints },
    }
  },

  /**
   * One section's visible content. Mirrors `get_section_content(uuid)`,
   * including the documented locked/not_found payloads.
   * @param {string} sectionId
   * @returns {Promise<object>}
   */
  async getSectionContent(sectionId) {
    syncTeamStates()
    const user = await currentUser()
    const state = ensureTeamState(user)

    const section = findMockSection(sectionId)
    if (!section?.is_active) {
      return { error: 'not_found', message: 'Section not found.' }
    }
    if (!state.unlocks.has(section.id)) {
      return { error: 'locked', message: 'This section is locked for your team.' }
    }

    // Materialize progress rows for visible questions, `on conflict do nothing`.
    let materialized = false
    for (const question of getMockContentQuestions()) {
      if (
        question.section_id === section.id &&
        question.is_active &&
        isQuestionVisible(state, question) &&
        !state.progress.has(question.id)
      ) {
        state.progress.set(question.id, {
          status: 'available',
          attempts_used: 0,
          pointing_status: 'none',
          points_awarded: 0,
          solved_at: null,
        })
        materialized = true
      }
    }
    if (materialized) writeTeamStates()

    return {
      section: {
        id: section.id,
        slug: section.slug,
        title: section.title,
        intro_md: section.intro_md,
        sort_order: section.sort_order,
        progression: section.progression,
      },
      questions: visibleQuestions(state, section.id).map((question) =>
        questionPayload(state, question),
      ),
      map: mapPayload(state, section.id),
    }
  },

  /**
   * Attempt an answer. Mirrors `submit_answer(uuid, text)`: visibility and
   * lock checks first, then one attempt is consumed, then either an admin
   * review is queued or the answer is auto-checked against the aliases.
   * @param {string} questionId
   * @param {string} answer
   * @returns {Promise<{result: 'solved'|'pending'|'wrong'|'locked', attempts_left: number|null, points_awarded: number, message: string, review_note: string|null}>}
   */
  async submitAnswer(questionId, answer) {
    syncTeamStates()
    const user = await currentUser()
    const state = ensureTeamState(user)

    const found = activeQuestion(questionId)
    if (!found) return locked('Question not found or no longer available.')
    const { question } = found
    if (!state.unlocks.has(question.section_id)) {
      return locked('This section is locked for your team.')
    }
    if (!isQuestionVisible(state, question)) {
      return locked('This question is not available yet.')
    }

    const progress = ensureProgressRow(state, questionId)
    const attemptsLeft = () => attemptsLeftFor(question, progress)

    if (progress.status === 'solved') return locked('This question is already solved.', attemptsLeft())
    if (progress.status === 'failed') {
      return locked('No attempts left - this question is locked.', 0)
    }
    if (hasPendingAnswer(state, questionId)) {
      return locked('Your answer is waiting for an organizer to review it.', attemptsLeft())
    }
    if (question.max_attempts != null && progress.attempts_used >= question.max_attempts) {
      return locked('No attempts left - this question is locked.', 0)
    }
    if (!question.requires_answer) {
      return locked('This hop has no answer - use Continue.', attemptsLeft())
    }
    if (childrenLeft(state, question) > 0) {
      return locked('Solve all sub-questions before answering the main question.', attemptsLeft())
    }
    if (!String(answer ?? '').trim() || !normalizeAnswer(answer)) {
      return reply('wrong', attemptsLeft(), 0, 'Enter an answer.')
    }

    const normalized = normalizeAnswer(answer)
    const correct = (MOCK_ACCEPTED_ANSWERS[questionId] ?? []).some(
      (accepted) => normalizeAnswer(accepted) === normalized,
    )
    const next = nextAttemptState({
      status: progress.status,
      attemptsUsed: progress.attempts_used,
      maxAttempts: question.max_attempts,
      correct,
      checkMode: question.check_mode === 'auto' ? 'auto' : 'admin',
    })
    progress.attempts_used = next.attemptsUsed
    // `pending` lives in the submissions table, not in progress.status.
    progress.status = next.status === 'pending' ? 'available' : next.status

    if (question.check_mode !== 'auto') {
      state.submissions.push({
        id: nextSubmissionId(),
        question_id: questionId,
        kind: 'answer',
        answer_text: answer,
        normalized_answer: normalized,
        status: 'pending',
        check_source: 'admin',
        review_note: null,
        reviewed_at: null,
        created_at: nowIso(),
      })
      writeTeamStates()
      emitProgressHint(user.id, questionId)
      emitAdminSubmissionHint(user.id, state.submissions[state.submissions.length - 1], 'INSERT')
      return reply(
        'pending',
        attemptsLeft(),
        0,
        'Your answer is waiting for an organizer to verify it.',
      )
    }

    if (correct) {
      progress.solved_at = nowIso()
      progress.points_awarded = question.points
      const unlockedSectionId = completeSectionIfDone(state, question.section_id)
      writeTeamStates()
      emitProgressChange(user.id, questionId, unlockedSectionId)
      return reply('solved', attemptsLeft(), question.points, 'Correct!')
    }
    writeTeamStates()
    emitProgressHint(user.id, questionId)
    if (progress.status === 'failed') {
      return reply(
        'wrong',
        0,
        0,
        'Not quite - no attempts left. This question is locked.',
      )
    }
    return reply('wrong', attemptsLeft(), 0, 'Not quite - try again.')
  },

  /**
   * Complete a no-answer story hop. Mirrors `complete_story_hop(uuid)`:
   * marks the hop solved (and awards its points) without consuming attempts.
   * @param {string} questionId
   */
  async completeStoryHop(questionId) {
    syncTeamStates()
    const user = await currentUser()
    const state = ensureTeamState(user)

    const found = activeQuestion(questionId)
    if (!found) return locked('Question not found or no longer available.')
    const { question } = found
    if (!state.unlocks.has(question.section_id)) {
      return locked('This section is locked for your team.')
    }
    if (!isQuestionVisible(state, question)) {
      return locked('This question is not available yet.')
    }
    if (question.requires_answer) {
      return locked('This hop needs an answer - it cannot be skipped.')
    }

    const progress = ensureProgressRow(state, questionId)
    const attemptsLeft = attemptsLeftFor(question, progress)
    if (progress.status === 'solved') {
      return locked('This hop is already completed.', attemptsLeft)
    }
    if (progress.status === 'failed') return locked('This hop is locked.', 0)

    progress.status = 'solved'
    progress.solved_at = nowIso()
    progress.points_awarded = question.points
    const unlockedSectionId = completeSectionIfDone(state, question.section_id)
    writeTeamStates()
    emitProgressChange(user.id, questionId, unlockedSectionId)
    return reply('solved', attemptsLeft, question.points, 'Hop completed.')
  },

  /**
   * Request a pointing check after solving a pointing question. Mirrors
   * `request_pointing(uuid)`; the bonus is awarded by admin review (T13).
   * @param {string} questionId
   */
  async requestPointing(questionId) {
    syncTeamStates()
    const user = await currentUser()
    const state = ensureTeamState(user)

    const found = activeQuestion(questionId)
    if (!found) return locked('Question not found or no longer available.')
    const { question } = found
    if (!state.unlocks.has(question.section_id)) {
      return locked('This section is locked for your team.')
    }

    const progress = state.progress.get(questionId)
    const attemptsLeft = attemptsLeftFor(question, progress)
    if (!progress || progress.status !== 'solved') {
      return locked('Solve this question before requesting a pointing check.', attemptsLeft)
    }
    if (!question.has_pointing_task) {
      return locked('This question has no pointing task.', attemptsLeft)
    }
    if (progress.pointing_status === 'approved') {
      return locked(
        'A pointing check has already been awarded for this question.',
        attemptsLeft,
      )
    }
    const alreadyRequested =
      progress.pointing_status === 'requested' ||
      state.submissions.some(
        (submission) =>
          submission.question_id === questionId &&
          submission.kind === 'pointing' &&
          (submission.status === 'pending' || submission.status === 'approved'),
      )
    if (alreadyRequested) {
      return locked('A pointing check is already requested for this question.', attemptsLeft)
    }

    state.submissions.push({
      id: nextSubmissionId(),
      question_id: questionId,
      kind: 'pointing',
      answer_text: null,
      normalized_answer: null,
      status: 'pending',
      check_source: 'admin',
      review_note: null,
      reviewed_at: null,
      created_at: nowIso(),
    })
    progress.pointing_status = 'requested'
    writeTeamStates()
    emitProgressHint(user.id, questionId)
    emitAdminSubmissionHint(user.id, state.submissions[state.submissions.length - 1], 'INSERT')
    return reply(
      'pending',
      attemptsLeft,
      0,
      'Pointing check requested. An organizer will review it.',
    )
  },
}

/* ------------------------------------------------------------------------- */
/* Realtime hints                                                            */
/* ------------------------------------------------------------------------- */

/*
 * The mock emits the same `postgres_changes` rows Supabase Realtime would send
 * for this team. Screens treat them as hints and refetch through the read
 * model, exactly like the live adapter (src/lib/api/realtime.js).
 *
 * Admin hints mirror the same mutations on the admin channels:
 *   - every progress change -> `admin:overview` + `admin:team:<id>`
 *     (progress UPDATE)
 *   - every submission change -> those two plus `admin:feed`
 *     (INSERT on submit/pointing request, UPDATE on review/reset)
 *   - every section unlock -> those two (section_unlocks INSERT;
 *     DELETE when an admin locks a section again)
 * Hint rows carry no answer text: subscribers refetch through adapters.
 */

/** Emit one admin hint payload to overview, the team's admin channel and (for submissions) the feed. */
function emitAdminHint(teamId, table, eventType, row, old = {}) {
  const payload = { table, eventType, new: row, old }
  emitMockAdminEvent('admin:overview', payload)
  if (teamId) emitMockAdminEvent(`admin:team:${teamId}`, payload)
  if (table === 'submissions') emitMockAdminEvent('admin:feed', payload)
}

function submissionHintRow(teamId, submission) {
  return {
    id: submission.id,
    team_id: teamId,
    question_id: submission.question_id,
    kind: submission.kind,
    status: submission.status,
    review_note: submission.review_note,
    reviewed_at: submission.reviewed_at,
  }
}

function emitAdminSubmissionHint(teamId, submission, eventType) {
  if (!submission) return
  emitAdminHint(teamId, 'submissions', eventType, submissionHintRow(teamId, submission))
}

function emitProgressHint(teamId, questionId) {
  const progress = teamStates.get(teamId)?.progress.get(questionId)
  if (!progress) return
  const row = {
    team_id: teamId,
    question_id: questionId,
    status: progress.status,
    attempts_used: progress.attempts_used,
    pointing_status: progress.pointing_status,
    points_awarded: progress.points_awarded,
    solved_at: progress.solved_at,
  }
  emitMockTeamEvent(teamId, 'progress', row)
  emitAdminHint(teamId, 'progress', 'UPDATE', row)
}

function emitSectionUnlockHint(teamId, sectionId) {
  if (!sectionId) return
  const row = {
    team_id: teamId,
    section_id: sectionId,
    unlocked_at: nowIso(),
  }
  emitMockTeamEvent(teamId, 'section_unlocks', row)
  emitAdminHint(teamId, 'section_unlocks', 'INSERT', row)
}

function emitSubmissionHint(teamId, submission) {
  if (!submission) return
  const row = submissionHintRow(teamId, submission)
  emitMockTeamEvent(teamId, 'submissions', row)
  emitAdminHint(teamId, 'submissions', 'UPDATE', row)
}

/** Emit the progress hint and, when a section just unlocked, its unlock hint. */
function emitProgressChange(teamId, questionId, unlockedSectionId = null) {
  emitProgressHint(teamId, questionId)
  emitSectionUnlockHint(teamId, unlockedSectionId)
}

/**
 * Resolve a pending mock submission the way `admin_review_submission` does.
 * Used by the mock admin adapter; not part of the contestant API.
 *
 * `target` is a submission id, or `{ teamId?, questionId?, kind? }` to pick the
 * latest pending submission that matches (tests do not have the id the RPC
 * deliberately hides).
 *
 * @param {string|{teamId?: string, questionId?: string, kind?: 'answer'|'pointing'}} target
 * @param {{decision?: 'approved'|'rejected', note?: string|null}} [options]
 * @returns {{id: string, status: string, result: string, kind: string,
 *   team_id: string, question_id: string, points_awarded: number,
 *   progress_status: string|null, pointing_status: string|null,
 *   review_note: string|null, message: string}|null}
 */
export function reviewMockSubmission(target, { decision = 'rejected', note = null } = {}) {
  if (decision !== 'approved' && decision !== 'rejected') return null
  syncTeamStates()

  const selector = typeof target === 'string' ? { submissionId: target } : target ?? {}
  for (const [teamId, state] of teamStates) {
    if (selector.teamId && selector.teamId !== teamId) continue
    const submission = [...state.submissions].reverse().find(
      (candidate) =>
        candidate.status === 'pending' &&
        (selector.submissionId == null || candidate.id === selector.submissionId) &&
        (selector.questionId == null || candidate.question_id === selector.questionId) &&
        (selector.kind == null || candidate.kind === selector.kind),
    )
    if (!submission) continue

    submission.status = decision
    submission.review_note = note
    submission.reviewed_at = nowIso()

    const question = findMockQuestion(submission.question_id)
    const progress = state.progress.get(submission.question_id)
    let pointsAwarded = 0
    let unlockedSectionId = null
    let message

    if (submission.kind === 'pointing') {
      // Mirror the SQL guards: a repeated approval pays nothing, and a stale
      // rejection never removes an awarded bonus.
      if (!progress) {
        message = 'Pointing reviewed.'
      } else if (decision === 'approved') {
        if (progress.pointing_status === 'approved') {
          message = 'A pointing check was already awarded.'
        } else {
          pointsAwarded = question?.pointing_bonus ?? 0
          progress.pointing_status = 'approved'
          progress.points_awarded = (progress.points_awarded ?? 0) + pointsAwarded
          message = 'Pointing approved.'
        }
      } else if (progress.pointing_status === 'approved') {
        message = 'A pointing check was already awarded; the rejection changed nothing.'
      } else {
        progress.pointing_status = 'rejected'
        message = 'Pointing rejected.'
      }
    } else if (!progress || !question) {
      message = 'Answer reviewed.'
    } else if (decision === 'approved') {
      if (progress.status === 'solved') {
        message = 'This question was already solved.'
      } else {
        progress.status = 'solved'
        progress.solved_at = nowIso()
        progress.points_awarded = question.points
        pointsAwarded = question.points
        unlockedSectionId = completeSectionIfDone(state, question.section_id)
        message = 'Answer approved.'
      }
    } else if (progress.status === 'solved') {
      message = 'This question was already solved; the rejection changed nothing.'
    } else {
      const next = nextAttemptState({
        status: progress.status,
        attemptsUsed: progress.attempts_used,
        maxAttempts: question.max_attempts,
        review: decision,
      })
      progress.status = next.status
      message =
        next.status === 'failed'
          ? 'Answer rejected - no attempts left.'
          : 'Answer rejected - the team may try again.'
    }

    writeTeamStates()
    emitSubmissionHint(teamId, submission)
    emitProgressChange(teamId, submission.question_id, unlockedSectionId)

    return {
      id: submission.id,
      status: submission.status,
      result: submission.status,
      kind: submission.kind,
      team_id: teamId,
      question_id: submission.question_id,
      points_awarded: pointsAwarded,
      progress_status: progress?.status ?? null,
      pointing_status: progress?.pointing_status ?? null,
      review_note: submission.review_note,
      message,
    }
  }
  return null
}

/*
 * Mock-build QA hook (RF12 browser verification): the mock store is
 * in-memory per page realm, so a headless two-actor script cannot drive
 * an organizer review from a second page/tab and observe the mounted
 * team screen update. When the bundle was built with VITE_USE_MOCKS=1,
 * expose the store helpers on window so such a script can act as the
 * second actor in the team's own realm (the exact subscribe -> refetch
 * path a cross-browser Supabase event takes). Absent in Supabase builds.
 */
try {
  if (globalThis.window && import.meta.env?.VITE_USE_MOCKS) {
    globalThis.window.__hthMock = {
      reviewMockSubmission,
      setMockSectionUnlock,
      resetMockQuestionProgress,
    }
  }
} catch { /* no window (node tests) */ }

/** Test/dev helper: drop every in-memory game mutation. */
export function resetMockGame() {
  teamStates = createTeamStates()
  submissionCount = 0
  clearTeamStatesStorage()
  // T19: the shared content store resets with the game store, so an admin
  // content edit in one test cannot leak seeded sections/questions into the
  // next (the fixtures in game-fixtures.js stay pristine throughout).
  resetMockContent()
}

/**
 * Pending submissions joined with team and question, mirroring
 * `pending_submissions_view` (oldest first). Read-only admin data; the answer
 * text is exactly what the team submitted.
 * @returns {Array<{submission_id: string, team_id: string, display_name: string,
 *   question_id: string, question_title: string, kind: 'answer'|'pointing',
 *   answer_text: string|null, check_source: string, created_at: string}>}
 */
export function getMockPendingSubmissions() {
  syncTeamStates()
  const teamNames = new Map(
    getMockTeamSnapshot().map((team) => [team.id, team.displayName]),
  )
  const rows = []
  for (const [teamId, state] of teamStates) {
    for (const submission of state.submissions) {
      if (submission.status !== 'pending') continue
      const question = findMockQuestion(submission.question_id)
      rows.push({
        submission_id: submission.id,
        team_id: teamId,
        display_name: teamNames.get(teamId) ?? 'Unknown team',
        question_id: submission.question_id,
        question_title: question?.title ?? 'Unknown question',
        kind: submission.kind,
        answer_text: submission.answer_text ?? null,
        check_source: submission.check_source ?? 'admin',
        created_at: submission.created_at ?? nowIso(),
      })
    }
  }
  return rows.sort(
    (a, b) =>
      String(a.created_at).localeCompare(String(b.created_at)) ||
      String(a.submission_id).localeCompare(String(b.submission_id)),
  )
}

/* ------------------------------------------------------------------------- */
/* Admin team progress (mirror team_progress_view and the T13 overrides)      */
/* ------------------------------------------------------------------------- */

/**
 * Session state a browser admin can infer from `last_seen_at`. The admin
 * client cannot read `auth.sessions`, so this is a heartbeat-derived
 * estimate only: active within 5 minutes, idle within 24 hours, offline
 * after that (or never seen). The mock mirrors the Supabase adapter here.
 */
export function sessionStateFromLastSeen(lastSeenAt, now = Date.now()) {
  const then = Date.parse(lastSeenAt ?? '')
  if (!Number.isFinite(then)) return 'offline'
  const age = Math.max(0, now - then)
  if (age <= 5 * 60_000) return 'active'
  if (age <= 24 * 60 * 60_000) return 'idle'
  return 'offline'
}

/** Read-only state: never creates unlocks or progress rows. */
function readTeamState(teamId) {
  return (
    teamStates.get(teamId) ?? {
      unlocks: new Map(),
      progress: new Map(),
      submissions: [],
    }
  )
}

function ensureTeamStateById(teamId) {
  let state = teamStates.get(teamId)
  if (!state) {
    state = { unlocks: new Map(), progress: new Map(), submissions: [] }
    teamStates.set(teamId, state)
    writeTeamStates()
  }
  return state
}

/** Latest unlocked active section title, like the view's ordered subquery. */
function currentSectionTitle(state) {
  const unlocked = activeSections().filter((section) => state.unlocks.has(section.id))
  return unlocked[unlocked.length - 1]?.title ?? null
}

function teamProgressRow(team) {
  const state = readTeamState(team.id)
  let solved = 0
  let attempts = 0
  let points = 0
  for (const row of state.progress.values()) {
    attempts += row.attempts_used ?? 0
    points += row.points_awarded ?? 0
    if (row.status === 'solved') solved += 1
  }
  return {
    team_id: team.id,
    username: team.username,
    display_name: team.displayName,
    current_section: currentSectionTitle(state),
    solved_count: solved,
    attempts_used: attempts,
    total_points: points,
    last_seen_at: team.lastSeenAt,
    session_state: sessionStateFromLastSeen(team.lastSeenAt),
  }
}

/**
 * Rows of the mock `team_progress_view`: every registered team, its latest
 * unlocked section and its progress aggregates.
 * @returns {Array<{team_id: string, username: string, display_name: string,
 *   current_section: string|null, solved_count: number, attempts_used: number,
 *   total_points: number, last_seen_at: string|null, session_state: string}>}
 */
export function getMockTeamProgressRows() {
  syncTeamStates()
  return getMockTeamSnapshot()
    .map(teamProgressRow)
    .sort(
      (a, b) =>
        a.display_name.localeCompare(b.display_name) ||
        a.team_id.localeCompare(b.team_id),
    )
}

/**
 * One team's admin detail: the roster row, its section unlocks and every
 * progress row joined with its question. Mirrors the reads the Supabase
 * adapter does from `teams`, `team_progress_view`, `sections`,
 * `section_unlocks` and `progress`.
 * @param {string} teamId
 * @returns {{team: object, progress: object, sections: Array<object>, questions: Array<object>}|null}
 */
export function getMockTeamProgressDetail(teamId) {
  syncTeamStates()
  const team = getMockTeamSnapshot().find((candidate) => candidate.id === teamId)
  if (!team) return null
  const state = readTeamState(teamId)

  const sections = activeSections().map((section) => ({
    id: section.id,
    slug: section.slug,
    title: section.title,
    sort_order: section.sort_order,
    unlocked: state.unlocks.has(section.id),
    unlocked_at: state.unlocks.get(section.id) ?? null,
  }))

  const pending = new Set(
    state.submissions
      .filter((submission) => submission.status === 'pending')
      .map((submission) => submission.question_id),
  )

  const questions = [...state.progress.entries()]
    .map(([questionId, row]) => {
      const question = findMockQuestion(questionId)
      if (!question) return null
      const section = findMockSection(question.section_id)
      return {
        question_id: questionId,
        title: question.title,
        section_id: question.section_id,
        section_title: section?.title ?? 'Unknown section',
        section_sort_order: section?.sort_order ?? 0,
        sort_order: question.sort_order,
        status: row.status,
        pending: pending.has(questionId),
        attempts_used: row.attempts_used ?? 0,
        max_attempts: question.max_attempts,
        points_awarded: row.points_awarded ?? 0,
        pointing_status: row.pointing_status ?? 'none',
        solved_at: row.solved_at ?? null,
      }
    })
    .filter(Boolean)
    .sort(
      (a, b) =>
        a.section_sort_order - b.section_sort_order ||
        a.sort_order - b.sort_order ||
        a.question_id.localeCompare(b.question_id),
    )

  const row = teamProgressRow(team)
  return {
    team: {
      id: team.id,
      username: team.username,
      display_name: team.displayName,
      is_active: team.isActive,
      last_seen_at: team.lastSeenAt,
      created_at: team.createdAt ?? null,
      session_state: row.session_state,
    },
    progress: {
      current_section: row.current_section,
      solved_count: row.solved_count,
      attempts_used: row.attempts_used,
      total_points: row.total_points,
      last_seen_at: row.last_seen_at,
      session_state: row.session_state,
    },
    sections,
    questions,
  }
}

/**
 * Mirror `admin_set_section_unlock`: insert or delete one unlock row.
 * Keeping an existing unlock row untouched mirrors the SQL `on conflict`.
 * @param {string} teamId
 * @param {string} sectionId
 * @param {boolean} unlocked
 */
export function setMockSectionUnlock(teamId, sectionId, unlocked) {
  syncTeamStates()
  if (!getMockTeamSnapshot().some((team) => team.id === teamId)) {
    throw new Error('Team not found.')
  }
  if (!findMockSection(sectionId)) throw new Error('Section not found.')

  const state = ensureTeamStateById(teamId)
  if (unlocked) {
    if (!state.unlocks.has(sectionId)) {
      state.unlocks.set(sectionId, nowIso())
      writeTeamStates()
      emitSectionUnlockHint(teamId, sectionId)
    }
  } else if (state.unlocks.delete(sectionId)) {
    writeTeamStates()
    // A lock is a section_unlocks DELETE: the team channel binds INSERT
    // only (T11), so only admin channels hear about the lock.
    const row = { team_id: teamId, section_id: sectionId }
    emitAdminHint(teamId, 'section_unlocks', 'DELETE', row, { ...row })
  }
}

/**
 * Mirror `admin_reset_question`: clear attempts and failed state of an
 * unsolved question and reject its pending submissions with a note.
 * @param {string} teamId
 * @param {string} questionId
 * @returns {{rejected_submissions: number}}
 */
export function resetMockQuestionProgress(teamId, questionId) {
  syncTeamStates()
  if (!getMockTeamSnapshot().some((team) => team.id === teamId)) {
    throw new Error('Team not found.')
  }
  if (!findMockQuestion(questionId)) throw new Error('Question not found.')

  const state = readTeamState(teamId)
  const progress = state.progress.get(questionId)
  if (progress?.status === 'solved') {
    throw new Error('Solved questions cannot be reset.')
  }

  let rejected = 0
  const rejectedSubmissions = []
  for (const submission of state.submissions) {
    if (submission.question_id !== questionId || submission.status !== 'pending') continue
    submission.status = 'rejected'
    submission.review_note = 'Question reset by an organizer.'
    submission.reviewed_at = nowIso()
    rejected += 1
    rejectedSubmissions.push(submission)
  }

  if (progress) {
    progress.status = 'available'
    progress.attempts_used = 0
    if (progress.pointing_status === 'requested') progress.pointing_status = 'rejected'
  }
  writeTeamStates()
  // Realtime hints: rejected pendings (submissions UPDATE to team+admin)
  // and the cleared progress row.
  for (const submission of rejectedSubmissions) emitSubmissionHint(teamId, submission)
  if (progress) emitProgressHint(teamId, questionId)
  return { rejected_submissions: rejected }
}

/**
 * Read-only totals for the mock admin overview, mirroring the aggregates in
 * `admin_overview_view`: solved progress rows and pending submissions across
 * every team.
 * @returns {{totalSolves: number, pendingCount: number}}
 */
export function getMockAdminCounts() {
  syncTeamStates()
  let totalSolves = 0
  let pendingCount = 0
  for (const state of teamStates.values()) {
    for (const row of state.progress.values()) {
      if (row.status === 'solved') totalSolves += 1
    }
    for (const submission of state.submissions) {
      if (submission.status === 'pending') pendingCount += 1
    }
  }
  return { totalSolves, pendingCount }
}
