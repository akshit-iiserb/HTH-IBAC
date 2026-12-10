// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockAuth, resetMockAuth } from './mock/auth.js'
import { mockGame, resetMockGame, reviewMockSubmission } from './mock/game.js'
import { emitMockTeamEvent, mockRealtime, resetMockRealtime } from './mock/realtime.js'
import {
  subscribeTeam,
  teamBindings,
  teamChannelName,
  TEAM_EVENT_TYPES,
  TEAM_REALTIME_STATUS,
} from './realtime.js'

const TEAM = 'demo-team-cassiopeia'
const Q2 = 'b1000000-0000-4000-8000-000000000002'
const Q3 = 'b1000000-0000-4000-8000-000000000003'
const S2 = 'aa000000-0000-4000-8000-000000000002'

beforeEach(() => {
  localStorage.clear()
  resetMockAuth()
  resetMockGame()
  resetMockRealtime()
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
