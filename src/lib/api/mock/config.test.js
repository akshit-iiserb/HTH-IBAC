// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  MOCK_ADMIN_KEY,
  MOCK_JOIN_CODE,
  getMockAdminActions,
  mockAdmin,
  mockAuth,
  mockGame,
  resetMockAdmin,
  resetMockAuth,
  resetMockGame,
} from './index.js'
import { MOCK_SECTION_IDS } from './game-fixtures.js'

const NEW_CODE = 'NEWCODE42'

let usernameSequence = 0

function registerAttempt(overrides = {}) {
  usernameSequence += 1
  return mockAuth.register({
    joinCode: MOCK_JOIN_CODE,
    teamName: 'Team Probe',
    username: `probe-${usernameSequence}`,
    password: 'password-1',
    ...overrides,
  })
}

beforeEach(() => {
  localStorage.clear()
  resetMockAuth()
  resetMockGame()
  resetMockAdmin()
  usernameSequence = 0
})

async function signInAdmin() {
  return mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
}

describe('mock game config (T21)', () => {
  it('refuses config reads and writes without an admin session', async () => {
    await expect(mockAdmin.getConfig()).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.setConfig('event_name', 'Other')).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.rotateJoinCode(NEW_CODE)).rejects.toThrow(/sign in/i)
  })

  it('returns only the public-safe keys, with no join-code material anywhere', async () => {
    await signInAdmin()

    const config = await mockAdmin.getConfig()
    expect(Object.keys(config).sort()).toEqual([
      'event_name',
      'map_height',
      'map_image_url',
      'map_width',
      'registration_open',
    ])
    expect(config).toEqual({
      event_name: 'Hunting the Heavens 2027',
      registration_open: true,
      map_image_url: '/map-placeholder.svg',
      map_width: 1600,
      map_height: 1000,
    })
    expect(JSON.stringify(config)).not.toContain(MOCK_JOIN_CODE)
    expect(JSON.stringify(config)).not.toContain('join_code_hash')
    expect(JSON.stringify(config)).not.toContain('$2')
  })

  it('round-trips map settings into the contestant map payload in the same session', async () => {
    await signInAdmin()
    await mockAdmin.setConfig('map_image_url', '/new-campus-map.svg')
    await mockAdmin.setConfig('map_width', 2000)
    await mockAdmin.setConfig('map_height', 1200)

    await mockAuth.login({ username: 'demo-andromeda', password: 'demo-password-1' })
    const content = await mockGame.getSectionContent(MOCK_SECTION_IDS.s1)
    expect(content.map).toMatchObject({
      image_url: '/new-campus-map.svg',
      width: 2000,
      height: 1200,
    })
  })

  it('blocks registration while registration_open is false, then reopens it', async () => {
    await signInAdmin()
    await mockAdmin.setConfig('registration_open', false)
    await expect(mockAdmin.getConfig()).resolves.toMatchObject({ registration_open: false })

    await expect(registerAttempt()).rejects.toThrow(
      'Registration failed. Check your details and try again.',
    )

    await mockAdmin.setConfig('registration_open', true)
    await expect(registerAttempt()).resolves.toMatchObject({
      user: { username: 'probe-2' },
    })
  })

  it('rotates the join code: old code fails, new code registers, nothing leaks', async () => {
    await signInAdmin()

    const result = await mockAdmin.rotateJoinCode(`  ${NEW_CODE}  `)
    expect(result).toEqual({ ok: true })
    expect(JSON.stringify(result)).not.toContain(NEW_CODE)

    await expect(registerAttempt({ joinCode: MOCK_JOIN_CODE })).rejects.toThrow(
      'Registration failed. Check your details and try again.',
    )
    await expect(registerAttempt({ joinCode: NEW_CODE })).resolves.toMatchObject({
      user: { username: 'probe-2' },
    })

    const config = await mockAdmin.getConfig()
    expect(JSON.stringify(config)).not.toContain(NEW_CODE)
    expect(JSON.stringify(config)).not.toContain(MOCK_JOIN_CODE)

    const actions = getMockAdminActions()
    const rotated = actions.find((row) => row.action === 'rotate_join_code')
    expect(rotated).toBeTruthy()
    expect(rotated.target_id).toBe('join_code')
    expect(rotated.details).toEqual({ rotated: true })
    expect(JSON.stringify(actions)).not.toContain(NEW_CODE)
    expect(JSON.stringify(actions)).not.toContain(MOCK_JOIN_CODE)
    expect(JSON.stringify(actions)).not.toContain('$2')
  })

  it('rejects short codes and non-whitelisted or mistyped config values', async () => {
    await signInAdmin()

    await expect(mockAdmin.rotateJoinCode('short')).rejects.toThrow(/at least 6 characters/)
    await expect(mockAdmin.rotateJoinCode('     ')).rejects.toThrow(/at least 6 characters/)
    // The rejected rotations leave the seeded code working.
    await expect(registerAttempt()).resolves.toMatchObject({ user: { username: 'probe-1' } })

    await expect(mockAdmin.setConfig('join_code_hash', '$2b$10$fakehashvalue')).rejects.toThrow(
      /cannot be changed here/,
    )
    await expect(mockAdmin.setConfig('unknown_key', 'x')).rejects.toThrow(/cannot be changed here/)
    await expect(mockAdmin.setConfig('event_name', '   ')).rejects.toThrow(/event a name/)
    await expect(mockAdmin.setConfig('map_image_url', '')).rejects.toThrow(/map an image URL/)
    await expect(mockAdmin.setConfig('map_width', 0)).rejects.toThrow(/positive whole number/)
    await expect(mockAdmin.setConfig('map_height', 1.5)).rejects.toThrow(/positive whole number/)
    await expect(mockAdmin.setConfig('registration_open', 'false')).rejects.toThrow(/on or off/)

    await expect(mockAdmin.getConfig()).resolves.toMatchObject({
      event_name: 'Hunting the Heavens 2027',
      map_image_url: '/map-placeholder.svg',
      map_width: 1600,
      map_height: 1000,
      registration_open: true,
    })
  })

  it('audits set_config with key names only (plus the registration boolean)', async () => {
    await signInAdmin()
    await mockAdmin.setConfig('event_name', 'Winter Hunt 2027')
    await mockAdmin.setConfig('registration_open', false)
    await mockAdmin.setConfig('map_image_url', '/winter-map.svg')

    const rows = getMockAdminActions().filter((row) => row.action === 'set_config')
    expect(rows).toHaveLength(3)
    const byTarget = new Map(rows.map((row) => [row.target_id, row]))
    expect(byTarget.get('event_name')?.target_type).toBe('game_config')
    expect(byTarget.get('event_name')?.details).toEqual({ key: 'event_name' })
    expect(byTarget.get('map_image_url')?.details).toEqual({ key: 'map_image_url' })
    expect(byTarget.get('registration_open')?.details).toEqual({
      key: 'registration_open',
      value: false,
    })
    const serialized = JSON.stringify(rows)
    expect(serialized).not.toContain('Winter Hunt 2027')
    expect(serialized).not.toContain('/winter-map.svg')
    expect(serialized).not.toContain(MOCK_JOIN_CODE)
  })

  it('restores the seeded code and settings on reset', async () => {
    await signInAdmin()
    await mockAdmin.rotateJoinCode(NEW_CODE)
    await mockAdmin.setConfig('registration_open', false)

    resetMockGame()
    await expect(registerAttempt()).resolves.toMatchObject({ user: { username: 'probe-1' } })
    await expect(mockAdmin.getConfig()).resolves.toMatchObject({
      registration_open: true,
      map_image_url: '/map-placeholder.svg',
    })
  })
})
