import { MOCK_QUESTIONS, MOCK_SECTIONS } from './game-fixtures.js'

/**
 * Mutable mock content store (T19).
 *
 * The contestant mock (`./game.js`) and the admin mock (`./admin.js`) share
 * this one in-memory copy of the `sections` / `questions` tables (plus the
 * accepted-answer existence flags) so an admin edit made through the content
 * adapter is immediately what the contestant screens read — the same live
 * behaviour the Supabase adapter gets from the real tables, with no reload.
 * The fixtures in `./game-fixtures.js` stay pristine: this store deep-copies
 * them at load and on every `resetMockContent()`.
 *
 * Validation here mirrors the T18 deferred triggers in
 * `supabase_schema.sql` (`validate_question_activation` /
 * `validate_question_parent`) plus the table checks, so the mock adapter and
 * the Supabase adapter refuse the same invalid activations with readable
 * messages. Errors carry `.code = '23514'` for activation rules (the SQLSTATE
 * the real triggers raise) and `.field` naming the offending input where one
 * applies.
 */

const SEED_ACCEPTED_ANSWERS = {
  'b1000000-0000-4000-8000-000000000001': ['8', '8 minutes', 'eight minutes'],
  'b1000000-0000-4000-8000-000000000002': ['observatory', 'the observatory'],
  'b1000000-0000-4000-8000-000000000003': ['compass', 'a compass'],
  'b2000000-0000-4000-8000-000000000001': ['parallax'],
  'b2000000-0000-4000-8000-000000000002': ['spectrum', 'a spectrum'],
  'b2000000-0000-4000-8000-000000000004': ['zenith'],
  'b3000000-0000-4000-8000-000000000001': ['orion', 'the hunter'],
  'b3000000-0000-4000-8000-000000000002': ['cassiopeia'],
  'b3000000-0000-4000-8000-000000000003': ['cygnus', 'the swan'],
  'b3010000-0000-4000-8000-000000000001': ['betelgeuse'],
  'b3010000-0000-4000-8000-000000000002': ['rigel'],
  'b3010000-0000-4000-8000-000000000003': ['bellatrix'],
  'b3010000-0000-4000-8000-000000000004': ['saiph'],
  'b3010000-0000-4000-8000-000000000005': ['alnilam'],
  'b3020000-0000-4000-8000-000000000001': ['schedar'],
  'b3020000-0000-4000-8000-000000000002': ['caph'],
  'b3020000-0000-4000-8000-000000000003': ['ruchbah'],
  'b3020000-0000-4000-8000-000000000004': ['segin'],
  'b3020000-0000-4000-8000-000000000005': ['navi'],
  'b3030000-0000-4000-8000-000000000001': ['deneb'],
  'b3030000-0000-4000-8000-000000000002': ['sadr'],
  'b3030000-0000-4000-8000-000000000003': ['gienah'],
  'b3030000-0000-4000-8000-000000000004': ['albireo'],
  'b3030000-0000-4000-8000-000000000005': ['delta cygni'],
}

/** Section slug the T18 trigger treats as the S3 section. */
export const S3_SECTION_SLUG = 'the-constellation-chase'

export function cloneContentValue(value) {
  if (value == null || typeof value !== 'object') return value
  try {
    if (typeof structuredClone === 'function') return structuredClone(value)
  } catch { /* fall through to the JSON copy */ }
  return JSON.parse(JSON.stringify(value))
}

const sections = cloneContentValue(MOCK_SECTIONS)
const questions = cloneContentValue(MOCK_QUESTIONS)
const acceptedAnswers = cloneContentValue(SEED_ACCEPTED_ANSWERS)

let idSequence = 0

/** Live sections array (internal rows; callers clone before returning). */
export function getMockContentSections() {
  return sections
}

/** Live questions array (internal rows; callers clone before returning). */
export function getMockContentQuestions() {
  return questions
}

/**
 * Live accepted-answers map (`question_id -> alias[]`). This is the mock
 * "server" table: the contestant read model never returns it, and the content
 * adapter only ever derives a `has_accepted_answers` boolean from it.
 */
export function getMockAcceptedAnswers() {
  return acceptedAnswers
}

export function findMockSection(sectionId) {
  const id = sectionId == null ? '' : String(sectionId)
  if (!id) return null
  return sections.find((section) => section.id === id) ?? null
}

export function findMockQuestion(questionId) {
  const id = questionId == null ? '' : String(questionId)
  if (!id) return null
  return questions.find((question) => question.id === id) ?? null
}

export function hasMockAcceptedAnswers(questionId) {
  const aliases = acceptedAnswers[String(questionId ?? '')]
  return Array.isArray(aliases) && aliases.length > 0
}

export function countMockChildren(questionId) {
  const id = String(questionId ?? '')
  return questions.filter((question) => question.parent_id === id).length
}

export function countMockActiveChildren(questionId) {
  const id = String(questionId ?? '')
  return questions.filter(
    (question) => question.parent_id === id && question.is_active,
  ).length
}

/**
 * T18's S3-main test: a main question in the constellation-chase section, or
 * any main question that has sub-questions at all.
 */
export function isMockS3Main(question, pool = questions) {
  if (!question || question.parent_id) return false
  const section = findMockSection(question.section_id)
  return (
    section?.slug === S3_SECTION_SLUG ||
    pool.some((candidate) => candidate.parent_id === question.id)
  )
}

/** Fresh id for a created row (UUID where the platform offers one). */
export function nextMockContentId() {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID()
    }
  } catch { /* fall through to the counter form */ }
  idSequence += 1
  return `mock-content-${String(idSequence).padStart(6, '0')}`
}

/** Restore the store to the fixture seed, in place (identities preserved). */
export function resetMockContent() {
  sections.splice(0, sections.length, ...cloneContentValue(MOCK_SECTIONS))
  questions.splice(0, questions.length, ...cloneContentValue(MOCK_QUESTIONS))
  for (const key of Object.keys(acceptedAnswers)) delete acceptedAnswers[key]
  Object.assign(acceptedAnswers, cloneContentValue(SEED_ACCEPTED_ANSWERS))
  idSequence = 0
}

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

/**
 * A readable validation failure. `message` is safe to show inline (it never
 * contains raw SQL, ids-as-proof or answer text); `field` names the form
 * input it belongs to when one applies; `code` mirrors the SQLSTATE the
 * Supabase trigger raises ('23514' for the T18 activation rules).
 */
export function contentValidationError(message, field = null, code = '23514') {
  const error = new Error(message)
  error.code = code
  error.field = field
  return error
}

function fail(message, field = null, code = '23514') {
  throw contentValidationError(message, field, code)
}

/* ------------------------------------------------------------------ */
/* Validation (mirrors the T18 triggers + table checks)                */
/* ------------------------------------------------------------------ */

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function isInteger(value) {
  return typeof value === 'number' && Number.isInteger(value)
}

/**
 * Validate a merged section candidate (create or update) against the store.
 * @param {object} candidate
 * @param {string|null} excludeId id of the row being updated, if any
 */
export function validateMockSectionCandidate(candidate, excludeId = null) {
  const title = String(candidate?.title ?? '').trim()
  if (!title) fail('Give the section a title.', 'title', 'validation')
  const slug = String(candidate?.slug ?? '').trim()
  if (!slug) fail('Give the section a slug.', 'slug', 'validation')
  if (!SLUG_PATTERN.test(slug)) {
    fail(
      'The slug may only contain lowercase letters, numbers and hyphens.',
      'slug',
      'validation',
    )
  }
  const clash = sections.some(
    (section) =>
      section.id !== excludeId && String(section.slug).toLowerCase() === slug.toLowerCase(),
  )
  if (clash) fail('That slug is already in use. Choose a different slug.', 'slug', '23505')
  if (!['open', 'sequential'].includes(candidate.progression)) {
    fail('Progression must be open or sequential.', 'progression', 'validation')
  }
  if (candidate.sort_order != null && !isInteger(candidate.sort_order)) {
    fail('Order must be a whole number.', 'sort_order', 'validation')
  }
}

/**
 * The T18 activation invariant for one row of `pool` (the question rows as
 * they would look with the candidate applied). No-op for inactive rows.
 */
export function assertMockQuestionActivatable(question, pool = questions) {
  if (!question?.is_active) return

  if (question.has_pointing_task && !(Number(question.pointing_bonus) > 0)) {
    fail(
      'A pointing task needs a pointing bonus greater than 0 to activate.',
      'pointing_bonus',
    )
  }

  if (
    question.check_mode === 'auto' &&
    question.requires_answer &&
    !hasMockAcceptedAnswers(question.id)
  ) {
    fail(
      'An auto-checked question needs at least one accepted answer before it can be active.',
      'check_mode',
    )
  }

  if (!question.parent_id && isMockS3Main(question, pool)) {
    const activeChildren = pool.filter(
      (candidate) => candidate.parent_id === question.id && candidate.is_active,
    ).length
    if (activeChildren < 5 || activeChildren > 7) {
      fail(
        `This S3 main question needs 5-7 active sub-questions to be active (has ${activeChildren}).`,
        'is_active',
      )
    }
  }
}

/**
 * Validate a merged question candidate against `pool` (the question rows as
 * they would look with the candidate applied), then the activation rules.
 */
export function validateMockQuestionCandidate(candidate, pool = questions) {
  const title = String(candidate?.title ?? '').trim()
  if (!title) fail('Give the question a title.', 'title', 'validation')

  const section = findMockSection(candidate.section_id)
  if (!section) fail('Choose a section for this question.', 'section_id', 'validation')

  if (candidate.parent_id != null && candidate.parent_id !== '') {
    if (candidate.parent_id === candidate.id) {
      fail('A question cannot be its own parent.', 'parent_id', 'validation')
    }
    const parent = pool.find((question) => question.id === candidate.parent_id)
    if (!parent) {
      fail('The parent question was not found.', 'parent_id', 'validation')
    }
    if (parent.parent_id) {
      fail(
        'A sub-question’s parent must be a main question in the same section.',
        'parent_id',
        'validation',
      )
    }
    if (parent.section_id !== candidate.section_id) {
      fail(
        'A sub-question’s parent must be a main question in the same section.',
        'parent_id',
        'validation',
      )
    }
    if (pool.some((question) => question.parent_id === candidate.id)) {
      fail(
        'A question with sub-questions cannot become a sub-question itself.',
        'parent_id',
        'validation',
      )
    }
  } else if (
    pool.some((question) => question.parent_id === candidate.id) &&
    candidate.section_id !== undefined &&
    questions.some((question) => question.parent_id === candidate.id) &&
    existingChildrenInOtherSection(candidate)
  ) {
    fail(
      'Move the sub-questions with their main question, or keep it in its section.',
      'section_id',
      'validation',
    )
  }

  if (!isInteger(candidate.points) || candidate.points < 0) {
    fail('Points must be a whole number of 0 or more.', 'points', 'validation')
  }
  if (
    candidate.max_attempts != null &&
    (!isInteger(candidate.max_attempts) || candidate.max_attempts <= 0)
  ) {
    fail('Max attempts must be a whole number above 0, or blank for unlimited.', 'max_attempts', 'validation')
  }
  if (!['admin', 'auto'].includes(candidate.check_mode)) {
    fail('Check mode must be admin or auto.', 'check_mode', 'validation')
  }
  if (!isInteger(candidate.pointing_bonus) || candidate.pointing_bonus < 0) {
    fail('The pointing bonus must be a whole number of 0 or more.', 'pointing_bonus', 'validation')
  }
  for (const [field, label] of [
    ['map_x', 'Map X'],
    ['map_y', 'Map Y'],
  ]) {
    const value = candidate[field]
    if (value != null && (!Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 100)) {
      fail(`${label} must be between 0 and 100.`, field, 'validation')
    }
  }

  assertMockQuestionActivatable(candidate, pool)
}

function existingChildrenInOtherSection(candidate) {
  const stored = findMockQuestion(candidate.id)
  if (!stored || stored.section_id === candidate.section_id) return false
  return questions.some((question) => question.parent_id === candidate.id)
}

/**
 * Re-check the (already active) parents a candidate change touches: the old
 * parent when a sub-question moves away or is deactivated, and the new
 * parent when one arrives. Mirrors the deferred trigger's parent re-check —
 * dropping an active S3 main below 5 active children is refused until the
 * main itself is deactivated.
 */
export function assertMockParentsActivatable(parentIds, pool = questions) {
  const seen = new Set()
  for (const parentId of parentIds) {
    if (parentId == null || parentId === '' || seen.has(parentId)) continue
    seen.add(parentId)
    const parent = pool.find((question) => question.id === parentId)
    if (parent) assertMockQuestionActivatable(parent, pool)
  }
}
