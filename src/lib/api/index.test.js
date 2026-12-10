// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { admin, auth, game, isMockMode, preloadMockAdapter, realtime } from './index.js'
import {
  MOCK_ADMIN_KEY,
  emitMockAdminEvent,
  emitMockTeamEvent,
  resetMockAdmin,
  resetMockAuth,
  resetMockGame,
  resetMockRealtime,
} from './mock/index.js'

beforeEach(() => {
  localStorage.clear()
  resetMockAuth()
  resetMockAdmin()
  resetMockGame()
  resetMockRealtime()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('api adapter routing', () => {
  it('reads VITE_USE_MOCKS as the mode switch', () => {
    vi.stubEnv('VITE_USE_MOCKS', '1')
    expect(isMockMode()).toBe(true)
    vi.stubEnv('VITE_USE_MOCKS', 'true')
    expect(isMockMode()).toBe(true)
    vi.stubEnv('VITE_USE_MOCKS', '0')
    expect(isMockMode()).toBe(false)
    vi.stubEnv('VITE_USE_MOCKS', '')
    expect(isMockMode()).toBe(false)
  })

  it('routes auth to the mock adapter with no Supabase env vars', async () => {
    vi.stubEnv('VITE_USE_MOCKS', '1')
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', '')

    const session = await auth.login({
      username: 'demo-cassiopeia',
      password: 'demo-password-2',
    })

    expect(session.user.displayName).toBe('Team Cassiopeia')
    await expect(auth.getSession()).resolves.toEqual(session)
    await auth.logout()
    await expect(auth.getSession()).resolves.toBeNull()
  })

  it('routes realtime to the mock emitter and stops on unsubscribe', async () => {
    vi.stubEnv('VITE_USE_MOCKS', '1')
    // T23: the mock adapter is code-split; preload it (as main.js does)
    // so the synchronous subscribe path registers immediately.
    await preloadMockAdapter()

    const events = []
    const off = realtime.subscribeTeam('team-1', { onEvent: (event) => events.push(event) })

    expect(emitMockTeamEvent('team-1', 'progress', { question_id: 'q1' })).toBe(true)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ type: 'progress', table: 'progress' })

    off()
    expect(emitMockTeamEvent('team-1', 'progress', { question_id: 'q1' })).toBe(false)
    expect(events).toHaveLength(1)
  })

  it('routes admin realtime to the mock emitter and stops on unsubscribe (RF12)', async () => {
    vi.stubEnv('VITE_USE_MOCKS', '1')
    await preloadMockAdapter()

    const events = []
    const off = realtime.subscribeAdmin('admin:overview', {
      onEvent: (event) => events.push(event),
    })

    expect(
      emitMockAdminEvent('admin:overview', {
        table: 'submissions',
        eventType: 'INSERT',
        new: { id: 'sub-1' },
      }),
    ).toBe(true)
    // A feed-only emission does not reach the overview subscriber.
    emitMockAdminEvent('admin:feed', {
      table: 'submissions',
      eventType: 'INSERT',
      new: { id: 'sub-2' },
    })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ type: 'submission', table: 'submissions', eventType: 'INSERT' })

    off()
    expect(
      emitMockAdminEvent('admin:overview', {
        table: 'submissions',
        eventType: 'INSERT',
        new: { id: 'sub-3' },
      }),
    ).toBe(false)
    expect(events).toHaveLength(1)
  })

  it('routes admin team progress and overrides to the mock adapter (RF16)', async () => {
    vi.stubEnv('VITE_USE_MOCKS', '1')

    await admin.login({ accessKey: MOCK_ADMIN_KEY })
    const rows = await admin.listTeams()
    expect(rows).toHaveLength(2)

    const detail = await admin.getTeam('demo-team-cassiopeia')
    expect(detail.team.username).toBe('demo-cassiopeia')
    expect(detail.progress.current_section).toBe('Time, Place, Object')

    await admin.setSectionUnlock(
      'demo-team-cassiopeia',
      'aa000000-0000-4000-8000-000000000002',
      true,
    )
    await auth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    const state = await game.getTeamState()
    expect(state.sections.find((row) => row.id.endsWith('0002'))).toMatchObject({
      status: 'unlocked',
    })

    await admin.login({ accessKey: MOCK_ADMIN_KEY })
    await expect(
      admin.resetTeamCredentials({ teamId: 'demo-team-cassiopeia', revokeSessions: true }),
    ).resolves.toMatchObject({ ok: true, sessions_revoked: true })
    await expect(auth.getSession()).resolves.toBeNull()
  })

  it('routes admin history to the mock adapter and reflects feed/team actions (RF17)', async () => {
    vi.stubEnv('VITE_USE_MOCKS', '1')

    await admin.login({ accessKey: MOCK_ADMIN_KEY })
    const [pending] = await admin.listPendingSubmissions()
    await admin.reviewSubmission(pending.submission_id, { decision: 'approve' })
    await admin.setSectionUnlock(
      'demo-team-cassiopeia',
      'aa000000-0000-4000-8000-000000000002',
      true,
    )

    const history = await admin.listHistory({ limit: 25, offset: 0 })
    expect(history.map((row) => row.action)).toEqual(['set_section_unlock', 'review_submission'])
    expect(history[1]).toMatchObject({
      target_type: 'submission',
      target_id: pending.submission_id,
      details: { decision: 'approved', team_id: 'demo-team-cassiopeia' },
    })
    expect(JSON.stringify(history)).not.toContain('HTH2027')
    expect(JSON.stringify(history)).not.toContain(MOCK_ADMIN_KEY)

    const filtered = await admin.listHistory({ action: 'review_submission' })
    expect(filtered).toHaveLength(1)
    await expect(admin.listHistory({ offset: 50 })).resolves.toEqual([])
  })

  it('routes T20 story/answers/media admin methods to the mock adapter (T20)', async () => {
    vi.stubEnv('VITE_USE_MOCKS', '1')
    const HOP_2 = 'b2000000-0000-4000-8000-000000000002'
    const HOP_1 = 'b2000000-0000-4000-8000-000000000001'

    await admin.login({ accessKey: MOCK_ADMIN_KEY })
    const page = await admin.createStoryPage({
      questionId: HOP_2,
      title: 'Facade Page',
      body_md: 'Via the facade.',
    })
    expect(page.title).toBe('Facade Page')
    expect((await admin.listStoryPages(HOP_2)).map((row) => row.title)).toContain('Facade Page')
    await admin.updateStoryPage(page.id, { title: 'Facade Page, Edited' })
    expect((await admin.listStoryPages(HOP_2)).at(-1).title).toBe('Facade Page, Edited')

    const alias = await admin.addAcceptedAnswer(HOP_1, 'facade alias')
    expect((await admin.listAcceptedAnswers(HOP_1)).map((row) => row.answer)).toContain('facade alias')
    await admin.deleteAcceptedAnswer(alias.id)
    expect((await admin.listAcceptedAnswers(HOP_1)).map((row) => row.answer)).not.toContain('facade alias')

    const media = await admin.createMedia({
      question_id: HOP_1,
      url: 'https://example.test/facade.png',
      alt: 'Facade image',
    })
    expect((await admin.listMedia({ questionId: HOP_1 })).map((row) => row.id)).toContain(media.id)
    await admin.updateMedia(media.id, { alt: 'Facade image, labelled' })
    expect((await admin.listMedia({ questionId: HOP_1 }))[0].alt).toBe('Facade image, labelled')
    const moved = await admin.moveMedia(media.id, 'down')
    expect(moved.id).toBe(media.id)
    await admin.deleteMedia(media.id)
    expect((await admin.listMedia({ questionId: HOP_1 })).map((row) => row.id)).not.toContain(media.id)

    await admin.deleteStoryPage(page.id)
    expect((await admin.listStoryPages(HOP_2)).map((row) => row.title)).not.toContain('Facade Page, Edited')

    const uploaded = await admin.uploadMedia({
      ownerKind: 'question',
      ownerId: HOP_1,
      file: { name: 'facade.png', type: 'image/png' },
      alt: 'Uploaded via facade',
    })
    expect(uploaded.url).toMatch(/^data:/)
    expect(uploaded.path).toMatch(new RegExp(`^questions/${HOP_1}/[0-9a-f-]{36}\\.png$`))
  })
})
