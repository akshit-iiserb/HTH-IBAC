// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MOCK_ADMIN_KEY,
  mockAdmin,
  mockAuth,
  resetMockAdmin,
  resetMockAuth,
  resetMockGame,
} from '../lib/api/mock/index.js'
import { MOCK_JOIN_CODE } from '../lib/api/mock/fixtures.js'

const apiMocks = vi.hoisted(() => ({
  admin: {
    getConfig: vi.fn(),
    setConfig: vi.fn(),
    rotateJoinCode: vi.fn(),
    uploadMedia: vi.fn(),
  },
}))

vi.mock('../lib/api/index.js', () => ({
  admin: apiMocks.admin,
  isMockMode: () => true,
}))

import {
  normalizeSettingsConfig,
  renderSettings,
  validateJoinCodeRotation,
  validateSettingsValues,
} from './settings.js'

const cleanups = []

async function flush() {
  for (let i = 0; i < 16; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < 16; i++) await Promise.resolve()
}

async function mountSettings() {
  await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
  const root = document.createElement('div')
  document.body.append(root)
  const cleanup = renderSettings(root)
  cleanups.push(cleanup)
  return { root, cleanup }
}

function q(selector) {
  return document.querySelector(selector)
}

function submitForm(form) {
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
}

function setInput(input, value) {
  input.value = value
  input.dispatchEvent(new window.Event('input', { bubbles: true }))
  input.dispatchEvent(new window.Event('change', { bubbles: true }))
}

beforeEach(() => {
  document.body.innerHTML = ''
  window.localStorage.clear()
  document.documentElement.dataset.theme = 'heavens'
  resetMockAuth()
  resetMockGame()
  resetMockAdmin()
  for (const fn of Object.values(apiMocks.admin)) fn.mockReset()
  apiMocks.admin.getConfig.mockImplementation(() => mockAdmin.getConfig())
  apiMocks.admin.setConfig.mockImplementation((key, value) => mockAdmin.setConfig(key, value))
  apiMocks.admin.rotateJoinCode.mockImplementation((code) => mockAdmin.rotateJoinCode(code))
  apiMocks.admin.uploadMedia.mockImplementation((input) => mockAdmin.uploadMedia(input))
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup() } catch { /* already stopped */ }
  }
  document.body.innerHTML = ''
})

describe('game settings validation helpers (T21)', () => {
  it('flags empty event/map URL and non-positive dimensions', () => {
    expect(
      validateSettingsValues({
        event_name: ' ',
        map_image_url: '',
        map_width: '0',
        map_height: 'ten',
      }),
    ).toEqual({
      event_name: 'Give the event a name.',
      registration_open: '',
      map_image_url: 'Give the map an image URL.',
      map_width: 'Map width must be a positive whole number.',
      map_height: 'Map height must be a positive whole number.',
    })
    expect(
      validateSettingsValues({
        event_name: 'Hunt',
        map_image_url: '/map.svg',
        map_width: '1600',
        map_height: '1000',
      }),
    ).toEqual({
      event_name: '',
      registration_open: '',
      map_image_url: '',
      map_width: '',
      map_height: '',
    })
  })

  it('requires a 6+ character matching rotation pair', () => {
    expect(validateJoinCodeRotation({ newCode: 'short', confirmCode: 'short' }).join_code).toMatch(
      /at least 6/,
    )
    expect(
      validateJoinCodeRotation({ newCode: 'longenough', confirmCode: 'different' }).confirm_join_code,
    ).toMatch(/do not match/)
    expect(validateJoinCodeRotation({ newCode: 'longenough', confirmCode: 'longenough' })).toEqual({
      join_code: '',
      confirm_join_code: '',
    })
  })

  it('normalizes snake_case and camelCase payloads, missing keys to null', () => {
    expect(normalizeSettingsConfig({ eventName: 'Hunt', mapWidth: '800' })).toEqual({
      event_name: 'Hunt',
      registration_open: null,
      map_image_url: null,
      map_width: 800,
      map_height: null,
    })
    expect(normalizeSettingsConfig(null)).toBeNull()
  })
})

describe('game settings screen (T21)', () => {
  it('renders the saved values, map preview and registration state — never the current code', async () => {
    const { root } = await mountSettings()
    await flush()

    expect(q('[data-settings-event-name]')?.value).toBe('Hunting the Heavens 2027')
    expect(q('[data-settings-map-image-url]')?.value).toBe('/map-placeholder.svg')
    expect(q('[data-settings-map-width]')?.value).toBe('1600')
    expect(q('[data-settings-map-height]')?.value).toBe('1000')
    expect(q('[data-settings-registration-open]')?.checked).toBe(true)
    expect(q('[data-settings-registration-hint]')?.textContent).toMatch(/can join/)
    expect(q('[data-settings-map-preview]')?.getAttribute('src')).toBe('/map-placeholder.svg')

    // The seeded join code must not appear anywhere on the screen.
    expect(root.textContent).not.toContain(MOCK_JOIN_CODE)
    expect(root.textContent).not.toContain('join_code_hash')
  })

  it('saves only changed keys through setConfig and announces the save', async () => {
    await mountSettings()
    await flush()

    setInput(q('[data-settings-event-name]'), 'Winter Hunt 2027')
    setInput(q('[data-settings-map-width]'), '2000')
    const registration = q('[data-settings-registration-open]')
    registration.checked = false
    registration.dispatchEvent(new window.Event('change', { bubbles: true }))
    expect(q('[data-settings-registration-hint]')?.textContent).toMatch(/cannot register/)

    submitForm(q('[data-settings-form]'))
    await flush()

    expect(apiMocks.admin.setConfig.mock.calls).toEqual([
      ['event_name', 'Winter Hunt 2027'],
      ['registration_open', false],
      ['map_width', 2000],
    ])
    expect(q('[data-settings-status]')?.textContent).toBe('Game settings saved.')
    await expect(mockAdmin.getConfig()).resolves.toMatchObject({
      event_name: 'Winter Hunt 2027',
      registration_open: false,
      map_width: 2000,
    })
  })

  it('shows inline errors and writes nothing when fields are invalid', async () => {
    await mountSettings()
    await flush()

    setInput(q('[data-settings-event-name]'), '   ')
    setInput(q('[data-settings-map-width]'), '0')
    submitForm(q('[data-settings-form]'))
    await flush()

    expect(apiMocks.admin.setConfig).not.toHaveBeenCalled()
    expect(q('[data-settings-event-name]')?.getAttribute('aria-invalid')).toBe('true')
    expect(q('[data-settings-map-width]')?.getAttribute('aria-invalid')).toBe('true')
    expect(document.body.textContent).toMatch(/Give the event a name/)
    expect(document.body.textContent).toMatch(/Map width must be a positive whole number/)
  })

  it('rotates through the confirmation dialog, clears the fields and never shows the code', async () => {
    await mountSettings()
    await flush()

    setInput(q('[data-settings-new-join-code]'), 'NEWCODE42')
    setInput(q('[data-settings-confirm-join-code]'), 'NEWCODE42')
    submitForm(q('[data-settings-rotate-form]'))
    await flush()

    const confirmDialog = q('[data-settings-rotate-dialog]')
    expect(confirmDialog).not.toBeNull()
    expect(confirmDialog.textContent).toMatch(/old code stops working right away/)
    expect(confirmDialog.textContent).toMatch(/never shown/)
    // The new code itself is never echoed into the dialog copy.
    expect(confirmDialog.textContent).not.toContain('NEWCODE42')

    q('[data-action="confirm-rotate-join-code"]')?.click()
    await flush()

    expect(apiMocks.admin.rotateJoinCode).toHaveBeenCalledWith('NEWCODE42')
    expect(q('[data-settings-new-join-code]')?.value).toBe('')
    expect(q('[data-settings-confirm-join-code]')?.value).toBe('')
    expect(q('[data-settings-status]')?.textContent).toBe(
      'Join code rotated. The old code no longer works.',
    )
    expect(document.body.textContent).not.toContain('NEWCODE42')
    expect(document.body.textContent).not.toContain(MOCK_JOIN_CODE)

    // End to end in the mock store: old code rejected, new code registers.
    await expect(
      mockAuth.register({
        joinCode: MOCK_JOIN_CODE,
        teamName: 'Old Code',
        username: 'old-code-team',
        password: 'password-1',
      }),
    ).rejects.toThrow(/Registration failed/)
    await expect(
      mockAuth.register({
        joinCode: 'NEWCODE42',
        teamName: 'New Code',
        username: 'new-code-team',
        password: 'password-1',
      }),
    ).resolves.toMatchObject({ user: { username: 'new-code-team' } })
  })

  it('blocks rotation inline on a mismatched or short pair without opening the dialog', async () => {
    await mountSettings()
    await flush()

    setInput(q('[data-settings-new-join-code]'), 'short')
    setInput(q('[data-settings-confirm-join-code]'), 'short')
    submitForm(q('[data-settings-rotate-form]'))
    await flush()
    expect(q('[data-settings-rotate-dialog]')).toBeNull()
    expect(apiMocks.admin.rotateJoinCode).not.toHaveBeenCalled()
    expect(document.body.textContent).toMatch(/at least 6 characters/)

    setInput(q('[data-settings-new-join-code]'), 'longenough')
    setInput(q('[data-settings-confirm-join-code]'), 'different1')
    submitForm(q('[data-settings-rotate-form]'))
    await flush()
    expect(q('[data-settings-rotate-dialog]')).toBeNull()
    expect(apiMocks.admin.rotateJoinCode).not.toHaveBeenCalled()
    expect(document.body.textContent).toMatch(/do not match/)

    // Fixing the new join code to match clears the confirm mismatch error immediately.
    setInput(q('[data-settings-new-join-code]'), 'different1')
    expect(q('[data-settings-confirm-join-code]')?.getAttribute('aria-invalid')).toBeNull()

    // Blurring confirm when it differs from new join code flags the mismatch immediately.
    setInput(q('[data-settings-confirm-join-code]'), 'stillwrong')
    q('[data-settings-confirm-join-code]')?.dispatchEvent(new window.Event('blur'))
    expect(q('[data-settings-confirm-join-code]')?.getAttribute('aria-invalid')).toBe('true')
    expect(document.body.textContent).toMatch(/do not match/)
  })

  it('shows an error state with retry when loading fails', async () => {
    apiMocks.admin.getConfig.mockRejectedValueOnce(new Error('boom secret'))
    await mountSettings()
    await flush()

    expect(q('[data-settings-error]')).not.toBeNull()
    expect(document.body.textContent).not.toContain('boom secret')
    q('[data-action="retry-settings"]')?.click()
    await flush()
    expect(q('[data-settings-form]')).not.toBeNull()
    expect(q('[data-settings-event-name]')?.value).toBe('Hunting the Heavens 2027')
  })

  it('shows an empty state when no config comes back', async () => {
    apiMocks.admin.getConfig.mockResolvedValueOnce({})
    await mountSettings()
    await flush()

    expect(q('[data-settings-empty]')).not.toBeNull()
    expect(q('[data-settings-form]')).toBeNull()
  })
})

describe('game settings map upload', () => {
  function selectMapFile(file) {
    const input = q('[data-settings-map-file]')
    Object.defineProperty(input, 'files', { configurable: true, get: () => [file] })
    input.dispatchEvent(new window.Event('change', { bubbles: true }))
    return input
  }

  it('uploading a map file fills the URL field and previews it', async () => {
    await mountSettings()
    await flush()
    const file = new Blob(['map-bytes'], { type: 'image/png' })
    file.name = 'campus-map.png'
    selectMapFile(file)
    q('[data-action="upload-map"]').click()
    await flush()

    expect(apiMocks.admin.uploadMedia).toHaveBeenCalledTimes(1)
    const arg = apiMocks.admin.uploadMedia.mock.calls[0][0]
    expect(arg.ownerKind).toBe('map')
    expect(arg.file).toBe(file)
    const url = q('[data-settings-map-image-url]').value
    expect(url).toMatch(/(^data:image\/png;base64,|\/map\/[0-9a-f-]+\.png$)/)
    // Preview/status land after dimension detection settles (test env Image
    // may only resolve via the 1.5s fallback timer).
    await vi.waitFor(
      () => {
        expect(q('[data-settings-map-preview]')?.getAttribute('src')).toBe(url)
      },
      { timeout: 5000, interval: 50 },
    )
    await flush()
    expect(q('[data-settings-status]')?.textContent).toMatch(/Map uploaded/)
  })

  it('upload with no file chosen shows a field error and uploads nothing', async () => {
    await mountSettings()
    await flush()
    q('[data-action="upload-map"]').click()
    await flush()
    expect(apiMocks.admin.uploadMedia).not.toHaveBeenCalled()
    expect(document.body.textContent).toMatch(/Choose a map image file first/)
  })

  it('a failed upload shows the form error and keeps the current URL', async () => {
    apiMocks.admin.uploadMedia.mockRejectedValueOnce(new Error('storage denied'))
    await mountSettings()
    await flush()
    const before = q('[data-settings-map-image-url]').value
    const file = new Blob(['x'], { type: 'image/png' })
    selectMapFile(file)
    q('[data-action="upload-map"]').click()
    await flush()
    expect(q('[data-settings-form-error]')?.hidden).toBe(false)
    expect(q('[data-settings-form-error]')?.textContent).toMatch(/Could not upload this map image/)
    expect(document.body.textContent).not.toContain('storage denied')
    expect(q('[data-settings-map-image-url]').value).toBe(before)
  })
})
