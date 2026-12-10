// @vitest-environment happy-dom
// Adversarial (verify/v3): game-config / join-code rotation abuse.
// Subject: mock store (content.js setMockConfigValue/rotateMockJoinCode via
// mockAdmin) + the Supabase adapter's pure validators (supabase.js), which
// must refuse the same things before any RPC.
import { beforeEach, describe, expect, it } from 'vitest'
import {
  MOCK_ADMIN_KEY,
  MOCK_JOIN_CODE,
  getMockAdminActions,
  mockAdmin,
  mockAuth,
  resetMockAdmin,
  resetMockAuth,
  resetMockGame,
} from './api/mock/index.js'
import { normalizeGameConfigRows, validateConfigValue } from './api/supabase.js'

async function admin() {
  await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
}

beforeEach(() => {
  localStorage.clear()
  resetMockAuth()
  resetMockGame()
  resetMockAdmin()
})

describe('v3 hostile config keys: the join-code hash is never writable here', () => {
  it('setConfig refuses join_code_hash in any spelling, audits nothing, changes nothing', async () => {
    await admin()
    for (const key of ['join_code_hash', ' join_code_hash ', 'JOIN_CODE_HASH', 'join_code', 'hash', '']) {
      await expect(mockAdmin.setConfig(key, '$2b$10$fakefakefakefakefakefakefake'), JSON.stringify(key)).rejects.toThrow()
    }
    expect(getMockAdminActions()).toEqual([])
    const config = await mockAdmin.getConfig()
    expect(JSON.stringify(config)).not.toContain('$2')
    expect(JSON.stringify(config)).not.toContain('join_code')
  })

  it('supabase adapter validateConfigValue refuses the same keys', () => {
    for (const key of ['join_code_hash', 'JOIN_CODE_HASH', 'join_code', 'bogus']) {
      expect(() => validateConfigValue(key, 'x'), key).toThrow()
    }
  })

  it('normalizeGameConfigRows strips a join_code_hash row from any read', () => {
    const fromRows = normalizeGameConfigRows([
      { key: 'join_code_hash', value: '$2b$10$supersecrethash' },
      { key: 'event_name', value: 'Winter Hunt' },
      { key: 'registration_open', value: true },
    ])
    expect(Object.keys(fromRows).sort()).toEqual([
      'event_name', 'map_height', 'map_image_url', 'map_width', 'registration_open',
    ])
    expect(JSON.stringify(fromRows)).not.toContain('supersecrethash')
    expect(JSON.stringify(fromRows)).not.toContain('$2b$')

    const fromFlat = normalizeGameConfigRows({ join_code_hash: '$2b$10$flatsecret', event_name: 'Flat Hunt' })
    expect(JSON.stringify(fromFlat)).not.toContain('flatsecret')
    expect(fromFlat.event_name).toBe('Flat Hunt')
  })
})

describe('v3 hostile join-code rotation boundaries (adapter rule: 6-128 trimmed chars)', () => {
  it('5-char and whitespace-only codes are refused and the old code keeps working', async () => {
    await admin()
    await expect(mockAdmin.rotateJoinCode('abcde')).rejects.toThrow(/at least 6 characters/)
    await expect(mockAdmin.rotateJoinCode('      ')).rejects.toThrow(/at least 6 characters/)
    await expect(mockAdmin.rotateJoinCode('\t\n')).rejects.toThrow(/at least 6 characters/)
    await expect(mockAdmin.rotateJoinCode('')).rejects.toThrow(/at least 6 characters/)
    await expect(mockAuth.register({
      joinCode: MOCK_JOIN_CODE, teamName: 'Still Works', username: 'still-works', password: 'password-1',
    })).resolves.toBeTruthy()
  })

  it('exactly 6 trimmed chars works (padding trimmed); 129 chars refused', async () => {
    await admin()
    await expect(mockAdmin.rotateJoinCode('a'.repeat(129))).rejects.toThrow()
    await expect(mockAdmin.rotateJoinCode('  abc123  ')).resolves.toEqual({ ok: true })
    await expect(mockAuth.register({
      joinCode: '  abc123 ', teamName: 'Padded Code', username: 'padded-code', password: 'password-1',
    })).resolves.toBeTruthy()
    await mockAuth.logout()
    await expect(mockAuth.register({
      joinCode: MOCK_JOIN_CODE, teamName: 'Old Code', username: 'old-code', password: 'password-1',
    })).rejects.toThrow()
  })

  it('getConfig after rotation contains neither old nor new code, nor any hash', async () => {
    await admin()
    await mockAdmin.rotateJoinCode('BRANDNEW42')
    const config = await mockAdmin.getConfig()
    const serialized = JSON.stringify(config)
    expect(serialized).not.toContain('BRANDNEW42')
    expect(serialized).not.toContain(MOCK_JOIN_CODE)
    expect(serialized).not.toContain('$2')
    expect(serialized).not.toContain('join_code')
    const actions = JSON.stringify(getMockAdminActions())
    expect(actions).not.toContain('BRANDNEW42')
    expect(actions).not.toContain(MOCK_JOIN_CODE)
  })

  it('rotation/config writes without an admin session are refused', async () => {
    await expect(mockAdmin.rotateJoinCode('SOMECODE1')).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.setConfig('event_name', 'Hijacked')).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.getConfig()).rejects.toThrow(/sign in/i)
  })
})

describe('v3 hostile config value types (mock store + supabase adapter validators)', () => {
  it('boolean true must NOT be accepted as map_width=1 (mock store)', async () => {
    await admin()
    // EXPECTED: type refusal. Fails today: Number(true) === 1 passes the
    // positive-integer check, persisting map_width 1.
    await expect(mockAdmin.setConfig('map_width', true)).rejects.toThrow()
    const config = await mockAdmin.getConfig()
    expect(config.map_width).toBe(1600)
  })

  it('boolean true must NOT be accepted as map_width=1 (supabase adapter validator)', () => {
    expect(() => validateConfigValue('map_width', true)).toThrow()
    expect(() => validateConfigValue('map_height', false)).toThrow()
  })

  it('array values must NOT coerce to numbers (mock store)', async () => {
    await admin()
    await expect(mockAdmin.setConfig('map_width', [1200])).rejects.toThrow()
    expect((await mockAdmin.getConfig()).map_width).toBe(1600)
  })

  it('controls that must keep working: numeric strings, positive integers, boolean toggle', async () => {
    await admin()
    await expect(mockAdmin.setConfig('map_width', '1200')).resolves.toBeTruthy()
    expect((await mockAdmin.getConfig()).map_width).toBe(1200)
    expect(validateConfigValue('map_width', '1200')).toBe(1200)
    expect(validateConfigValue('map_width', 900)).toBe(900)
    await expect(mockAdmin.setConfig('registration_open', 1)).rejects.toThrow()
    await expect(mockAdmin.setConfig('registration_open', 'true')).rejects.toThrow()
    await expect(mockAdmin.setConfig('map_height', 0)).rejects.toThrow()
    await expect(mockAdmin.setConfig('map_height', -5)).rejects.toThrow()
    await expect(mockAdmin.setConfig('map_height', 1.5)).rejects.toThrow()
    await expect(mockAdmin.setConfig('map_height', '100px')).rejects.toThrow()
    await expect(mockAdmin.setConfig('event_name', '   ')).rejects.toThrow()
    await expect(mockAdmin.setConfig('event_name', null)).rejects.toThrow()
    await expect(mockAdmin.setConfig('event_name', undefined)).rejects.toThrow()
  })
})
