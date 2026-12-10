// @vitest-environment happy-dom
// Adversarial (verify/v3): realtime lifecycle abuse vs realtime.js contract
// (unsubscribe exactly once, no delivery after unsubscribe, unknown admin
// channels unavailable, burst coalescing in wireRealtimeRefetch).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emitMockTeamEvent, mockRealtime, resetMockRealtime } from './api/mock/realtime.js'
import { subscribeAdmin, subscribeTeam, wireRealtimeRefetch } from './api/realtime.js'

const TEAM = 'hostile-team'

beforeEach(() => {
  localStorage.clear()
  resetMockRealtime()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('v3 hostile unsubscribe semantics', () => {
  it('double unsubscribe is a no-op for team subscriptions; emit afterwards reaches nobody', () => {
    const onEvent = vi.fn()
    const off = mockRealtime.subscribeTeam(TEAM, { onEvent })
    off()
    expect(() => off()).not.toThrow()
    expect(() => off()).not.toThrow()
    expect(emitMockTeamEvent(TEAM, 'progress', { team_id: TEAM })).toBe(false)
    expect(onEvent).not.toHaveBeenCalled()
  })

  it('double unsubscribe is a no-op for admin subscriptions', () => {
    const onEvent = vi.fn()
    const off = mockRealtime.subscribeAdmin('admin:overview', { onEvent })
    off()
    expect(() => off()).not.toThrow()
    expect(onEvent).not.toHaveBeenCalled()
  })

  it('status/event callbacks arriving after unsubscribe are suppressed (team transport)', () => {
    const captured = {}
    const transportUnsub = vi.fn()
    const transport = {
      subscribe(args) {
        Object.assign(captured, args)
        return transportUnsub
      },
    }
    const onEvent = vi.fn()
    const onStatus = vi.fn()
    const stop = subscribeTeam(transport, TEAM, { onEvent, onStatus })
    captured.onStatus('connected')
    expect(onStatus).toHaveBeenCalledWith('connected')
    onStatus.mockClear()

    stop()
    stop()
    expect(transportUnsub).toHaveBeenCalledOnce()

    captured.onStatus('connected')
    captured.onEvent({ table: 'progress', eventType: 'UPDATE', new: { team_id: TEAM } })
    expect(onStatus).not.toHaveBeenCalled()
    expect(onEvent).not.toHaveBeenCalled()
  })

  it('status/event callbacks after unsubscribe are suppressed (admin transport)', () => {
    const captured = {}
    const transport = {
      subscribe(args) {
        Object.assign(captured, args)
        return vi.fn()
      },
    }
    const onEvent = vi.fn()
    const onStatus = vi.fn()
    const stop = subscribeAdmin(transport, 'admin:feed', { onEvent, onStatus })
    stop()
    captured.onStatus('connected')
    captured.onEvent({ table: 'submissions', eventType: 'INSERT', new: {} })
    expect(onStatus).not.toHaveBeenCalled()
    expect(onEvent).not.toHaveBeenCalled()
  })
})

describe('v3 hostile channel names for subscribeAdmin', () => {
  it('wrong/empty/case-variant/whitespace channels are unavailable and never deliver', () => {
    for (const channel of ['admin:bogus', 'admin:team:', 'ADMIN:OVERVIEW', 'admin:overview ', ' admin:feed', '', 'team:x', null, undefined]) {
      const onStatus = vi.fn()
      const onEvent = vi.fn()
      const off = mockRealtime.subscribeAdmin(channel, { onStatus, onEvent })
      expect(onStatus, JSON.stringify(channel)).toHaveBeenCalledWith('unavailable')
      expect(typeof off).toBe('function')
      expect(() => off()).not.toThrow()
      expect(onEvent).not.toHaveBeenCalled()
    }
  })

  it('subscribeTeam with an empty/missing team id is unavailable, not a global channel', () => {
    for (const id of ['', null, undefined]) {
      const onStatus = vi.fn()
      const off = mockRealtime.subscribeTeam(id, { onStatus, onEvent: vi.fn() })
      expect(onStatus).toHaveBeenCalledWith('unavailable')
      expect(typeof off).toBe('function')
    }
    expect(emitMockTeamEvent('', 'progress', { team_id: '' })).toBe(false)
  })
})

describe('v3 hostile team-channel filter: a row for another team must not deliver', () => {
  it('emitMockTeamEvent for team A carrying a team-B row is not delivered to A', () => {
    const onEvent = vi.fn()
    mockRealtime.subscribeTeam(TEAM, { onEvent })
    // The realtime.js bindings filter on team_id=eq.<id>; the mock emitter
    // must honor the same filter on the row, like the admin emitter does.
    const delivered = emitMockTeamEvent(TEAM, 'progress', { team_id: 'someone-else', question_id: 'q1' })
    expect(delivered).toBe(false)
    expect(onEvent).not.toHaveBeenCalled()
  })

  it('control: a row naming the subscribed team does deliver', () => {
    const onEvent = vi.fn()
    mockRealtime.subscribeTeam(TEAM, { onEvent })
    expect(emitMockTeamEvent(TEAM, 'progress', { team_id: TEAM, question_id: 'q1' })).toBe(true)
    expect(onEvent).toHaveBeenCalledOnce()
  })
})

describe('v3 hostile burst coalescing (wireRealtimeRefetch)', () => {
  it('25-event burst coalesces to exactly one refetch; a later burst refetches once more', () => {
    vi.useFakeTimers()
    let handlers
    const refetch = vi.fn()
    const dispose = wireRealtimeRefetch({
      subscribe: (h) => {
        handlers = h
        return () => {}
      },
      refetch,
      fallbackIntervalMs: false,
    })
    for (let i = 0; i < 25; i += 1) handlers.onEvent({ i })
    vi.advanceTimersByTime(150)
    expect(refetch).toHaveBeenCalledTimes(1)

    for (let i = 0; i < 25; i += 1) handlers.onEvent({ i })
    vi.advanceTimersByTime(150)
    expect(refetch).toHaveBeenCalledTimes(2)
    dispose()
  })

  it('dispose mid-burst cancels the pending refetch; events after dispose are inert', () => {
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
    for (let i = 0; i < 10; i += 1) handlers.onEvent({})
    dispose()
    dispose()
    vi.advanceTimersByTime(1000)
    expect(refetch).not.toHaveBeenCalled()
    expect(unsubscribe).toHaveBeenCalledOnce()
    handlers.onEvent({})
    vi.advanceTimersByTime(1000)
    expect(refetch).not.toHaveBeenCalled()
  })

  it('status flapping connected->error->connected keeps fallback counts exact (disconnected-only)', () => {
    vi.useFakeTimers()
    let handlers
    const refetch = vi.fn()
    const dispose = wireRealtimeRefetch({
      subscribe: (h) => {
        handlers = h
        h.onStatus('connected')
        return () => {}
      },
      refetch,
      fallbackIntervalMs: 10_000,
      fallbackWhileDisconnectedOnly: true,
    })
    vi.advanceTimersByTime(30_000)
    expect(refetch).toHaveBeenCalledTimes(0)
    handlers.onStatus('error')
    vi.advanceTimersByTime(10_000)
    expect(refetch).toHaveBeenCalledTimes(1)
    handlers.onStatus('connected')
    vi.advanceTimersByTime(30_000)
    expect(refetch).toHaveBeenCalledTimes(1)
    handlers.onStatus('unavailable')
    vi.advanceTimersByTime(20_000)
    expect(refetch).toHaveBeenCalledTimes(3)
    dispose()
    vi.advanceTimersByTime(20_000)
    expect(refetch).toHaveBeenCalledTimes(3)
  })
})
