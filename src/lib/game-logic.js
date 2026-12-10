/**
 * Pure game rules shared by the mock adapter, the UI and the tests.
 * The SQL implementation in `supabase_schema.sql` must agree with this module.
 */

/**
 * Normalize an answer for matching (DATA_MODEL 6.1):
 * NFKD, strip combining marks, lowercase, non-alphanumerics to spaces, collapse.
 */
export function normalizeAnswer(answer) {
  return String(answer ?? '')
    .normalize('NFKD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/ß/g, 'ss')
    .replace(/ø/g, 'o')
    .replace(/ł/g, 'l')
    .replace(/đ/g, 'd')
    .replace(/ð/g, 'd')
    .replace(/þ/g, 'th')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function count(value) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(0, Math.trunc(number)) : 0
}

function limit(maxAttempts) {
  return maxAttempts == null ? null : count(maxAttempts)
}

/**
 * Next progress state after a submission or a review (DATA_MODEL 6.2).
 *
 * Mirrors `submit_answer` / `admin_review_submission`:
 * - solved and failed are terminal;
 * - a submission already awaiting review keeps the question pending;
 * - a real attempt is consumed first, correct or wrong;
 * - admin-checked questions queue as pending whatever the answer;
 * - auto-checked questions solve on a match and fail only when attempts run out;
 * - a review decision never consumes another attempt (approve -> solved,
 *   reject -> failed when exhausted, available otherwise).
 *
 * @param {{ status?: string, attemptsUsed?: number, maxAttempts?: number|null,
 *           correct?: boolean|null, checkMode?: 'admin'|'auto', pending?: boolean,
 *           review?: 'approved'|'rejected'|null }} input
 * @returns {{ status: 'available'|'solved'|'failed'|'pending', attemptsUsed: number }}
 */
export function nextAttemptState(input = {}) {
  const {
    status = 'available',
    attemptsUsed = 0,
    maxAttempts = null,
    correct = null,
    checkMode = 'auto',
    pending = false,
    review = null,
  } = input

  const used = count(attemptsUsed)
  const max = limit(maxAttempts)

  // Solved and failed questions are locked; an attempt can never be replayed.
  if (status === 'solved' || status === 'failed') {
    return { status, attemptsUsed: used }
  }

  // Admin review of an already-consumed attempt.
  if (review === 'approved') return { status: 'solved', attemptsUsed: used }
  if (review === 'rejected') {
    return {
      status: max != null && used >= max ? 'failed' : 'available',
      attemptsUsed: used,
    }
  }

  // An answer is already waiting for an organizer: no new attempt.
  if (status === 'pending' || pending) return { status: 'pending', attemptsUsed: used }

  // No attempt happened (a blank answer is rejected before the counter moves).
  if (correct == null) return { status: 'available', attemptsUsed: used }

  const nextUsed = max == null ? used + 1 : Math.min(used + 1, max)

  // Admin-checked answers always queue for review, right or wrong.
  if (checkMode === 'admin') return { status: 'pending', attemptsUsed: nextUsed }

  if (correct) return { status: 'solved', attemptsUsed: nextUsed }
  if (max != null && nextUsed >= max) return { status: 'failed', attemptsUsed: nextUsed }
  return { status: 'available', attemptsUsed: nextUsed }
}

/**
 * True when every active main question in a section is solved
 * (DATA_MODEL 6.2 section completion). A section with no main question never
 * completes, like `complete_section_if_done` in SQL.
 * @param {Array<{parent_id?: string|null, status?: string, is_active?: boolean}>} questions
 * @returns {boolean}
 */
export function isSectionComplete(questions) {
  const mains = (Array.isArray(questions) ? questions : []).filter(
    (question) => question && !question.parent_id && question.is_active !== false,
  )
  return mains.length > 0 && mains.every((question) => question.status === 'solved')
}

/**
 * Points awarded for a solved question plus any approved pointing bonus
 * (DATA_MODEL 6.3). Unsolved questions award nothing.
 * @param {{status?: string, points?: number, has_pointing_task?: boolean, pointing_bonus?: number}} question
 * @param {boolean} [pointingApproved]
 * @returns {number}
 */
export function pointsFor(question, pointingApproved = false) {
  if (!question || question.status !== 'solved') return 0
  const base = count(question.points)
  const bonus =
    pointingApproved && question.has_pointing_task ? count(question.pointing_bonus) : 0
  return base + bonus
}
