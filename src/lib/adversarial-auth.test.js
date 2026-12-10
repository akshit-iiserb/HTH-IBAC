// @vitest-environment happy-dom
// Adversarial (verify/v3): SPEC 4.1/4.2 auth boundaries — mock adapter and
// the landing.js client validators must agree (same rules, both layers).
import { beforeEach, describe, expect, it } from 'vitest'
import { MOCK_ADMIN_KEY, MOCK_JOIN_CODE, mockAdmin, mockAuth, resetMockAuth } from './api/mock/index.js'
import { resetMockTeamAccess } from './api/mock/auth.js'
import {
  validateJoinCode,
  validatePassword,
  validateTeamName,
  validateUsername,
} from '../sections/landing.js'

let seq = 0
const uniq = (base) => `${base}-${(seq += 1)}`

function registerAttempt(overrides = {}) {
  return mockAuth.register({
    joinCode: MOCK_JOIN_CODE,
    teamName: 'Team Probe',
    username: uniq('probe'),
    password: 'password-1',
    ...overrides,
  })
}

beforeEach(() => {
  localStorage.clear()
  resetMockAuth()
  seq = 0
})

describe('v3 hostile usernames (SPEC 4.1: 3-32 chars, a-z 0-9 _ -, stored lowercase)', () => {
  it('rejects "..", dots, spaces, unicode and lengths 2 and 33 (validator and mock agree)', async () => {
    const bad = ['..', 'ab', 'a'.repeat(33), 'caféname', 'naïve', 'a b c', 'a.b', 'ab\tcd', 'éab', 'ab\u200Bcd', '...', '@abc']
    for (const username of bad) {
      expect(validateUsername(username), `validator ${JSON.stringify(username)}`).not.toBe('')
      await expect(registerAttempt({ username }), `mock ${JSON.stringify(username)}`).rejects.toThrow()
    }
  })

  it('accepts lengths 3 and 32, leading _/- and mixed _- digits; stored lowercase', async () => {
    for (const username of ['abc', 'a'.repeat(32), '_abc', '-abc', 'a_b-c9', 'a--b__c9']) {
      expect(validateUsername(username), username).toBe('')
      const s = await registerAttempt({ username })
      expect(s.user.username).toBe(username)
      await mockAuth.logout()
    }
    const upper = await registerAttempt({ username: 'XyZ' })
    expect(upper.user.username).toBe('xyz')
  })

  it('uppercase duplicate is the same account (CaseSTYle vs casestyle)', async () => {
    const s = await registerAttempt({ username: 'CaseSTYle' })
    expect(s.user.username).toBe('casestyle')
    await mockAuth.logout()
    await expect(registerAttempt({ username: 'casestyle' })).rejects.toThrow()
    await expect(registerAttempt({ username: 'CASESTYLE' })).rejects.toThrow()
    await expect(registerAttempt({ username: ' CaseStyle ' })).rejects.toThrow()
    // ...and login is case-insensitive.
    await expect(mockAuth.login({ username: 'CASESTYLE', password: 'password-1' })).resolves.toMatchObject({
      user: { username: 'casestyle' },
    })
  })

  it('demo-team duplicate under different case is rejected', async () => {
    await expect(registerAttempt({ username: 'Demo-Andromeda' })).rejects.toThrow()
    await expect(registerAttempt({ username: 'DEMO-ANDROMEDA' })).rejects.toThrow()
  })
})

describe('v3 hostile display names and passwords (SPEC 4.1: 2-40 chars, password >= 8)', () => {
  it('display name boundaries 1/2/40/41 and whitespace-only (validator and mock agree)', async () => {
    const cases = [
      ['A', false],
      ['AB', true],
      ['x'.repeat(40), true],
      ['x'.repeat(41), false],
      ['   ', false],
      [' A ', false], // trims to 1
      ['  Team X  ', true],
    ]
    for (const [name, ok] of cases) {
      expect(validateTeamName(name) === '', `validator ${JSON.stringify(name)}`).toBe(ok)
      if (ok) {
        const s = await registerAttempt({ teamName: name })
        expect(s.user.displayName).toBe(name.trim())
        await mockAuth.logout()
      } else {
        await expect(registerAttempt({ teamName: name })).rejects.toThrow()
      }
    }
  })

  it('password boundaries 7 fails / 8 passes (validator and mock agree)', async () => {
    expect(validatePassword('1234567')).not.toBe('')
    expect(validatePassword('12345678')).toBe('')
    expect(validatePassword('')).not.toBe('')
    await expect(registerAttempt({ password: '1234567' })).rejects.toThrow()
    await expect(registerAttempt({ password: '12345678' })).resolves.toBeTruthy()
  })

  it('password is exact at login: surrounding spaces are part of the secret', async () => {
    const s = await registerAttempt({ username: 'spacepw-team', password: ' password9 ' })
    expect(s.user.username).toBe('spacepw-team')
    await mockAuth.logout()
    await expect(mockAuth.login({ username: 'spacepw-team', password: 'password9' })).rejects.toThrow()
    await expect(mockAuth.login({ username: 'spacepw-team', password: ' password9 ' })).resolves.toBeTruthy()
  })
})

describe('v3 hostile join code and registration gate (SPEC 4.1)', () => {
  it('whitespace-padded correct code works; padded wrong code does not', async () => {
    expect(validateJoinCode(`  ${MOCK_JOIN_CODE}  `)).toBe('')
    await expect(registerAttempt({ joinCode: `  ${MOCK_JOIN_CODE}\n\t` })).resolves.toBeTruthy()
    await mockAuth.logout()
    await expect(registerAttempt({ joinCode: ` ${MOCK_JOIN_CODE}X ` })).rejects.toThrow()
    await expect(registerAttempt({ joinCode: MOCK_JOIN_CODE.toLowerCase() })).rejects.toThrow()
  })

  it('registration closed in the mock store blocks register, reopening restores it', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    await mockAdmin.setConfig('registration_open', false)
    await expect(registerAttempt()).rejects.toThrow()
    await mockAdmin.setConfig('registration_open', true)
    await expect(registerAttempt()).resolves.toBeTruthy()
  })
})

describe('v3 hostile sessions: reset, revoke, restore', () => {
  it('login after an admin password reset: old password dead, new password works', async () => {
    const s = await registerAttempt({ username: 'reset-target', password: 'old-password-1' })
    const teamId = s.user.id
    await mockAuth.logout()

    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    await mockAdmin.resetTeamCredentials({ teamId, newPassword: 'new-password-2' })

    await expect(mockAuth.login({ username: 'reset-target', password: 'old-password-1' })).rejects.toThrow()
    await expect(mockAuth.login({ username: 'reset-target', password: 'new-password-2' })).resolves.toBeTruthy()
  })

  it('revoking sessions signs that team out (persisted session gone)', async () => {
    const s = await registerAttempt({ username: 'revoke-target', password: 'password-1' })
    expect(await mockAuth.getSession()).not.toBeNull()
    resetMockTeamAccess(s.user.id, { revokeSessions: true })
    await expect(mockAuth.getSession()).resolves.toBeNull()
  })

  it('a password-only reset (no revoke) leaves the existing session alone, like the SQL comment says', async () => {
    const s = await registerAttempt({ username: 'keep-session', password: 'password-1' })
    resetMockTeamAccess(s.user.id, { newPassword: 'replacement-1' })
    await expect(mockAuth.getSession()).resolves.toMatchObject({ user: { username: 'keep-session' } })
  })

  it('short reset password and no-op reset are refused by the mock helper', async () => {
    const s = await registerAttempt({ username: 'reset-rules', password: 'password-1' })
    expect(() => resetMockTeamAccess(s.user.id, { newPassword: '1234567' })).toThrow(/too short/i)
    expect(() => resetMockTeamAccess(s.user.id, {})).toThrow(/nothing to reset/i)
    expect(() => resetMockTeamAccess('no-such-team', { newPassword: 'password-9' })).toThrow(/not found/i)
  })

  it('session does not survive resetMockAuth; demo teams are restored', async () => {
    await mockAuth.login({ username: 'demo-andromeda', password: 'demo-password-1' })
    expect(await mockAuth.getSession()).not.toBeNull()
    resetMockAuth()
    await expect(mockAuth.getSession()).resolves.toBeNull()
    await expect(mockAuth.login({ username: 'demo-andromeda', password: 'demo-password-1' })).resolves.toBeTruthy()
  })

  it('a forged localStorage session must NOT authenticate (session must name a real signed-in team)', async () => {
    localStorage.setItem(
      'hth.mock.session',
      JSON.stringify({ user: { id: 'demo-team-andromeda', username: 'forged', displayName: 'Forged', email: 'f@x.example' } }),
    )
    // Mock-only threat model: getSession trusting unsigned local JSON is the
    // finding. EXPECTED (spec): null until a real login happened.
    await expect(mockAuth.getSession()).resolves.toBeNull()
  })

  it('corrupt stored session JSON is ignored, not a crash', async () => {
    localStorage.setItem('hth.mock.session', '{not json')
    await expect(mockAuth.getSession()).resolves.toBeNull()
    localStorage.setItem('hth.mock.session', JSON.stringify({ nope: 1 }))
    await expect(mockAuth.getSession()).resolves.toBeNull()
    localStorage.setItem('hth.mock.session', JSON.stringify({ user: null }))
    await expect(mockAuth.getSession()).resolves.toBeNull()
  })
})
