// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockAuth, resetMockAuth } from './mock/auth.js'
import { mockAdmin, resetMockAdmin } from './mock/admin.js'
import { MOCK_ADMIN_KEY } from './mock/fixtures.js'
import {
  mockGame,
  resetMockGame,
  resetMockQuestionProgress,
  reviewMockSubmission,
  setMockSectionUnlock,
} from './mock/game.js'
import {
  emitMockAdminEvent,
  emitMockTeamEvent,
  mockRealtime,
  resetMockRealtime,
} from './mock/realtime.js'
import {
  ADMIN_FEED_CHANNEL,
  ADMIN_OVERVIEW_CHANNEL,
  adminBindingsForChannel,
  adminFeedBindings,
  adminOverviewBindings,
  adminTeamBindings,
  adminTeamChannelName,
  subscribeAdmin,
  subscribeTeam,
  teamBindings,
  teamChannelName,
  TEAM_EVENT_TYPES,
  TEAM_REALTIME_STATUS,
  toAdminEvent,
  wireRealtimeRefetch,
} from './realtime.js'

const TEAM = 'demo-team-cassiopeia'
const Q2 = 'b1000000-0000-4000-8000-000000000002'
const Q3 = 'b1000000-0000-4000-8000-000000000003'
const S2 = 'aa000000-0000-4000-8000-000000000002'

beforeEach(() => {
  localStorage.clear()
  resetMockAuth()
  resetMockAdmin()
  resetMockGame()
  resetMockRealtime()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('team channel contract', () => {
  it('names the channel team:<team_id>', () => {
    expect(teamChannelName('user-1')).toBe('team:user-1')
  })

  it('binds the four documented table/event/filter pairs', () => {
    expect(
      teamBindings('user-1').map(({ type, table, event, filter }) => [
        type,
        table,
        event,
        filter,
      ]),
    ).toEqual([
      [TEAM_EVENT_TYPES.sectionUnlock, 'section_unlocks', 'INSERT', 'team_id=eq.user-1'],
      [TEAM_EVENT_TYPES.progress, 'progress', 'UPDATE', 'team_id=eq.user-1'],
      [TEAM_EVENT_TYPES.submission, 'submissions', 'UPDATE', 'team_id=eq.user-1'],
      [TEAM_EVENT_TYPES.team, 'teams', 'UPDATE', 'id=eq.user-1'],
    ])
  })

  it('has no bindings without a team id', () => {
    expect(teamBindings('')).toEqual([])
  })

  it('reports unavailable when there is no transport or team id', () => {
    const onStatus = vi.fn()
    const stop = subscribeTeam({}, 'team-1', { onStatus })
    expect(typeof stop).toBe('function')
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.unavailable)

    onStatus.mockClear()
    subscribeTeam({ subscribe: vi.fn() }, '', { onStatus })
    expect(onStatus).toHaveBeenCalledWith(TEAM_REALTIME_STATUS.unavailable)
  })

  it('reports unavailable when the transport cannot open a channel', () => {
    const onStatus = vi.fn()
    const stop = subscribeTeam(
      {
        subscribe: () => {
          throw new Error('offline')
        },
      },
      'team-1',
      { onStatus },
    )
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.unavailable)
    expect(() => stop()).not.toThrow()
  })

  it('unsubscribes the transport exactly once', () => {
    const transportUnsubscribe = vi.fn()
    const stop = subscribeTeam({ subscribe: () => transportUnsubscribe }, 'team-1')
    stop()
    stop()
    expect(transportUnsubscribe).toHaveBeenCalledOnce()
  })
})

describe('mock team emitter', () => {
  it('delivers unlock, progress and review hints with the postgres payload shape', () => {
    const onEvent = vi.fn()
    const onStatus = vi.fn()
    mockRealtime.subscribeTeam(TEAM, { onEvent, onStatus })
    expect(onStatus).toHaveBeenCalledWith(TEAM_REALTIME_STATUS.connected)

    emitMockTeamEvent(TEAM, 'section_unlocks', { team_id: TEAM, section_id: S2 })
    emitMockTeamEvent(TEAM, 'progress', { team_id: TEAM, question_id: Q2 })
    emitMockTeamEvent(TEAM, 'submissions', { team_id: TEAM, question_id: Q2, status: 'approved' })

    expect(onEvent.mock.calls.map(([event]) => event.type)).toEqual([
      'section_unlock',
      'progress',
      'submission',
    ])
    expect(onEvent.mock.calls[0][0]).toMatchObject({
      table: 'section_unlocks',
      eventType: 'INSERT',
      row: { team_id: TEAM, section_id: S2 },
    })
  })

  it('only delivers to subscribers of that team and that table event', () => {
    const onEvent = vi.fn()
    mockRealtime.subscribeTeam(TEAM, { onEvent })

    emitMockTeamEvent('another-team', 'progress', { team_id: 'another-team' })
    emitMockTeamEvent(TEAM, 'questions', { id: Q2 })
    expect(onEvent).not.toHaveBeenCalled()

    emitMockTeamEvent(TEAM, 'progress', { team_id: TEAM })
    expect(onEvent).toHaveBeenCalledTimes(1)
  })

  it('stops delivery after unsubscribe', () => {
    const onEvent = vi.fn()
    const unsubscribe = mockRealtime.subscribeTeam(TEAM, { onEvent })
    unsubscribe()

    expect(emitMockTeamEvent(TEAM, 'progress', { team_id: TEAM })).toBe(false)
    expect(onEvent).not.toHaveBeenCalled()
  })
})

describe('mock game emits realtime hints', () => {
  it('emits progress after an answer and review events after admin review', async () => {
    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    const events = []
    mockRealtime.subscribeTeam(TEAM, { onEvent: (event) => events.push(event) })

    await mockGame.submitAnswer(Q3, 'compass')
    expect(events.map((event) => event.type)).toContain('progress')

    events.length = 0
    reviewMockSubmission(
      { teamId: TEAM, questionId: Q3, kind: 'answer' },
      { decision: 'approved' },
    )
    expect(events.map((event) => event.type)).toEqual(['submission', 'progress'])
  })

  it('emits a section unlock when the last main question is solved', async () => {
    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    const events = []
    mockRealtime.subscribeTeam(TEAM, { onEvent: (event) => events.push(event) })

    // The demo team already solved Q1; solve Q2 and Q3 through admin review.
    await mockGame.submitAnswer(Q2, 'observatory')
    reviewMockSubmission(
      { teamId: TEAM, questionId: Q2, kind: 'answer' },
      { decision: 'approved' },
    )
    await mockGame.submitAnswer(Q3, 'compass')
    reviewMockSubmission(
      { teamId: TEAM, questionId: Q3, kind: 'answer' },
      { decision: 'approved' },
    )

    const unlock = events.find((event) => event.type === 'section_unlock')
    expect(unlock).toBeTruthy()
    expect(unlock.row).toMatchObject({ team_id: TEAM, section_id: S2 })
  })
})

describe('admin channel contract (RF12)', () => {
  it('names the overview, feed and per-team channels', () => {
    expect(ADMIN_OVERVIEW_CHANNEL).toBe('admin:overview')
    expect(ADMIN_FEED_CHANNEL).toBe('admin:feed')
    expect(adminTeamChannelName('team-1')).toBe('admin:team:team-1')
  })

  it('binds overview to all four tables unfiltered with * events', () => {
    expect(
      adminOverviewBindings().map(({ type, table, event, filter }) => [type, table, event, filter]),
    ).toEqual([
      ['team', 'teams', '*', undefined],
      ['progress', 'progress', '*', undefined],
      ['submission', 'submissions', '*', undefined],
      ['section_unlock', 'section_unlocks', '*', undefined],
    ])
  })

  it('binds feed to submissions INSERT/UPDATE only', () => {
    expect(
      adminFeedBindings().map(({ type, table, event, filter }) => [type, table, event, filter]),
    ).toEqual([
      ['submission', 'submissions', 'INSERT', undefined],
      ['submission', 'submissions', 'UPDATE', undefined],
    ])
  })

  it('binds a team channel filtered by team_id (teams by id)', () => {
    expect(
      adminTeamBindings('team-1').map(({ type, table, event, filter }) => [
        type,
        table,
        event,
        filter,
      ]),
    ).toEqual([
      ['progress', 'progress', '*', 'team_id=eq.team-1'],
      ['section_unlock', 'section_unlocks', '*', 'team_id=eq.team-1'],
      ['submission', 'submissions', '*', 'team_id=eq.team-1'],
      ['team', 'teams', '*', 'id=eq.team-1'],
    ])
    expect(adminTeamBindings('')).toEqual([])
  })

  it('resolves bindings by channel and none for unknown channels', () => {
    expect(adminBindingsForChannel('admin:overview')).toEqual(adminOverviewBindings())
    expect(adminBindingsForChannel('admin:feed')).toEqual(adminFeedBindings())
    expect(adminBindingsForChannel('admin:team:team-1')).toEqual(adminTeamBindings('team-1'))
    expect(adminBindingsForChannel('admin:team:')).toEqual([])
    expect(adminBindingsForChannel('admin:nope')).toEqual([])
    expect(adminBindingsForChannel('team:team-1')).toEqual([])
    expect(adminBindingsForChannel('')).toEqual([])
  })

  it('reduces admin payloads by table for any realtime event, dropping the rest', () => {
    expect(
      toAdminEvent({ table: 'submissions', eventType: 'INSERT', new: { id: 's1' }, old: {} }),
    ).toEqual({
      type: 'submission',
      table: 'submissions',
      eventType: 'INSERT',
      row: { id: 's1' },
      old: {},
    })
    expect(toAdminEvent({ table: 'section_unlocks', eventType: 'DELETE', new: {}, old: {} })?.type)
      .toBe('section_unlock')
    expect(toAdminEvent({ table: 'teams', eventType: 'UPDATE', new: { id: 't1' } })?.type).toBe('team')
    expect(toAdminEvent({ table: 'progress', eventType: 'INSERT', new: {} })?.type).toBe('progress')
    expect(toAdminEvent({ table: 'questions', eventType: 'INSERT', new: {} })).toBeNull()
    expect(toAdminEvent({ table: 'progress', eventType: 'TRUNCATE', new: {} })).toBeNull()
    expect(toAdminEvent(null)).toBeNull()
    expect(toAdminEvent({})).toBeNull()
  })

  it('subscribeAdmin passes channel+bindings to the transport and reduces events', () => {
    const seen = []
    const handlersSeen = {}
    const unsubscribe = vi.fn()
    const transport = {
      subscribe(args) {
        seen.push({ channel: args.channel, bindings: args.bindings })
        Object.assign(handlersSeen, args)
        return unsubscribe
      },
    }
    const onEvent = vi.fn()
    const onStatus = vi.fn()
    const stop = subscribeAdmin(transport, 'admin:feed', { onEvent, onStatus })

    expect(seen).toEqual([{ channel: 'admin:feed', bindings: adminFeedBindings() }])
    handlersSeen.onEvent({ table: 'submissions', eventType: 'INSERT', new: { id: 's1' } })
    // A table outside the realtime contract reduces to nothing (bindings
    // on a real transport would never deliver it in the first place).
    handlersSeen.onEvent({ table: 'questions', eventType: 'UPDATE', new: {} })
    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'submission' }))
    handlersSeen.onStatus('connected')
    expect(onStatus).toHaveBeenCalledWith('connected')

    stop()
    stop()
    expect(unsubscribe).toHaveBeenCalledOnce()
    handlersSeen.onEvent({ table: 'submissions', eventType: 'INSERT', new: { id: 's2' } })
    expect(onEvent).toHaveBeenCalledTimes(1)
  })

  it('reports unavailable for unknown channels, missing transport and throwing transports', () => {
    const onStatus = vi.fn()
    subscribeAdmin({ subscribe: vi.fn() }, 'admin:nope', { onStatus })
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.unavailable)

    onStatus.mockClear()
    subscribeAdmin(null, 'admin:overview', { onStatus })
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.unavailable)

    onStatus.mockClear()
    const stop = subscribeAdmin(
      {
        subscribe() {
          throw new Error('offline')
        },
      },
      'admin:overview',
      { onStatus },
    )
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.unavailable)
    expect(() => stop()).not.toThrow()
  })
})

describe('mock admin emitter', () => {
  it('delivers matching events per channel, respecting table/event/filter bindings', () => {
    const overview = vi.fn()
    const feed = vi.fn()
    const teamEvents = vi.fn()
    mockRealtime.subscribeAdmin('admin:overview', { onEvent: overview })
    mockRealtime.subscribeAdmin('admin:feed', { onEvent: feed })
    mockRealtime.subscribeAdmin('admin:team:team-1', { onEvent: teamEvents })

    expect(
      emitMockAdminEvent('admin:overview', {
        table: 'progress',
        eventType: 'UPDATE',
        new: { team_id: 'team-1', question_id: Q2 },
      }),
    ).toBe(true)
    expect(overview).toHaveBeenCalledTimes(1)
    expect(feed).not.toHaveBeenCalled()

    emitMockAdminEvent('admin:feed', {
      table: 'submissions',
      eventType: 'INSERT',
      new: { id: 's1', team_id: 'team-2' },
    })
    expect(feed).toHaveBeenCalledTimes(1)
    expect(feed.mock.calls[0][0]).toMatchObject({ type: 'submission', eventType: 'INSERT' })

    // Filtered team channel: another team's row is not delivered there.
    emitMockAdminEvent('admin:team:team-1', {
      table: 'submissions',
      eventType: 'UPDATE',
      new: { id: 's2', team_id: 'team-2' },
    })
    expect(teamEvents).not.toHaveBeenCalled()
    emitMockAdminEvent('admin:team:team-1', {
      table: 'submissions',
      eventType: 'UPDATE',
      new: { id: 's2', team_id: 'team-1' },
    })
    expect(teamEvents).toHaveBeenCalledTimes(1)

    // Positional form mirrors emitMockTeamEvent.
    emitMockAdminEvent('admin:overview', 'teams', { id: 'team-9' }, {}, 'UPDATE')
    expect(overview).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'team', table: 'teams' }),
    )
  })

  it('reports connected, stops after unsubscribe and stays silent on reset', () => {
    const onEvent = vi.fn()
    const onStatus = vi.fn()
    const off = mockRealtime.subscribeAdmin('admin:overview', { onEvent, onStatus })
    expect(onStatus).toHaveBeenCalledWith(TEAM_REALTIME_STATUS.connected)
    off()
    expect(
      emitMockAdminEvent('admin:overview', { table: 'teams', eventType: 'UPDATE', new: {} }),
    ).toBe(false)

    mockRealtime.subscribeAdmin('admin:overview', { onEvent })
    resetMockRealtime()
    expect(
      emitMockAdminEvent('admin:overview', { table: 'teams', eventType: 'UPDATE', new: {} }),
    ).toBe(false)
    expect(onEvent).not.toHaveBeenCalled()
  })

  it('is unavailable for unknown admin channels', () => {
    const onStatus = vi.fn()
    const off = mockRealtime.subscribeAdmin('admin:bogus', { onStatus })
    expect(onStatus).toHaveBeenCalledWith(TEAM_REALTIME_STATUS.unavailable)
    expect(typeof off).toBe('function')
  })
})

describe('mock stores emit admin hints', () => {
  it('emits feed/overview INSERT on a pending submit and hints on review', async () => {
    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    const feed = []
    const overview = []
    const teamAdmin = []
    mockRealtime.subscribeAdmin('admin:feed', { onEvent: (e) => feed.push(e) })
    mockRealtime.subscribeAdmin('admin:overview', { onEvent: (e) => overview.push(e) })
    mockRealtime.subscribeAdmin(`admin:team:${TEAM}`, { onEvent: (e) => teamAdmin.push(e) })

    await mockGame.submitAnswer(Q3, 'compass')
    expect(feed.map((e) => [e.table, e.eventType])).toContainEqual(['submissions', 'INSERT'])
    expect(overview.map((e) => e.table)).toContain('submissions')
    expect(overview.map((e) => e.table)).toContain('progress')

    feed.length = 0
    overview.length = 0
    teamAdmin.length = 0
    reviewMockSubmission(
      { teamId: TEAM, questionId: Q3, kind: 'answer' },
      { decision: 'approved' },
    )
    expect(feed.map((e) => [e.table, e.eventType])).toEqual([['submissions', 'UPDATE']])
    expect(teamAdmin.map((e) => e.table)).toEqual(expect.arrayContaining(['submissions', 'progress']))
    // Hint rows never carry answer text.
    expect(JSON.stringify(feed)).not.toContain('compass')
  })

  it('emits overview/team hints on section unlock, lock and question reset', async () => {
    const overview = []
    const teamAdmin = []
    mockRealtime.subscribeAdmin('admin:overview', { onEvent: (e) => overview.push(e) })
    mockRealtime.subscribeAdmin(`admin:team:${TEAM}`, { onEvent: (e) => teamAdmin.push(e) })

    setMockSectionUnlock(TEAM, S2, true)
    expect(overview).toContainEqual(
      expect.objectContaining({ table: 'section_unlocks', eventType: 'INSERT' }),
    )
    expect(teamAdmin).toContainEqual(
      expect.objectContaining({ table: 'section_unlocks', eventType: 'INSERT' }),
    )

    overview.length = 0
    setMockSectionUnlock(TEAM, S2, false)
    expect(overview).toContainEqual(
      expect.objectContaining({ table: 'section_unlocks', eventType: 'DELETE' }),
    )

    overview.length = 0
    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    await mockGame.submitAnswer(Q2, 'observatory')
    overview.length = 0
    reviewMockSubmission(
      { teamId: TEAM, questionId: Q2, kind: 'answer' },
      { decision: 'rejected', note: 'Nope.' },
    )
    overview.length = 0
    resetMockQuestionProgress(TEAM, Q2)
    expect(overview.map((e) => e.table)).toContain('progress')
  })

  it('emits a teams hint on credential reset through the mock admin adapter', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    const overview = []
    mockRealtime.subscribeAdmin('admin:overview', { onEvent: (e) => overview.push(e) })
    await mockAdmin.resetTeamCredentials({ teamId: TEAM, revokeSessions: true })
    expect(overview).toContainEqual(
      expect.objectContaining({ table: 'teams', eventType: 'UPDATE' }),
    )
  })
})

describe('wireRealtimeRefetch', () => {
  it('coalesces bursts into one debounced refetch and cancels on dispose', () => {
    vi.useFakeTimers()
    let handlers
    const refetch = vi.fn()
    const unsubscribe = vi.fn()
    const dispose = wireRealtimeRefetch({
      subscribe: (h) => {
        handlers = h
        return unsubscribe
      },
      refetch,
      fallbackIntervalMs: false,
    })
    handlers.onEvent({})
    handlers.onEvent({})
    handlers.onEvent({})
    vi.advanceTimersByTime(149)
    expect(refetch).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(refetch).toHaveBeenCalledOnce()

    handlers.onEvent({})
    dispose()
    vi.advanceTimersByTime(1000)
    expect(refetch).toHaveBeenCalledOnce()
    expect(unsubscribe).toHaveBeenCalledOnce()
    dispose()
    expect(unsubscribe).toHaveBeenCalledOnce()
  })

  it('always-fallback mode keeps the interval and focus refetch (admin screens)', () => {
    vi.useFakeTimers()
    const refetch = vi.fn()
    const onStatusRef = {}
    const dispose = wireRealtimeRefetch({
      subscribe: (h) => {
        Object.assign(onStatusRef, h)
        h.onStatus('connected')
        return () => {}
      },
      refetch,
      fallbackIntervalMs: 30_000,
      fallbackWhileDisconnectedOnly: false,
    })
    vi.advanceTimersByTime(30_000)
    expect(refetch).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new window.Event('focus'))
    expect(refetch).toHaveBeenCalledTimes(2)
    dispose()
    vi.advanceTimersByTime(60_000)
    expect(refetch).toHaveBeenCalledTimes(2)
  })

  it('disconnected-only mode stops on connected and resumes on error (contestant screens)', () => {
    vi.useFakeTimers()
    const refetch = vi.fn()
    let handlers
    const dispose = wireRealtimeRefetch({
      subscribe: (h) => {
        handlers = h
        h.onStatus('connected')
        return () => {}
      },
      refetch,
      fallbackIntervalMs: 30_000,
      fallbackWhileDisconnectedOnly: true,
    })
    vi.advanceTimersByTime(60_000)
    expect(refetch).not.toHaveBeenCalled()
    handlers.onStatus('error')
    vi.advanceTimersByTime(30_000)
    expect(refetch).toHaveBeenCalledTimes(1)
    handlers.onStatus('unavailable')
    vi.advanceTimersByTime(30_000)
    expect(refetch).toHaveBeenCalledTimes(2)
    handlers.onStatus('connected')
    vi.advanceTimersByTime(60_000)
    expect(refetch).toHaveBeenCalledTimes(2)
    dispose()
  })

  it('treats a missing or throwing subscription as unavailable with fallback running', () => {
    vi.useFakeTimers()
    const refetch = vi.fn()
    const disposeMissing = wireRealtimeRefetch({
      subscribe: null,
      refetch,
      fallbackIntervalMs: 30_000,
      fallbackWhileDisconnectedOnly: true,
    })
    vi.advanceTimersByTime(30_000)
    expect(refetch).toHaveBeenCalledTimes(1)
    disposeMissing()

    const disposeThrowing = wireRealtimeRefetch({
      subscribe: () => {
        throw new Error('no transport')
      },
      refetch,
      fallbackIntervalMs: 30_000,
      fallbackWhileDisconnectedOnly: true,
    })
    vi.advanceTimersByTime(30_000)
    expect(refetch).toHaveBeenCalledTimes(2)
    disposeThrowing()
  })
})
