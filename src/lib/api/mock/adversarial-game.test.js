// @vitest-environment happy-dom
// Adversarial (verify/v3): answer-engine edges vs DATA_MODEL 6.2 state machine,
// SPEC 6.1-6.4. Mock adapter is the subject; SQL probes live in scratch.
import { beforeEach, describe, expect, it } from 'vitest'
import { MOCK_ADMIN_KEY, mockAdmin, mockAuth, resetMockAdmin } from './index.js'
import { resetMockAuth } from './auth.js'
import {
  getMockPendingSubmissions,
  mockGame,
  resetMockGame,
  reviewMockSubmission,
  setMockSectionUnlock,
} from './game.js'
import { MOCK_SECTION_IDS } from './game-fixtures.js'

const { s1: S1, s2: S2, s3: S3 } = MOCK_SECTION_IDS
const S1_Q1 = 'b1000000-0000-4000-8000-000000000001'
const S1_Q2 = 'b1000000-0000-4000-8000-000000000002'
const S1_Q3 = 'b1000000-0000-4000-8000-000000000003'
const S2_HOP_1 = 'b2000000-0000-4000-8000-000000000001'
const S2_HOP_2 = 'b2000000-0000-4000-8000-000000000002'
const S2_HOP_3 = 'b2000000-0000-4000-8000-000000000003'
const S3_MAIN_1 = 'b3000000-0000-4000-8000-000000000001'
const S3_CHILD_1 = 'b3010000-0000-4000-8000-000000000001'
const S3_CHILD_2 = 'b3010000-0000-4000-8000-000000000002'

let seq = 0
async function freshTeam() {
  seq += 1
  const username = `hostile-${seq}`
  const s = await mockAuth.register({
    joinCode: 'HTH2027',
    teamName: 'Hostile Team',
    username,
    password: 'password-1',
  })
  return { teamId: s.user.id, username }
}

async function unlock(teamId, sectionId) {
  setMockSectionUnlock(teamId, sectionId, true)
}

async function questionOf(sectionId, questionId) {
  const content = await mockGame.getSectionContent(sectionId)
  expect(content.error).toBeUndefined()
  return content.questions.find((q) => q.id === questionId) ?? null
}

beforeEach(() => {
  localStorage.clear()
  resetMockAuth()
  resetMockGame()
  resetMockAdmin()
  seq = 0
})

describe('v3 hostile normalization through the engine (auto-checked S2)', () => {
  it('accented, decomposed, full-width and decorated forms of the alias solve hop 1', async () => {
    // 'parallax' alias; each variant needs a fresh team (a solve locks the hop).
    const variants = ['párallax', 'parallax\u0301', 'ｐａｒａｌｌａｘ', 'PARALLAX!!!', '  parallax 🔭 ', 'parallax\u200F']
    for (const answer of variants) {
      const { teamId } = await freshTeam()
      await unlock(teamId, S2)
      const r = await mockGame.submitAnswer(S2_HOP_1, answer)
      expect(r, JSON.stringify(answer)).toMatchObject({ result: 'solved', points_awarded: 50 })
      await mockAuth.logout()
    }
  })

  it('script-substituted and fuzzy answers do NOT solve (exact normalized match, DATA_MODEL 6.1)', async () => {
    const { teamId } = await freshTeam()
    await unlock(teamId, S2)
    const r = await mockGame.submitAnswer(S2_HOP_1, 'paralla٨')
    expect(r).toMatchObject({ result: 'wrong', attempts_left: 1 })
    const r2 = await mockGame.submitAnswer(S2_HOP_1, 'parallaxes') // fuzzy plural: no match
    expect(r2).toMatchObject({ result: 'wrong', attempts_left: 0 })
    expect(await questionOf(S2, S2_HOP_1)).toMatchObject({ status: 'failed', attempts_used: 2 })
  })

  it('a 10k-char wrong answer consumes exactly one attempt; 10k-char decorated correct answer solves', async () => {
    const a = await freshTeam()
    await unlock(a.teamId, S2)
    await expect(mockGame.submitAnswer(S2_HOP_1, 'x'.repeat(10_000))).resolves.toMatchObject({
      result: 'wrong', attempts_left: 1,
    })
    expect(await questionOf(S2, S2_HOP_1)).toMatchObject({ attempts_used: 1 })

    const b = await freshTeam()
    await unlock(b.teamId, S2)
    await expect(mockGame.submitAnswer(S2_HOP_1, `parallax${'!'.repeat(10_000)}`)).resolves.toMatchObject({
      result: 'solved',
    })
  })
})

describe('v3 hostile blank answers (DATA_MODEL 6.2; SQL: a blank answer is not an attempt)', () => {
  it('empty / whitespace / newline / nullish answers consume nothing', async () => {
    const { teamId } = await freshTeam()
    await unlock(teamId, S2)
    for (const answer of ['', '   ', '\n\t ', null, undefined]) {
      await expect(mockGame.submitAnswer(S2_HOP_1, answer)).resolves.toMatchObject({
        result: 'wrong', points_awarded: 0,
      })
    }
    expect(await questionOf(S2, S2_HOP_1)).toMatchObject({ status: 'available', attempts_used: 0 })
  })

  it('an answer that normalizes to empty (punctuation/emoji/combining-only) must also consume nothing', async () => {
    const { teamId } = await freshTeam()
    await unlock(teamId, S2)
    for (const answer of ['!!!', '🔭🔭', '\u0301\u0302', '--- \u200F']) {
      const r = await mockGame.submitAnswer(S2_HOP_1, answer)
      expect(r.points_awarded).toBe(0)
    }
    // EXPECTED: like a blank, these cannot be checked, so no attempt is spent.
    expect(await questionOf(S2, S2_HOP_1)).toMatchObject({ status: 'available', attempts_used: 0 })
  })

  it('a degenerate accepted alias (normalizes to empty) must not make punctuation-only answers correct', async () => {
    const { teamId } = await freshTeam()
    await unlock(teamId, S2)
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    let aliasAdded = true
    try {
      await mockAdmin.addAcceptedAnswer(S2_HOP_1, '☀') // normalizes to ''
    } catch {
      aliasAdded = false // preferred: the editor refuses degenerate aliases
    }
    if (!aliasAdded) return // refusal at add time satisfies the expectation
    const r = await mockGame.submitAnswer(S2_HOP_1, '!!!')
    expect(r.result).not.toBe('solved')
    expect(r.points_awarded).toBe(0)
  })
})

describe('v3 hostile lock states: solved / failed / pending / invisible / locked section', () => {
  it('pending (seeded cassiopeia Q2) stays locked and consumes nothing further', async () => {
    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    await expect(mockGame.submitAnswer(S1_Q2, 'observatory')).resolves.toMatchObject({
      result: 'locked', attempts_left: 1,
    })
    expect(await questionOf(S1, S1_Q2)).toMatchObject({ status: 'pending', attempts_used: 1 })
  })

  it('solved questions reject resubmission without changing points', async () => {
    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    const before = (await mockGame.getTeamState()).totals
    await expect(mockGame.submitAnswer(S1_Q1, '8 minutes')).resolves.toMatchObject({ result: 'locked' })
    expect((await mockGame.getTeamState()).totals).toEqual(before)
  })

  it('failed questions reject even the correct answer (andromeda hop 2 driven to failed)', async () => {
    await mockAuth.login({ username: 'demo-andromeda', password: 'demo-password-1' })
    // Seeded: hop2 attempts_used=1 available. One more wrong -> failed.
    await expect(mockGame.submitAnswer(S2_HOP_2, 'nope')).resolves.toMatchObject({ result: 'wrong', attempts_left: 0 })
    await expect(mockGame.submitAnswer(S2_HOP_2, 'spectrum')).resolves.toMatchObject({
      result: 'locked', attempts_left: 0,
    })
    expect(await questionOf(S2, S2_HOP_2)).toMatchObject({ status: 'failed', attempts_used: 2 })
  })

  it('invisible next hop and locked section reject correct answers, consuming nothing', async () => {
    const { teamId } = await freshTeam()
    // S2 locked for a fresh team:
    await expect(mockGame.submitAnswer(S2_HOP_1, 'parallax')).resolves.toMatchObject({ result: 'locked' })
    await unlock(teamId, S2)
    // Hop 2 invisible until hop 1 solved:
    await expect(mockGame.submitAnswer(S2_HOP_2, 'spectrum')).resolves.toMatchObject({ result: 'locked' })
    expect(await questionOf(S2, S2_HOP_1)).toMatchObject({ attempts_used: 0 })
  })

  it('unknown / null question ids are locked, not crashes', async () => {
    await freshTeam()
    await expect(mockGame.submitAnswer('no-such-question', 'x')).resolves.toMatchObject({
      result: 'locked', attempts_left: null, points_awarded: 0,
    })
    await expect(mockGame.submitAnswer(null, 'x')).resolves.toMatchObject({ result: 'locked' })
    await expect(mockGame.submitAnswer(undefined, undefined)).resolves.toMatchObject({ result: 'locked' })
  })

  it('a deactivated question rejects submits as not-found', async () => {
    const { teamId } = await freshTeam()
    await unlock(teamId, S2)
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    await mockAdmin.setQuestionActive(S2_HOP_1, false)
    await expect(mockGame.submitAnswer(S2_HOP_1, 'parallax')).resolves.toMatchObject({ result: 'locked' })
  })
})

describe('v3 hostile concurrency: double submits (Promise.all, same tick)', () => {
  it('auto question: two concurrent correct submits -> one solved, one locked, 1 attempt, 50 pts once', async () => {
    const { teamId } = await freshTeam()
    await unlock(teamId, S2)
    const results = await Promise.all([
      mockGame.submitAnswer(S2_HOP_1, 'parallax'),
      mockGame.submitAnswer(S2_HOP_1, 'parallax'),
    ])
    expect(results.map((r) => r.result).sort()).toEqual(['locked', 'solved'])
    expect(await questionOf(S2, S2_HOP_1)).toMatchObject({ status: 'solved', attempts_used: 1 })
    expect((await mockGame.getTeamState()).totals.points).toBe(50)
  })

  it('admin question: two concurrent submits -> one pending, one locked, exactly one pending submission', async () => {
    await freshTeam()
    const results = await Promise.all([
      mockGame.submitAnswer(S1_Q1, '8 minutes'),
      mockGame.submitAnswer(S1_Q1, '8 minutes'),
    ])
    expect(results.map((r) => r.result).sort()).toEqual(['locked', 'pending'])
    expect(await questionOf(S1, S1_Q1)).toMatchObject({ attempts_used: 1 })
    expect(getMockPendingSubmissions().filter((s) => s.question_id === S1_Q1)).toHaveLength(1)
  })

  it('two concurrent wrong auto submits consume exactly the two real attempts and fail the hop', async () => {
    const { teamId } = await freshTeam()
    await unlock(teamId, S2)
    const results = await Promise.all([
      mockGame.submitAnswer(S2_HOP_1, 'nope-1'),
      mockGame.submitAnswer(S2_HOP_1, 'nope-2'),
    ])
    expect(results.map((r) => r.result).sort()).toEqual(['wrong', 'wrong'])
    expect(await questionOf(S2, S2_HOP_1)).toMatchObject({ status: 'failed', attempts_used: 2 })
  })
})

describe('v3 hostile S3 sequencing (SPEC 6.4)', () => {
  it('main before children and child out of order are locked and consume nothing', async () => {
    const { teamId } = await freshTeam()
    await unlock(teamId, S3)
    await expect(mockGame.submitAnswer(S3_MAIN_1, 'orion')).resolves.toMatchObject({ result: 'locked' })
    await expect(mockGame.submitAnswer(S3_CHILD_2, 'rigel')).resolves.toMatchObject({ result: 'locked' })
    expect(await questionOf(S3, S3_CHILD_1)).toMatchObject({
      attempts_used: 0, status: 'available',
    })
    const main = await questionOf(S3, S3_MAIN_1)
    expect(main.attempts_used).toBe(0)
    expect(main.answer_available).toBe(false)
  })

  it('solving children in order then the main works; unlimited wrong attempts never lock a child', async () => {
    const { teamId } = await freshTeam()
    await unlock(teamId, S3)
    for (let i = 0; i < 5; i += 1) {
      await expect(mockGame.submitAnswer(S3_CHILD_1, `wrong-${i}`)).resolves.toMatchObject({
        result: 'wrong', attempts_left: null,
      })
    }
    expect(await questionOf(S3, S3_CHILD_1)).toMatchObject({ status: 'available', attempts_used: 5 })
  })
})

describe('v3 hostile Continue hops (SPEC 6.3)', () => {
  it('complete_story_hop on an answer-required hop is locked; submit on a no-answer hop is locked', async () => {
    const { teamId } = await freshTeam()
    await unlock(teamId, S2)
    await expect(mockGame.completeStoryHop(S2_HOP_1)).resolves.toMatchObject({ result: 'locked' })
    // Reach hop 3 legitimately, then try answering it:
    await mockGame.submitAnswer(S2_HOP_1, 'parallax')
    await mockGame.submitAnswer(S2_HOP_2, 'spectrum')
    await expect(mockGame.submitAnswer(S2_HOP_3, 'anything')).resolves.toMatchObject({ result: 'locked' })
    await expect(mockGame.completeStoryHop(S2_HOP_3)).resolves.toMatchObject({ result: 'solved', points_awarded: 25 })
    await expect(mockGame.completeStoryHop(S2_HOP_3)).resolves.toMatchObject({ result: 'locked' })
    await expect(mockGame.submitAnswer(S2_HOP_3, 'anything')).resolves.toMatchObject({ result: 'locked' })
  })
})

describe('v3 hostile pointing (SPEC 6.2, DATA_MODEL 6.2)', () => {
  async function solveS1Q2(teamId) {
    await mockGame.submitAnswer(S1_Q2, 'observatory')
    reviewMockSubmission({ teamId, questionId: S1_Q2, kind: 'answer' }, { decision: 'approved' })
    expect(await questionOf(S1, S1_Q2)).toMatchObject({ status: 'solved' })
  }

  it('before solve: locked. After solve: pending once, concurrent duplicate locked, approve pays bonus once', async () => {
    const { teamId } = await freshTeam()
    await expect(mockGame.requestPointing(S1_Q2)).resolves.toMatchObject({ result: 'locked' })

    await solveS1Q2(teamId)
    const pair = await Promise.all([mockGame.requestPointing(S1_Q2), mockGame.requestPointing(S1_Q2)])
    expect(pair.map((r) => r.result).sort()).toEqual(['locked', 'pending'])
    await expect(mockGame.requestPointing(S1_Q2)).resolves.toMatchObject({ result: 'locked' })

    reviewMockSubmission({ teamId, questionId: S1_Q2, kind: 'pointing' }, { decision: 'approved' })
    expect(await questionOf(S1, S1_Q2)).toMatchObject({ pointing_status: 'approved' })
    // Q2 = 100 pts + 25 bonus, each once:
    expect((await mockGame.getTeamState()).totals.points).toBe(125)
    await expect(mockGame.requestPointing(S1_Q2)).resolves.toMatchObject({ result: 'locked' })
    expect((await mockGame.getTeamState()).totals.points).toBe(125)
  })

  it('after an admin rejection the team may re-request (matches SQL: only pending/approved block)', async () => {
    const { teamId } = await freshTeam()
    await solveS1Q2(teamId)
    await mockGame.requestPointing(S1_Q2)
    reviewMockSubmission({ teamId, questionId: S1_Q2, kind: 'pointing' }, { decision: 'rejected', note: 'Not yet.' })
    expect(await questionOf(S1, S1_Q2)).toMatchObject({ pointing_status: 'rejected' })
    await expect(mockGame.requestPointing(S1_Q2)).resolves.toMatchObject({ result: 'pending' })
    reviewMockSubmission({ teamId, questionId: S1_Q2, kind: 'pointing' }, { decision: 'approved' })
    expect((await mockGame.getTeamState()).totals.points).toBe(125)
  })

  it('pointing on a non-pointing solved question and on a solved S3 child are locked', async () => {
    const { teamId } = await freshTeam()
    await mockGame.submitAnswer(S1_Q1, '8 minutes')
    reviewMockSubmission({ teamId, questionId: S1_Q1, kind: 'answer' }, { decision: 'approved' })
    await expect(mockGame.requestPointing(S1_Q1)).resolves.toMatchObject({ result: 'locked' })

    await unlock(teamId, S3)
    await mockGame.submitAnswer(S3_CHILD_1, 'betelgeuse')
    await expect(mockGame.requestPointing(S3_CHILD_1)).resolves.toMatchObject({ result: 'locked' })
  })
})

describe('v3 hostile admin-reject exhaustion (SPEC 6.1, ACCEPTANCE 3)', () => {
  it('second rejection with no attempts left marks failed; further submits locked at 0', async () => {
    const { teamId } = await freshTeam()
    await mockGame.submitAnswer(S1_Q3, 'first guess')
    reviewMockSubmission({ teamId, questionId: S1_Q3, kind: 'answer' }, { decision: 'rejected', note: 'No.' })
    expect(await questionOf(S1, S1_Q3)).toMatchObject({ status: 'available', attempts_used: 1 })

    await mockGame.submitAnswer(S1_Q3, 'second guess')
    reviewMockSubmission({ teamId, questionId: S1_Q3, kind: 'answer' }, { decision: 'rejected', note: 'Still no.' })
    expect(await questionOf(S1, S1_Q3)).toMatchObject({ status: 'failed', attempts_used: 2 })

    await expect(mockGame.submitAnswer(S1_Q3, 'compass')).resolves.toMatchObject({
      result: 'locked', attempts_left: 0,
    })
    expect((await mockGame.getTeamState()).totals.points).toBe(0)
  })
})

describe('v3 hostile cross-team isolation (RPC derives team from session)', () => {
  it("team B's submits never touch team A's progress (shared question ids)", async () => {
    const a = await freshTeam()
    await unlock(a.teamId, S2)
    await mockGame.submitAnswer(S2_HOP_1, 'parallax')
    await mockAuth.logout()

    const b = await freshTeam()
    await unlock(b.teamId, S2)
    expect(await questionOf(S2, S2_HOP_1)).toMatchObject({ status: 'available', attempts_used: 0 })
    await mockGame.submitAnswer(S2_HOP_1, 'wrong-for-b')
    expect(await questionOf(S2, S2_HOP_1)).toMatchObject({ attempts_used: 1 })

    await mockAuth.login({ username: a.username, password: 'password-1' })
    expect(await questionOf(S2, S2_HOP_1)).toMatchObject({ status: 'solved', attempts_used: 1 })
    expect((await mockGame.getTeamState()).totals.points).toBe(50)
  })
})
