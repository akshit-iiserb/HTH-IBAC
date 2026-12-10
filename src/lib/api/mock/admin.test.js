// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  MOCK_ADMIN_KEY,
  getMockAdminActions,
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

describe('mock admin team progress and overrides (RF16)', () => {
  const ANDROMEDA = 'demo-team-andromeda'
  const CASSIOPEIA = 'demo-team-cassiopeia'
  const S1_QUESTION_1 = 'b1000000-0000-4000-8000-000000000001'

  it('refuses team reads and overrides without a session', async () => {
    await expect(mockAdmin.listTeams()).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.getTeam(CASSIOPEIA)).rejects.toThrow(/sign in/i)
    await expect(
      mockAdmin.setSectionUnlock(CASSIOPEIA, MOCK_SECTION_IDS.s2, true),
    ).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.resetQuestion(CASSIOPEIA, S1_QUESTION_2)).rejects.toThrow(/sign in/i)
    await expect(
      mockAdmin.resetTeamCredentials({ teamId: CASSIOPEIA, revokeSessions: true }),
    ).rejects.toThrow(/sign in/i)
    await expect(
      mockAdmin.resetTeamAccess(CASSIOPEIA, { revokeSessions: true }),
    ).rejects.toThrow(/sign in/i)
  })

  it('lists every team with current section, solves, attempts, points, last seen and session state', async () => {
    await signInAdmin()

    const rows = await mockAdmin.listTeams()
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.team_id === ANDROMEDA)).toMatchObject({
      username: 'demo-andromeda',
      display_name: 'Team Andromeda',
      current_section: 'The Wiki Hop',
      solved_count: 4,
      attempts_used: 7,
      total_points: 375,
      // Fixture heartbeat is 2 minutes ago.
      session_state: 'active',
    })
    expect(rows.find((row) => row.team_id === CASSIOPEIA)).toMatchObject({
      username: 'demo-cassiopeia',
      current_section: 'Time, Place, Object',
      solved_count: 1,
      attempts_used: 2,
      total_points: 100,
      // Fixture heartbeat is 12 minutes ago: past active, within a day.
      session_state: 'idle',
    })
    for (const row of rows) {
      expect(row.last_seen_at).toBeTruthy()
      expect(Date.parse(row.last_seen_at)).toBeLessThanOrEqual(Date.now())
      // Roster rows never carry credentials.
      expect(JSON.stringify(row)).not.toContain('password')
    }
  })

  it('returns one team detail with sections, questions, attempts and pending state', async () => {
    await signInAdmin()

    const detail = await mockAdmin.getTeam(CASSIOPEIA)
    expect(detail.team).toMatchObject({
      id: CASSIOPEIA,
      username: 'demo-cassiopeia',
      display_name: 'Team Cassiopeia',
      is_active: true,
      session_state: 'idle',
    })
    expect(detail.progress).toMatchObject({
      current_section: 'Time, Place, Object',
      solved_count: 1,
      attempts_used: 2,
      total_points: 100,
      session_state: 'idle',
    })
    expect(detail.sections.map((s) => [s.title, s.unlocked])).toEqual([
      ['Time, Place, Object', true],
      ['The Wiki Hop', false],
      ['The Constellation Chase', false],
    ])

    const pending = detail.questions.find((q) => q.question_id === S1_QUESTION_2)
    expect(pending).toMatchObject({
      title: 'The Quiet Room',
      status: 'available',
      pending: true,
      attempts_used: 1,
      max_attempts: 2,
      points_awarded: 0,
      pointing_status: 'none',
      solved_at: null,
    })
    const solved = detail.questions.find((q) => q.question_id === S1_QUESTION_1)
    expect(solved).toMatchObject({ status: 'solved', points_awarded: 100 })

    await expect(mockAdmin.getTeam('no-such-team')).rejects.toThrow(/could not load this team/i)
  })

  it('unlocks and locks a section for that team only, visible via getTeamState and section content', async () => {
    await signInAdmin()
    await mockAdmin.setSectionUnlock(CASSIOPEIA, MOCK_SECTION_IDS.s2, true)

    let detail = await mockAdmin.getTeam(CASSIOPEIA)
    expect(detail.sections.find((s) => s.id === MOCK_SECTION_IDS.s2).unlocked).toBe(true)
    expect(detail.progress.current_section).toBe('The Wiki Hop')

    // The team itself can now read section 2.
    await signInTeam()
    const state = await mockGame.getTeamState()
    expect(state.sections.find((s) => s.id === MOCK_SECTION_IDS.s2)).toMatchObject({
      status: 'unlocked',
    })
    const content = await mockGame.getSectionContent(MOCK_SECTION_IDS.s2)
    expect(content.error).toBeUndefined()
    expect(content.section.slug).toBe('the-wiki-hop')

    // Locking Cassiopeia's section 1 only affects Cassiopeia.
    await signInAdmin()
    await mockAdmin.setSectionUnlock(CASSIOPEIA, MOCK_SECTION_IDS.s1, false)
    detail = await mockAdmin.getTeam(CASSIOPEIA)
    expect(detail.sections.find((s) => s.id === MOCK_SECTION_IDS.s1).unlocked).toBe(false)

    await signInTeam()
    await expect(mockGame.getSectionContent(MOCK_SECTION_IDS.s1)).resolves.toMatchObject({
      error: 'locked',
    })

    await expect(
      mockAdmin.setSectionUnlock('no-such-team', MOCK_SECTION_IDS.s1, true),
    ).rejects.toThrow(/could not change the section lock/i)
    await expect(
      mockAdmin.setSectionUnlock(CASSIOPEIA, 'no-such-section', true),
    ).rejects.toThrow(/could not change the section lock/i)
  })

  it('resets a stuck question: attempts cleared, failed cleared, pending rejected', async () => {
    await signInAdmin()
    expect(await mockAdmin.listPendingSubmissions()).toHaveLength(1)

    const result = await mockAdmin.resetQuestion(CASSIOPEIA, S1_QUESTION_2)
    expect(result).toMatchObject({ ok: true, rejected_submissions: 1 })

    const detail = await mockAdmin.getTeam(CASSIOPEIA)
    const question = detail.questions.find((q) => q.question_id === S1_QUESTION_2)
    expect(question).toMatchObject({
      status: 'available',
      pending: false,
      attempts_used: 0,
    })
    expect(detail.progress.attempts_used).toBe(1)
    await expect(mockAdmin.listPendingSubmissions()).resolves.toEqual([])

    // The team sees the reset note and can try again.
    await signInTeam()
    const content = await mockGame.getSectionContent(MOCK_SECTION_IDS.s1)
    const row = content.questions.find((q) => q.id === S1_QUESTION_2)
    expect(row).toMatchObject({
      status: 'available',
      attempts_used: 0,
      review_note: 'Question reset by an organizer.',
    })
  })

  it('clears a failed question so the team can retry it', async () => {
    await signInAdmin()
    const [pending] = await mockAdmin.listPendingSubmissions()
    await mockAdmin.reviewSubmission(pending.submission_id, {
      decision: 'reject',
      note: 'Not it.',
    })
    await signInTeam()
    await mockGame.submitAnswer(S1_QUESTION_2, 'eight')
    // Second pending answer; rejecting it exhausts the attempts.
    const [second] = await mockAdmin.listPendingSubmissions().catch(async () => {
      await signInAdmin()
      return mockAdmin.listPendingSubmissions()
    })
    await signInAdmin()
    const reviewed = await mockAdmin.reviewSubmission(second.submission_id, {
      decision: 'reject',
      note: 'Still not it.',
    })
    expect(reviewed).toMatchObject({ progress_status: 'failed' })

    await mockAdmin.resetQuestion(CASSIOPEIA, S1_QUESTION_2)
    const detail = await mockAdmin.getTeam(CASSIOPEIA)
    expect(
      detail.questions.find((q) => q.question_id === S1_QUESTION_2),
    ).toMatchObject({ status: 'available', attempts_used: 0 })
  })

  it('refuses to reset a solved question', async () => {
    await signInAdmin()
    await expect(mockAdmin.resetQuestion(CASSIOPEIA, S1_QUESTION_1)).rejects.toThrow(
      /could not reset this question/i,
    )
    await expect(mockAdmin.resetQuestion('no-such-team', S1_QUESTION_2)).rejects.toThrow(
      /could not reset this question/i,
    )
    await expect(mockAdmin.resetQuestion(CASSIOPEIA, 'no-such-question')).rejects.toThrow(
      /could not reset this question/i,
    )
  })

  it('resets a password and revokes sessions without ever returning the password', async () => {
    await signInAdmin()
    const result = await mockAdmin.resetTeamCredentials({
      teamId: CASSIOPEIA,
      newPassword: 'brand-new-pass-9',
      revokeSessions: true,
    })
    expect(result).toMatchObject({ ok: true, password_reset: true, sessions_revoked: true })
    expect(JSON.stringify(result)).not.toContain('brand-new-pass-9')

    await expect(
      mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' }),
    ).rejects.toThrow(/could not sign in/i)
    const session = await mockAuth.login({
      username: 'demo-cassiopeia',
      password: 'brand-new-pass-9',
    })
    expect(session.user.username).toBe('demo-cassiopeia')
  })

  it('revokes only sessions: the team is signed out but keeps its password', async () => {
    await signInAdmin()
    await signInTeam()
    await expect(mockAuth.getSession()).resolves.not.toBeNull()

    await expect(
      mockAdmin.resetTeamCredentials({ teamId: CASSIOPEIA, revokeSessions: true }),
    ).resolves.toMatchObject({ ok: true, password_reset: false, sessions_revoked: true })
    await expect(mockAuth.getSession()).resolves.toBeNull()

    const again = await mockAuth.login({
      username: 'demo-cassiopeia',
      password: 'demo-password-2',
    })
    expect(again.user.username).toBe('demo-cassiopeia')
  })

  it('rejects a short or empty reset generically; positional alias works', async () => {
    await signInAdmin()
    await expect(
      mockAdmin.resetTeamCredentials({ teamId: CASSIOPEIA, newPassword: 'short' }),
    ).rejects.toThrow(/could not reset this team/i)
    await expect(mockAdmin.resetTeamCredentials({ teamId: CASSIOPEIA })).rejects.toThrow(
      /could not reset this team/i,
    )
    await expect(
      mockAdmin.resetTeamCredentials({ teamId: 'no-such-team', revokeSessions: true }),
    ).rejects.toThrow(/could not reset this team/i)

    // The old password still works after the refused short reset.
    const session = await mockAuth.login({
      username: 'demo-cassiopeia',
      password: 'demo-password-2',
    })
    expect(session.user.username).toBe('demo-cassiopeia')

    // Positional prior-art form and the resetTeamAccess alias both work.
    await expect(
      mockAdmin.resetTeamCredentials(CASSIOPEIA, { revokeSessions: true }),
    ).resolves.toMatchObject({ ok: true, sessions_revoked: true })
    await expect(
      mockAdmin.resetTeamAccess(CASSIOPEIA, { revokeSessions: true }),
    ).resolves.toMatchObject({ ok: true, sessions_revoked: true })
  })
})

describe('mock admin history log (RF17)', () => {
  const CASSIOPEIA = 'demo-team-cassiopeia'
  const S1_QUESTION_1 = 'b1000000-0000-4000-8000-000000000001'

  it('refuses the history without a session', async () => {
    await expect(mockAdmin.listHistory()).rejects.toThrow(/sign in/i)
  })

  it('starts empty and logs a review with the SQL review_submission shape', async () => {
    await signInAdmin()
    await expect(mockAdmin.listHistory()).resolves.toEqual([])

    const [pending] = await mockAdmin.listPendingSubmissions()
    await mockAdmin.reviewSubmission(pending.submission_id, { decision: 'approve' })

    const rows = await mockAdmin.listHistory()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      admin_id: 'mock-admin',
      action: 'review_submission',
      target_type: 'submission',
      target_id: pending.submission_id,
      details: {
        decision: 'approved',
        kind: 'answer',
        team_id: CASSIOPEIA,
        question_id: S1_QUESTION_2,
        note: null,
        points_awarded: 100,
      },
    })
    expect(typeof rows[0].id).toBe('string')
    expect(Number.isNaN(Date.parse(rows[0].created_at))).toBe(false)
  })

  it('logs reject decisions with the trimmed note', async () => {
    await signInAdmin()
    const [pending] = await mockAdmin.listPendingSubmissions()
    await mockAdmin.reviewSubmission(pending.submission_id, {
      decision: 'reject',
      note: '  Use the number of minutes.  ',
    })

    const [row] = await mockAdmin.listHistory()
    expect(row.details).toMatchObject({ decision: 'rejected', note: 'Use the number of minutes.', points_awarded: 0 })
  })

  it('logs unlock/lock, question reset and credential reset with SQL names and sanitized details', async () => {
    await signInAdmin()
    await mockAdmin.setSectionUnlock(CASSIOPEIA, MOCK_SECTION_IDS.s2, true)
    await mockAdmin.setSectionUnlock(CASSIOPEIA, MOCK_SECTION_IDS.s2, false)
    await mockAdmin.resetQuestion(CASSIOPEIA, S1_QUESTION_2)
    await mockAdmin.resetTeamCredentials({
      teamId: CASSIOPEIA,
      newPassword: 'brand-new-pass-9',
      revokeSessions: true,
    })

    const rows = await mockAdmin.listHistory({ limit: 100 })
    // Newest first, exactly the order the actions happened in reverse.
    expect(rows.map((row) => row.action)).toEqual([
      'team_reset',
      'reset_question',
      'set_section_unlock',
      'set_section_unlock',
    ])
    expect(rows[0]).toMatchObject({
      target_type: 'team',
      target_id: CASSIOPEIA,
      details: { password_reset: true, sessions_revoked: true },
    })
    expect(rows[1]).toMatchObject({
      target_type: 'team',
      target_id: CASSIOPEIA,
      details: { question_id: S1_QUESTION_2, rejected_submissions: 1 },
    })
    expect(rows[2]).toMatchObject({
      target_type: 'team',
      target_id: CASSIOPEIA,
      details: { section_id: MOCK_SECTION_IDS.s2, unlocked: false },
    })
    expect(rows[3].details).toMatchObject({ unlocked: true })

    // No secret of any kind anywhere in the log.
    const serialized = JSON.stringify(getMockAdminActions())
    expect(serialized).not.toContain('brand-new-pass-9')
    expect(serialized).not.toContain('demo-password-2')
    expect(serialized).not.toContain('HTH2027')
    expect(serialized).not.toContain(MOCK_ADMIN_KEY)

    // A refused action (solved question) writes no audit row.
    await expect(mockAdmin.resetQuestion(CASSIOPEIA, S1_QUESTION_1)).rejects.toThrow(
      /could not reset this question/i,
    )
    await expect(mockAdmin.listHistory({ limit: 100 })).resolves.toHaveLength(4)
  })

  it('paginates newest first and filters by action, prefix, admin and date range', async () => {
    await signInAdmin()
    await mockAdmin.setSectionUnlock(CASSIOPEIA, MOCK_SECTION_IDS.s2, true)
    await mockAdmin.setSectionUnlock(CASSIOPEIA, MOCK_SECTION_IDS.s2, false)
    await mockAdmin.setSectionUnlock(CASSIOPEIA, MOCK_SECTION_IDS.s3, true)
    await mockAdmin.resetQuestion(CASSIOPEIA, S1_QUESTION_2)
    await mockAdmin.resetTeamCredentials({ teamId: CASSIOPEIA, revokeSessions: true })

    const all = await mockAdmin.listHistory()
    expect(all.map((row) => row.action)).toEqual([
      'team_reset',
      'reset_question',
      'set_section_unlock',
      'set_section_unlock',
      'set_section_unlock',
    ])

    // Pagination slices the newest-first ordering.
    const page1 = await mockAdmin.listHistory({ limit: 2, offset: 0 })
    const page2 = await mockAdmin.listHistory({ limit: 2, offset: 2 })
    const page3 = await mockAdmin.listHistory({ limit: 2, offset: 4 })
    expect(page1.map((row) => row.id)).toEqual(all.slice(0, 2).map((row) => row.id))
    expect(page2.map((row) => row.id)).toEqual(all.slice(2, 4).map((row) => row.id))
    expect(page3.map((row) => row.id)).toEqual(all.slice(4).map((row) => row.id))
    await expect(mockAdmin.listHistory({ offset: 99 })).resolves.toEqual([])

    // Exact action, prefix family and admin id predicates.
    await expect(
      mockAdmin.listHistory({ action: 'set_section_unlock', limit: 100 }),
    ).resolves.toHaveLength(3)
    await expect(
      mockAdmin.listHistory({ actionPrefix: 'set_', limit: 100 }),
    ).resolves.toHaveLength(3)
    await expect(
      mockAdmin.listHistory({ actionPrefix: 'reset_', limit: 100 }),
    ).resolves.toHaveLength(1)
    await expect(
      mockAdmin.listHistory({ adminId: 'mock-admin', limit: 100 }),
    ).resolves.toHaveLength(5)
    await expect(mockAdmin.listHistory({ adminId: 'someone-else' })).resolves.toEqual([])

    // Date range: today includes everything, a future/past window excludes it.
    const today = new Date().toISOString().slice(0, 10)
    await expect(mockAdmin.listHistory({ from: today, limit: 100 })).resolves.toHaveLength(5)
    await expect(mockAdmin.listHistory({ to: today, limit: 100 })).resolves.toHaveLength(5)
    await expect(mockAdmin.listHistory({ from: '2999-01-01', limit: 100 })).resolves.toEqual([])
    await expect(mockAdmin.listHistory({ to: '2000-01-01', limit: 100 })).resolves.toEqual([])
  })

  it('returns copies: mutating a returned row does not rewrite the log', async () => {
    await signInAdmin()
    await mockAdmin.setSectionUnlock(CASSIOPEIA, MOCK_SECTION_IDS.s2, true)

    const [row] = await mockAdmin.listHistory()
    row.details.unlocked = 'tampered'
    row.action = 'tampered'

    const [again] = await mockAdmin.listHistory()
    expect(again.action).toBe('set_section_unlock')
    expect(again.details.unlocked).toBe(true)
  })
})
