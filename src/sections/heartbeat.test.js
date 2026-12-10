// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const gameMocks = vi.hoisted(() => ({
  heartbeat: vi.fn(() => Promise.resolve()),
}))

vi.mock('../lib/api/index.js', () => ({ game: gameMocks }))

import { startHeartbeat } from './heartbeat.js'

beforeEach(() => {
  vi.useFakeTimers()
  gameMocks.heartbeat.mockClear()
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('startHeartbeat', () => {
  it('beats immediately and then on the interval', async () => {
    const stop = startHeartbeat(60_000)
    expect(gameMocks.heartbeat).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(gameMocks.heartbeat).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(gameMocks.heartbeat).toHaveBeenCalledTimes(3)
    stop()
  })

  it('beats again when the tab becomes visible', () => {
    const stop = startHeartbeat(60_000)
    gameMocks.heartbeat.mockClear()

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(gameMocks.heartbeat).toHaveBeenCalledTimes(1)
    stop()
  })

  it('skips beats while hidden and stops completely after cleanup', async () => {
    const stop = startHeartbeat(1000)
    gameMocks.heartbeat.mockClear()

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    await vi.advanceTimersByTimeAsync(5000)
    expect(gameMocks.heartbeat).not.toHaveBeenCalled()

    stop()
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
    await vi.advanceTimersByTimeAsync(5000)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(gameMocks.heartbeat).not.toHaveBeenCalled()
  })

  it('swallows heartbeat failures', async () => {
    gameMocks.heartbeat.mockRejectedValueOnce(new Error('offline'))
    const stop = startHeartbeat(1000)
    // The immediate beat rejects; nothing should surface as unhandled.
    await vi.advanceTimersByTimeAsync(0)
    expect(gameMocks.heartbeat).toHaveBeenCalledTimes(1)
    stop()
  })
})
