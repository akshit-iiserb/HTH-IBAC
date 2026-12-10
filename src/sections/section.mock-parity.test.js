// @vitest-environment happy-dom
/**
 * RF09 UI + real mock adapter parity.
 *
 * Unlike section.test.js (stubbed adapter), this file never mocks
 * `src/lib/api/index.js`: with `VITE_USE_MOCKS=1` the play views run against
 * the real in-memory mock engine (`src/lib/api/mock/game.js`), reset via its
 * store helpers. Accepted answers are read from `MOCK_ACCEPTED_ANSWERS` for
 * driving only — they never appear in `src/sections/` production code.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { game, preloadMockAdapter } from '../lib/api/index.js'
import { mockAuth, resetMockAuth } from '../lib/api/mock/auth.js'
import { MOCK_JOIN_CODE } from '../lib/api/mock/fixtures.js'
import { MOCK_QUESTIONS } from '../lib/api/mock/game-fixtures.js'
import {
  MOCK_ACCEPTED_ANSWERS,
  resetMockGame,
  reviewMockSubmission,
} from '../lib/api/mock/game.js'
import { MOCK_SECTION_IDS } from '../lib/api/mock/game-fixtures.js'
import { renderSectionPlay } from './section.js'

MOCK_QUESTIONS // (documentation anchor: fixture rows the mock serves)

const Q1 = 'b1000000-0000-4000-8000-000000000001'
const Q2 = 'b1000000-0000-4000-8000-000000000002'
const Q3 = 'b1000000-0000-4000-8000-000000000003'
const HOP_2 = 'b2000000-0000-4000-8000-000000000002'
const HOP_3 = 'b2000000-0000-4000-8000-000000000003'
const HOP_4 = 'b2000000-0000-4000-8000-000000000004'
const S3_CHILD_1 = 'b3010000-0000-4000-8000-000000000001'
const S3_CHILD_2 = 'b3010000-0000-4000-8000-000000000002'

const cleanups = []

async function flush() {
  for (let i = 0; i < 24; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < 24; i++) await Promise.resolve()
}

function mountPlay(id) {
  const root = document.createElement('div')
  document.body.append(root)
  const cleanup = renderSectionPlay(root, { id })
  cleanups.push(cleanup)
  return { root, cleanup }
}

function liveText() {
  return document.querySelector('[data-live-region]')?.textContent ?? ''
}

function submitForm(questionId, value) {
  const form = document.querySelector(`form[data-answer-form][data-question-id="${questionId}"]`)
  expect(form, `answer form for ${questionId}`).not.toBeNull()
  const input = form.querySelector('[data-answer-input]')
  input.value = value
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
}

function answerInput(questionId) {
  return document.querySelector(`[data-answer-input][data-question-id="${questionId}"]`)
}

beforeEach(async () => {
  vi.stubEnv('VITE_USE_MOCKS', '1')
  document.body.innerHTML = ''
  window.localStorage.clear()
  resetMockAuth()
  resetMockGame()
  // T23: the mock adapter is code-split behind the facade; preload it
  // (as main.js does at boot) before mounting screens against it.
  await preloadMockAdapter()
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup() } catch { /* already stopped */ }
  }
  document.body.innerHTML = ''
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('RF09 parity with the real mock adapter', () => {
  it('S1 (cassiopeia): seeded pending -> mock rejection note -> second attempt -> rejected to failed', async () => {
    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    const { cleanup } = mountPlay(MOCK_SECTION_IDS.s1)
    await flush()

    // Seed: Q2 has one pending submission (attempt consumed), input locked.
    expect(document.querySelector('[data-question-card]')?.getAttribute('data-question-id')).toBe(Q2)
    expect(document.querySelector('[data-question-card]').getAttribute('data-status')).toBe('pending')
    expect(answerInput(Q2).disabled).toBe(true)

    // The "admin" rejects through the mock store; the RF12 handle refetches.
    const rejected = reviewMockSubmission(
      { teamId: 'demo-team-cassiopeia', questionId: Q2, kind: 'answer' },
      { decision: 'rejected', note: 'Parity note: name the place.' },
    )
    expect(rejected?.status).toBe('rejected')
    await cleanup.refetchSection()
    await flush()
    expect(answerInput(Q2).disabled).toBe(false)
    expect(document.querySelector('[data-review-note]').textContent).toContain('name the place')
    expect(document.querySelector('[data-attempts-meter]').textContent).toContain('1 attempt left')

    // Second (final) attempt goes pending in the real mock engine.
    submitForm(Q2, 'definitely not the place')
    await flush()
    expect(liveText()).toContain('An organizer is checking your answer.')
    expect(answerInput(Q2).disabled).toBe(true)
    expect(document.querySelector('[data-attempts-meter]').textContent).toContain('No attempts left')

    reviewMockSubmission(
      { teamId: 'demo-team-cassiopeia', questionId: Q2, kind: 'answer' },
      { decision: 'rejected', note: 'Parity note: still not the place.' },
    )
    await cleanup.refetchSection()
    await flush()
    expect(document.querySelector('[data-question-card]').getAttribute('data-status')).toBe('failed')
    expect(document.querySelector('[data-review-note]').textContent).toContain('still not the place')
    expect(answerInput(Q2).disabled).toBe(true)

    const content = await game.getSectionContent(MOCK_SECTION_IDS.s1)
    expect(content.questions.find((q) => q.id === Q2)).toMatchObject({
      status: 'failed', attempts_used: 2,
    })
  })

  it('S2 (andromeda): correct hop, Continue hop, final hop completes section and refetches team state', async () => {
    await mockAuth.login({ username: 'demo-andromeda', password: 'demo-password-1' })
    const teamStateSpy = vi.spyOn(game, 'getTeamState')
    mountPlay(MOCK_SECTION_IDS.s2)
    await flush()

    expect(document.querySelector('[data-active-question]')?.getAttribute('data-question-id')).toBe(HOP_2)
    submitForm(HOP_2, MOCK_ACCEPTED_ANSWERS[HOP_2][0])
    await flush()
    expect(liveText()).toContain('+50 points')
    expect(document.querySelector('[data-active-question]')?.getAttribute('data-question-id')).toBe(HOP_3)
    expect(document.querySelector('[data-action="continue-hop"][data-question-id="..."]')).toBeNull()
    expect(document.querySelector(`[data-action="continue-hop"][data-question-id="${HOP_3}"]`)?.disabled).toBe(false)
    expect(teamStateSpy).not.toHaveBeenCalled()

    document.querySelector(`[data-action="continue-hop"][data-question-id="${HOP_3}"]`).click()
    await flush()
    expect(liveText()).toContain('+25 points')
    expect(document.querySelector('[data-active-question]')?.getAttribute('data-question-id')).toBe(HOP_4)

    submitForm(HOP_4, MOCK_ACCEPTED_ANSWERS[HOP_4][0])
    await flush()
    expect(document.querySelector('[data-section-completed]')).not.toBeNull()
    expect(teamStateSpy).toHaveBeenCalled()

    const state = await game.getTeamState()
    expect(state.sections.map((section) => section.status)).toEqual([
      'completed', 'completed', 'unlocked',
    ])
    expect(state.totals).toEqual({ solved_count: 7, points: 500 })
  })

  it('S3: a fresh team unlocked through the mock store plays sub-questions with unlimited attempts', async () => {
    await mockAuth.register({
      joinCode: MOCK_JOIN_CODE,
      teamName: 'Parity Team',
      username: 'parity-team',
      password: 'password123',
    })

    // Seed progress through the real mock "server" (admin-checked S1 needs
    // reviews; S2 auto-checks + Continue), exactly as an organizer would.
    for (const questionId of [Q1, Q2, Q3]) {
      await game.submitAnswer(questionId, MOCK_ACCEPTED_ANSWERS[questionId][0])
      // teamId matters: demo-cassiopeia also holds a pending Q2 submission.
      reviewMockSubmission(
        { teamId: 'mock-team-parity-team', questionId, kind: 'answer' },
        { decision: 'approved' },
      )
    }
    await game.submitAnswer('b2000000-0000-4000-8000-000000000001', MOCK_ACCEPTED_ANSWERS['b2000000-0000-4000-8000-000000000001'][0])
    await game.submitAnswer(HOP_2, MOCK_ACCEPTED_ANSWERS[HOP_2][0])
    await game.completeStoryHop(HOP_3)
    await game.submitAnswer(HOP_4, MOCK_ACCEPTED_ANSWERS[HOP_4][0])

    mountPlay(MOCK_SECTION_IDS.s3)
    await flush()
    expect(document.querySelector('[data-active-question]')?.getAttribute('data-question-id')).toBe(S3_CHILD_1)
    expect(document.querySelector('[data-attempts-meter]').textContent).toContain('Unlimited attempts')
    expect(document.querySelector('[data-main-answer-locked]')).not.toBeNull()

    submitForm(S3_CHILD_1, 'definitely not a star')
    await flush()
    expect(liveText()).toMatch(/not quite/i)
    expect(answerInput(S3_CHILD_1).disabled).toBe(false)

    submitForm(S3_CHILD_1, MOCK_ACCEPTED_ANSWERS[S3_CHILD_1][0])
    await flush()
    expect(liveText()).toContain('+20 points')
    expect(document.querySelector('[data-children-progress]').textContent).toContain('1 of 5 stops solved')
    expect(document.querySelector('[data-active-question]')?.getAttribute('data-question-id')).toBe(S3_CHILD_2)
    expect(document.querySelector('[data-main-answer-locked]')).not.toBeNull()
  })
})
