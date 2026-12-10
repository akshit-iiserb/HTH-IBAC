// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  MOCK_ADMIN_KEY,
  mockAdmin,
  mockAuth,
  mockGame,
  resetMockAdmin,
  resetMockAuth,
  resetMockGame,
} from './index.js'
import { MOCK_SECTION_IDS } from './game-fixtures.js'

const S1_QUESTION_2 = 'b1000000-0000-4000-8000-000000000002'

async function signInAdmin() {
  return mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
}

async function signInTeam() {
  return mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
}

beforeEach(() => {
  localStorage.clear()
  resetMockAuth()
  resetMockGame()
  resetMockAdmin()
})

describe('mock admin adapter', () => {
  it('rejects a wrong access key with the generic message', async () => {
    await expect(mockAdmin.login({ accessKey: 'not-the-key' })).rejects.toThrow(
      /sign-in failed/i,
    )
    await expect(mockAdmin.getSession()).resolves.toBeNull()
  })

  it('signs in with the demo key, persists the session and signs out', async () => {
    const session = await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })

    expect(session.user.isAdmin).toBe(true)
    await expect(mockAdmin.getSession()).resolves.toEqual(session)
    // Only the session persists - never the key.
    expect(JSON.stringify(localStorage)).not.toContain(MOCK_ADMIN_KEY)

    await mockAdmin.logout()
    await expect(mockAdmin.getSession()).resolves.toBeNull()
  })

  it('refuses the overview without a session', async () => {
    await expect(mockAdmin.getOverview()).rejects.toThrow(/sign in/i)
  })

  it('reports overview counts that match the mock fixtures', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })

    // 2 demo teams: 4 + 1 solved progress rows, 1 pending answer, and only
    // Andromeda was seen within the last 5 minutes.
    await expect(mockAdmin.getOverview()).resolves.toEqual({
      team_count: 2,
      total_solves: 5,
      pending_count: 1,
      active_teams: 1,
    })
  })

  it('counts a newly registered team as active', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    await mockAuth.register({
      joinCode: 'HTH2027',
      teamName: 'Team Lyra',
      username: 'team-lyra',
      password: 'password-1',
    })

    const overview = await mockAdmin.getOverview()
    expect(overview.team_count).toBe(3)
    expect(overview.active_teams).toBe(2)
    // A fresh team has no progress or submissions yet.
    expect(overview.total_solves).toBe(5)
    expect(overview.pending_count).toBe(1)
  })
})

describe('mock admin verification feed', () => {
  it('refuses the feed and reviews without a session', async () => {
    await expect(mockAdmin.listPendingSubmissions()).rejects.toThrow(/sign in/i)
    await expect(
      mockAdmin.reviewSubmission('e2000000-0000-4000-8000-000000000001', {
        decision: 'approve',
      }),
    ).rejects.toThrow(/sign in/i)
  })

  it('lists pending submissions joined with team and question', async () => {
    await signInAdmin()

    const rows = await mockAdmin.listPendingSubmissions()
    expect(rows).toHaveLength(1)
    expect(Object.keys(rows[0]).sort()).toEqual([
      'answer_text',
      'check_source',
      'created_at',
      'display_name',
      'kind',
      'question_id',
      'question_title',
      'submission_id',
      'team_id',
    ])
    expect(rows[0]).toMatchObject({
      team_id: 'demo-team-cassiopeia',
      display_name: 'Team Cassiopeia',
      question_id: S1_QUESTION_2,
      question_title: 'The Quiet Room',
      kind: 'answer',
      answer_text: 'the observatory',
    })
  })

  it('approves an answer: solves it, awards its points and clears the feed', async () => {
    await signInAdmin()
    const [pending] = await mockAdmin.listPendingSubmissions()

    const result = await mockAdmin.reviewSubmission(pending.submission_id, {
      decision: 'approve',
    })

    expect(result).toMatchObject({
      result: 'approved',
      kind: 'answer',
      progress_status: 'solved',
      points_awarded: 100,
      message: 'Answer approved.',
    })
    await expect(mockAdmin.listPendingSubmissions()).resolves.toEqual([])

    // The team sees the solve and the points.
    await signInTeam()
    const state = await mockGame.getTeamState()
    expect(state.totals).toEqual({ solved_count: 2, points: 200 })
  })

  it('rejects to available while attempts remain, then to failed when exhausted', async () => {
    await signInAdmin()
    const [pending] = await mockAdmin.listPendingSubmissions()

    const first = await mockAdmin.reviewSubmission(pending.submission_id, {
      decision: 'reject',
      note: 'Use the number of minutes.',
    })
    expect(first).toMatchObject({
      result: 'rejected',
      progress_status: 'available',
      message: 'Answer rejected - the team may try again.',
    })

    // The team retries with its last attempt.
    await signInTeam()
    await mockGame.submitAnswer(S1_QUESTION_2, 'eight')
    const [second] = await mockAdmin.listPendingSubmissions()

    const final = await mockAdmin.reviewSubmission(second.submission_id, {
      decision: 'reject',
      note: 'Still not it.',
    })
    expect(final).toMatchObject({
      progress_status: 'failed',
      message: 'Answer rejected - no attempts left.',
    })

    const content = await mockGame.getSectionContent(MOCK_SECTION_IDS.s1)
    const question = content.questions.find((row) => row.id === S1_QUESTION_2)
    expect(question).toMatchObject({ status: 'failed', review_note: 'Still not it.' })
  })

  it('awards a pointing bonus once and refuses a repeat approval', async () => {
    await signInAdmin()
    await signInTeam()

    await mockGame.submitAnswer(S1_QUESTION_2, 'observatory')
    const [answer] = await mockAdmin.listPendingSubmissions()
    await mockAdmin.reviewSubmission(answer.submission_id, { decision: 'approve' })

    await mockGame.requestPointing(S1_QUESTION_2)
    const [pointing] = await mockAdmin.listPendingSubmissions()
    const approved = await mockAdmin.reviewSubmission(pointing.submission_id, {
      decision: 'approve',
    })
    expect(approved).toMatchObject({
      kind: 'pointing',
      points_awarded: 25,
      pointing_status: 'approved',
      message: 'Pointing approved.',
    })

    const state = await mockGame.getTeamState()
    // 100 seeded + 100 for the solve + 25 pointing.
    expect(state.totals.points).toBe(225)

    // The request is no longer pending, so a second approval is refused and
    // never pays the bonus twice.
    await expect(
      mockAdmin.reviewSubmission(pointing.submission_id, { decision: 'approve' }),
    ).rejects.toThrow(/could not review/i)
    await expect(mockGame.getTeamState()).resolves.toMatchObject({ totals: { points: 225 } })
  })

  it('rejects a pointing check so the team can request another', async () => {
    await signInAdmin()
    await signInTeam()

    await mockGame.submitAnswer(S1_QUESTION_2, 'observatory')
    const [answer] = await mockAdmin.listPendingSubmissions()
    await mockAdmin.reviewSubmission(answer.submission_id, { decision: 'approve' })

    await mockGame.requestPointing(S1_QUESTION_2)
    const [pointing] = await mockAdmin.listPendingSubmissions()
    const rejected = await mockAdmin.reviewSubmission(pointing.submission_id, {
      decision: 'reject',
      note: 'Point at the dome, not the quad.',
    })
    expect(rejected).toMatchObject({ pointing_status: 'rejected' })
    await expect(mockGame.requestPointing(S1_QUESTION_2)).resolves.toMatchObject({
      result: 'pending',
    })
  })

  it('rejects an already-reviewed or unknown submission generically', async () => {
    await signInAdmin()
    const [pending] = await mockAdmin.listPendingSubmissions()
    await mockAdmin.reviewSubmission(pending.submission_id, { decision: 'approve' })

    await expect(
      mockAdmin.reviewSubmission(pending.submission_id, { decision: 'approve' }),
    ).rejects.toThrow(/could not review/i)
    await expect(
      mockAdmin.reviewSubmission('no-such-submission', { decision: 'reject', note: 'x' }),
    ).rejects.toThrow(/could not review/i)
    await expect(
      mockAdmin.reviewSubmission(pending.submission_id, { decision: 'maybe' }),
    ).rejects.toThrow(/could not review/i)
  })
})
