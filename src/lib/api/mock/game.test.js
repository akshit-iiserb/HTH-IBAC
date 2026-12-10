// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { getMockTeamSnapshot, mockAuth, resetMockAuth } from './auth.js'
import { mockGame, resetMockGame, reviewMockSubmission } from './game.js'
import { MOCK_SECTION_IDS } from './game-fixtures.js'

const S1_QUESTION_2 = 'b1000000-0000-4000-8000-000000000002'
const S2_HOP_2 = 'b2000000-0000-4000-8000-000000000002'
const S2_HOP_3 = 'b2000000-0000-4000-8000-000000000003'
const S2_HOP_4 = 'b2000000-0000-4000-8000-000000000004'

const QUESTION_KEYS = [
  'answer_available',
  'attempts_used',
  'children_solved',
  'children_total',
  'has_pointing_task',
  'id',
  'max_attempts',
  'media',
  'parent_id',
  'pointing_bonus',
  'pointing_status',
  'points',
  'prompt_md',
  'requires_answer',
  'review_note',
  'sort_order',
  'status',
  'story_pages',
  'title',
]

beforeEach(() => {
  localStorage.clear()
  resetMockAuth()
  resetMockGame()
})

async function signIn(username = 'demo-cassiopeia', password = 'demo-password-2') {
  await mockAuth.login({ username, password })
}

describe('mock game adapter contract', () => {
  it('heartbeat touches the signed-in team last-seen and no-ops signed out', async () => {
    await mockGame.heartbeat()
    await signIn()
    const before = getMockTeamSnapshot().find(
      (team) => team.username === 'demo-cassiopeia',
    )
    await mockGame.heartbeat()
    const after = getMockTeamSnapshot().find(
      (team) => team.username === 'demo-cassiopeia',
    )
    expect(new Date(after.lastSeenAt).getTime()).toBeGreaterThanOrEqual(
      new Date(before.lastSeenAt).getTime(),
    )
    expect(Date.now() - new Date(after.lastSeenAt).getTime()).toBeLessThan(5000)
  })

  it('mirrors get_team_state: sections in order with lock status and totals', async () => {
    await signIn()
    const state = await mockGame.getTeamState()

    expect(state.team).toEqual({ display_name: 'Team Cassiopeia', username: 'demo-cassiopeia' })
    expect(state.sections.map((section) => [section.id, section.status])).toEqual([
      [MOCK_SECTION_IDS.s1, 'unlocked'],
      [MOCK_SECTION_IDS.s2, 'locked'],
      [MOCK_SECTION_IDS.s3, 'locked'],
    ])
    expect(state.sections[1]).toMatchObject({ progression: 'sequential', intro_md: null })
    expect(state.sections[0].intro_md).toContain('Three riddles')
    expect(state.totals).toEqual({ solved_count: 1, points: 100 })
    expect(state.map).toEqual({ available: false, revealed_points: 0 })
  })

  it('reports a completed section and unlocks the next one for the demo team', async () => {
    await signIn('demo-andromeda', 'demo-password-1')
    const state = await mockGame.getTeamState()

    expect(state.sections.map((section) => section.status)).toEqual([
      'completed',
      'unlocked',
      'locked',
    ])
    expect(state.totals).toEqual({ solved_count: 4, points: 375 })
  })

  it('returns the documented locked and not_found payloads', async () => {
    await signIn()
    await expect(mockGame.getSectionContent(MOCK_SECTION_IDS.s3)).resolves.toEqual({
      error: 'locked',
      message: 'This section is locked for your team.',
    })
    await expect(mockGame.getSectionContent('no-such-section')).resolves.toEqual({
      error: 'not_found',
      message: 'Section not found.',
    })
  })

  it('returns section content with exactly the documented question shape', async () => {
    await signIn()
    const content = await mockGame.getSectionContent(MOCK_SECTION_IDS.s1)

    expect(Object.keys(content).sort()).toEqual(['map', 'questions', 'section'])
    expect(Object.keys(content.section).sort()).toEqual([
      'id',
      'intro_md',
      'progression',
      'slug',
      'sort_order',
      'title',
    ])
    expect(content.questions).toHaveLength(3)
    expect(Object.keys(content.questions[2]).sort()).toEqual(QUESTION_KEYS)

    const [first, second, third] = content.questions
    expect(first.status).toBe('solved')
    expect(first.solution_meta).toEqual({
      time: '8 minutes',
      place: 'The Sun',
      object: 'Sunlight',
    })
    expect(second.status).toBe('pending')
    expect(second.attempts_used).toBe(1)
    expect(second.max_attempts).toBe(2)
    expect(third.status).toBe('available')
    // Accepted answers never cross the read boundary.
    expect(JSON.stringify(content)).not.toMatch(/accepted_answers|normalized_answer/)
  })

  it('applies sequential hop visibility: solved hops plus the next unsolved one', async () => {
    await signIn('demo-andromeda', 'demo-password-1')
    const content = await mockGame.getSectionContent(MOCK_SECTION_IDS.s2)

    expect(content.questions.map((question) => question.id)).toEqual([
      'b2000000-0000-4000-8000-000000000001',
      'b2000000-0000-4000-8000-000000000002',
    ])
    expect(content.questions[0].status).toBe('solved')
    expect(content.questions[0].story_pages).toHaveLength(1)
    expect(content.questions[0].story_pages[0].media).toEqual([])
    expect(content.questions[1]).toMatchObject({ status: 'available', attempts_used: 1 })
  })

  it('materializes progress rows on read without changing an existing one', async () => {
    await signIn()
    const first = await mockGame.getSectionContent(MOCK_SECTION_IDS.s1)
    const second = await mockGame.getSectionContent(MOCK_SECTION_IDS.s1)

    expect(second.questions[1].attempts_used).toBe(first.questions[1].attempts_used)
    expect(second.questions[1].status).toBe('pending')
  })

  it('unlocks section 1 for a newly registered team', async () => {
    const session = await mockAuth.register({
      joinCode: 'HTH2027',
      teamName: 'Team Nova',
      username: 'team-nova',
      password: 'password-1',
    })
    const state = await mockGame.getTeamState()

    expect(state.team).toEqual({ display_name: 'Team Nova', username: 'team-nova' })
    expect(state.sections[0].status).toBe('unlocked')
    const content = await mockGame.getSectionContent(MOCK_SECTION_IDS.s1)
    expect(content.questions.map((question) => question.status)).toEqual([
      'available',
      'available',
      'available',
    ])
    expect(session.user.username).toBe('team-nova')
  })

  it('requires a team session, like auth.uid() in the RPCs', async () => {
    await expect(mockGame.getTeamState()).rejects.toThrow('Sign in to continue.')
    await expect(mockGame.getSectionContent(MOCK_SECTION_IDS.s1)).rejects.toThrow(
      'Sign in to continue.',
    )
    await expect(mockGame.submitAnswer(S1_QUESTION_2, 'x')).rejects.toThrow(
      'Sign in to continue.',
    )
    await expect(mockGame.completeStoryHop(S2_HOP_3)).rejects.toThrow('Sign in to continue.')
    await expect(mockGame.requestPointing(S1_QUESTION_2)).rejects.toThrow(
      'Sign in to continue.',
    )
  })
})

describe('mock answer engine: S1 admin-checked flow', () => {
  beforeEach(async () => {
    await signIn() // cassiopeia: q2 is seeded pending with one attempt used
  })

  it('keeps a pending answer locked, shows the rejection note, then fails after the second attempt', async () => {
    // The seeded pending submission locks the input.
    await expect(mockGame.submitAnswer(S1_QUESTION_2, 'another guess')).resolves.toMatchObject({
      result: 'locked',
      message: 'Your answer is waiting for an organizer to review it.',
      attempts_left: 1,
    })

    // An organizer rejects it: the attempt is consumed, the note is shown.
    expect(
      reviewMockSubmission(
        { teamId: 'demo-team-cassiopeia', questionId: S1_QUESTION_2 },
        { decision: 'rejected', note: 'Use the number of minutes.' },
      ),
    ).toMatchObject({ status: 'rejected', review_note: 'Use the number of minutes.' })

    let content = await mockGame.getSectionContent(MOCK_SECTION_IDS.s1)
    let question = content.questions.find((candidate) => candidate.id === S1_QUESTION_2)
    expect(question).toMatchObject({
      status: 'available',
      attempts_used: 1,
      review_note: 'Use the number of minutes.',
    })

    // Second attempt queues another review, with no attempts left.
    await expect(mockGame.submitAnswer(S1_QUESTION_2, '8 minutes')).resolves.toMatchObject({
      result: 'pending',
      attempts_left: 0,
      points_awarded: 0,
    })

    reviewMockSubmission(
      { teamId: 'demo-team-cassiopeia', questionId: S1_QUESTION_2 },
      { decision: 'rejected', note: 'Still not it.' },
    )
    content = await mockGame.getSectionContent(MOCK_SECTION_IDS.s1)
    question = content.questions.find((candidate) => candidate.id === S1_QUESTION_2)
    expect(question).toMatchObject({ status: 'failed', attempts_used: 2 })

    await expect(mockGame.submitAnswer(S1_QUESTION_2, '8')).resolves.toMatchObject({
      result: 'locked',
      message: 'No attempts left - this question is locked.',
      attempts_left: 0,
    })
  })

  it('solves on approval and awards the question points once', async () => {
    reviewMockSubmission(
      { teamId: 'demo-team-cassiopeia', questionId: S1_QUESTION_2 },
      { decision: 'approved' },
    )
    const content = await mockGame.getSectionContent(MOCK_SECTION_IDS.s1)
    const question = content.questions.find((candidate) => candidate.id === S1_QUESTION_2)
    expect(question).toMatchObject({ status: 'solved', points: 100 })
    expect(question.solution_meta).toEqual({
      time: 'Midnight',
      place: 'The Observatory',
      object: 'Telescope',
    })

    const state = await mockGame.getTeamState()
    expect(state.totals).toEqual({ solved_count: 2, points: 200 })
  })
})

describe('mock answer engine: S2 two-strike lock and Continue', () => {
  beforeEach(async () => {
    await signIn('demo-andromeda', 'demo-password-1')
  })

  it('locks a hop after the second wrong answer and keeps the chain blocked', async () => {
    // Hop 2 has one attempt used in the seed: solve it to reach the rest stop.
    await expect(mockGame.submitAnswer(S2_HOP_2, 'spectrum')).resolves.toMatchObject({
      result: 'solved',
      attempts_left: 0,
      points_awarded: 50,
    })

    // The no-answer hop completes with Continue, without consuming attempts.
    await expect(mockGame.completeStoryHop(S2_HOP_3)).resolves.toMatchObject({
      result: 'solved',
      points_awarded: 25,
      message: 'Hop completed.',
    })
    await expect(mockGame.completeStoryHop(S2_HOP_3)).resolves.toMatchObject({
      result: 'locked',
      message: 'This hop is already completed.',
    })

    // Hop 4 is fresh: two wrong answers lock it as failed.
    const first = await mockGame.submitAnswer(S2_HOP_4, 'nope')
    expect(first).toMatchObject({ result: 'wrong', attempts_left: 1, points_awarded: 0 })
    expect(first.message).toBe('Not quite - try again.')

    const second = await mockGame.submitAnswer(S2_HOP_4, 'still nope')
    expect(second).toMatchObject({ result: 'wrong', attempts_left: 0, points_awarded: 0 })
    expect(second.message).toContain('no attempts left')

    await expect(mockGame.submitAnswer(S2_HOP_4, 'zenith')).resolves.toMatchObject({
      result: 'locked',
      attempts_left: 0,
    })

    const content = await mockGame.getSectionContent(MOCK_SECTION_IDS.s2)
    expect(content.questions.map((question) => question.status)).toEqual([
      'solved',
      'solved',
      'solved',
      'failed',
    ])
  })

  it('rejects a no-answer hop through submitAnswer and an answered hop through Continue', async () => {
    await expect(mockGame.completeStoryHop(S2_HOP_2)).resolves.toMatchObject({
      result: 'locked',
      message: 'This hop needs an answer - it cannot be skipped.',
    })

    await mockGame.submitAnswer(S2_HOP_2, 'spectrum')
    await expect(mockGame.submitAnswer(S2_HOP_3, 'anything')).resolves.toMatchObject({
      result: 'locked',
      message: 'This hop has no answer - use Continue.',
    })
  })
})

describe('mock answer engine: S3 unlimited attempts', () => {
  async function reachSection3() {
    await mockAuth.register({
      joinCode: 'HTH2027',
      teamName: 'Team Vega',
      username: 'team-vega',
      password: 'password-1',
    })
    const teamId = 'mock-team-team-vega'

    // Section 1: three admin-checked questions, approved one by one.
    const s1 = await mockGame.getSectionContent(MOCK_SECTION_IDS.s1)
    for (const question of s1.questions) {
      await mockGame.submitAnswer(question.id, 'an answer')
      reviewMockSubmission({ teamId, questionId: question.id }, { decision: 'approved' })
    }

    // Section 2: the four-hop chain.
    await mockGame.submitAnswer('b2000000-0000-4000-8000-000000000001', 'parallax')
    await mockGame.submitAnswer(S2_HOP_2, 'spectrum')
    await mockGame.completeStoryHop(S2_HOP_3)
    await mockGame.submitAnswer(S2_HOP_4, 'zenith')
    return teamId
  }

  it('never locks a sub-question on a wrong answer', async () => {
    await reachSection3()

    const content = await mockGame.getSectionContent(MOCK_SECTION_IDS.s3)
    const child = content.questions.find((question) => question.parent_id)
    expect(child).toMatchObject({ status: 'available', attempts_used: 0, max_attempts: null })

    await expect(mockGame.submitAnswer(child.id, 'wrong')).resolves.toMatchObject({
      result: 'wrong',
      attempts_left: null,
    })
    await expect(mockGame.submitAnswer(child.id, 'wrong again')).resolves.toMatchObject({
      result: 'wrong',
      attempts_left: null,
    })

    const after = await mockGame.getSectionContent(MOCK_SECTION_IDS.s3)
    const same = after.questions.find((question) => question.id === child.id)
    expect(same).toMatchObject({ status: 'available', attempts_used: 2 })
  })

  it('unlocks the next section and awards points as the chain completes', async () => {
    const teamId = await reachSection3()
    const state = await mockGame.getTeamState()
    expect(state.sections.map((section) => section.status)).toEqual([
      'completed',
      'completed',
      'unlocked',
    ])
    expect(teamId).toBe('mock-team-team-vega')
  })
})

describe('mock answer engine: pointing', () => {
  it('requests a pointing check once after solving, then awards the bonus on approval', async () => {
    await mockAuth.register({
      joinCode: 'HTH2027',
      teamName: 'Team Lyra',
      username: 'team-lyra',
      password: 'password-1',
    })
    const teamId = 'mock-team-team-lyra'

    await expect(mockGame.requestPointing(S1_QUESTION_2)).resolves.toMatchObject({
      result: 'locked',
      message: 'Solve this question before requesting a pointing check.',
    })

    await mockGame.submitAnswer(S1_QUESTION_2, 'observatory')
    reviewMockSubmission({ teamId, questionId: S1_QUESTION_2 }, { decision: 'approved' })

    await expect(mockGame.requestPointing(S1_QUESTION_2)).resolves.toMatchObject({
      result: 'pending',
      message: 'Pointing check requested. An organizer will review it.',
    })
    await expect(mockGame.requestPointing(S1_QUESTION_2)).resolves.toMatchObject({
      result: 'locked',
      message: 'A pointing check is already requested for this question.',
    })

    reviewMockSubmission(
      { teamId, questionId: S1_QUESTION_2, kind: 'pointing' },
      { decision: 'approved' },
    )
    await expect(mockGame.requestPointing(S1_QUESTION_2)).resolves.toMatchObject({
      result: 'locked',
      message: 'A pointing check has already been awarded for this question.',
    })

    const content = await mockGame.getSectionContent(MOCK_SECTION_IDS.s1)
    const question = content.questions.find((candidate) => candidate.id === S1_QUESTION_2)
    expect(question.pointing_status).toBe('approved')

    const state = await mockGame.getTeamState()
    // 100 for the solve + 25 approved pointing bonus.
    expect(state.totals.points).toBe(125)
  })
})
