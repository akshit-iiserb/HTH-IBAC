// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MOCK_AUTH_ERRORS, mockAuth, resetMockAuth } from './index.js'

beforeEach(() => {
  localStorage.clear()
  resetMockAuth()
})

describe('mock auth adapter', () => {
  it('signs in a demo team and restores the persisted session', async () => {
    const session = await mockAuth.login({
      username: ' Demo-Andromeda ',
      password: 'demo-password-1',
    })

    expect(session.user).toEqual({
      id: 'demo-team-andromeda',
      username: 'demo-andromeda',
      displayName: 'Team Andromeda',
      email: 'demo-andromeda@hth2027.example',
    })
    expect(session.user).not.toHaveProperty('password')
    await expect(mockAuth.getSession()).resolves.toEqual(session)
    expect(localStorage.getItem('hth.mock.session')).toContain('demo-andromeda')
  })

  it('rejects a wrong password with the generic message', async () => {
    await expect(
      mockAuth.login({ username: 'demo-andromeda', password: 'wrong-password' }),
    ).rejects.toThrow(MOCK_AUTH_ERRORS.login)
  })

  it('registers with the seeded join code and signs the team in', async () => {
    const session = await mockAuth.register({
      joinCode: 'HTH2027',
      teamName: 'Team Lyra',
      username: 'Lyra',
      password: 'password-1',
    })

    expect(session.user.username).toBe('lyra')
    expect(session.user.displayName).toBe('Team Lyra')
    await expect(
      mockAuth.login({ username: 'lyra', password: 'password-1' }),
    ).resolves.toMatchObject({ user: { username: 'lyra' } })
  })

  it('rejects a wrong join code, a duplicate username and a short password', async () => {
    const attempt = (overrides) =>
      mockAuth.register({
        joinCode: 'HTH2027',
        teamName: 'Team X',
        username: 'team-x',
        password: 'password-1',
        ...overrides,
      })

    await expect(attempt({ joinCode: 'WRONG' })).rejects.toThrow(MOCK_AUTH_ERRORS.register)
    await expect(attempt({ username: 'demo-andromeda' })).rejects.toThrow(
      MOCK_AUTH_ERRORS.register,
    )
    await expect(attempt({ password: 'short' })).rejects.toThrow(MOCK_AUTH_ERRORS.register)
    await expect(attempt({ username: 'Bad Name!' })).rejects.toThrow(MOCK_AUTH_ERRORS.register)
  })

  it('logs out by clearing the persisted session', async () => {
    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    await mockAuth.logout()

    await expect(mockAuth.getSession()).resolves.toBeNull()
    expect(localStorage.getItem('hth.mock.session')).toBeNull()
  })

  it('notifies subscribers on sign-in and sign-out until unsubscribed', async () => {
    const listener = vi.fn()
    const unsubscribe = mockAuth.onChange(listener)

    await mockAuth.login({ username: 'demo-andromeda', password: 'demo-password-1' })
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ user: expect.objectContaining({ username: 'demo-andromeda' }) }),
    )

    await mockAuth.logout()
    expect(listener).toHaveBeenLastCalledWith(null)

    unsubscribe()
    await mockAuth.login({ username: 'demo-andromeda', password: 'demo-password-1' })
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('persists newly registered teams in localStorage so other tabs/reloads see them', async () => {
    const { getMockTeamSnapshot } = await import('./auth.js')
    await mockAuth.register({
      joinCode: 'HTH2027',
      teamName: 'Team Lyra',
      username: 'lyra',
      password: 'lyra-password-1',
    })

    expect(localStorage.getItem('hth.mock.teams')).toContain('lyra')
    const snapshot = getMockTeamSnapshot()
    expect(snapshot.map((t) => t.username)).toContain('lyra')
  })
})
