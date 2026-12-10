// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { auth, isMockMode, realtime } from './index.js'
import { emitMockTeamEvent, resetMockAuth, resetMockRealtime } from './mock/index.js'

beforeEach(() => {
  localStorage.clear()
  resetMockAuth()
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

  it('routes realtime to the mock emitter and stops on unsubscribe', () => {
    vi.stubEnv('VITE_USE_MOCKS', '1')

    const events = []
    const off = realtime.subscribeTeam('team-1', { onEvent: (event) => events.push(event) })

    expect(emitMockTeamEvent('team-1', 'progress', { question_id: 'q1' })).toBe(true)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ type: 'progress', table: 'progress' })

    off()
    expect(emitMockTeamEvent('team-1', 'progress', { question_id: 'q1' })).toBe(false)
    expect(events).toHaveLength(1)
  })
})
