// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MOCK_ADMIN_KEY,
  mockAdmin,
  resetMockAdmin,
  resetMockAuth,
  resetMockGame,
} from '../lib/api/mock/index.js'

const apiMocks = vi.hoisted(() => {
  const listeners = new Set()
  const admin = {
    login: vi.fn(),
    logout: vi.fn(),
    getSession: vi.fn(),
    getOverview: vi.fn(),
    onChange: vi.fn(),
  }
  return {
    admin,
    listeners,
    mockMode: true,
    emit(session) {
      for (const listener of [...listeners]) listener(session)
    },
  }
})

vi.mock('../lib/api/index.js', () => ({
  admin: apiMocks.admin,
  isMockMode: () => apiMocks.mockMode,
}))

import { renderAdmin } from './index.js'

const cleanups = []

const ADMIN_SESSION = {
  user: {
    id: 'mock-admin',
    username: 'admin',
    displayName: 'Organizer',
    email: 'admin@hth2027.example',
    isAdmin: true,
  },
}

async function flush() {
  for (let i = 0; i < 12; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

function mountAdmin(options = { screen: 'overview' }) {
  const root = document.createElement('div')
  document.body.append(root)
  const cleanup = renderAdmin(root, options)
  cleanups.push(cleanup)
  return { root, cleanup }
}

function submitForm(form) {
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
}

async function seedAdminSession() {
  return mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
}

beforeEach(() => {
  document.body.innerHTML = ''
  window.localStorage.clear()
  document.documentElement.dataset.theme = 'heavens'
  resetMockAuth()
  resetMockGame()
  resetMockAdmin()

  apiMocks.mockMode = true
  apiMocks.listeners.clear()
  apiMocks.admin.login.mockReset()
  apiMocks.admin.logout.mockReset()
  apiMocks.admin.getSession.mockReset()
  apiMocks.admin.getOverview.mockReset()
  apiMocks.admin.onChange.mockReset()
  // Default boundary delegates to the real mock adapter (demo-admin-key,
  // persisted session in localStorage, fixtures counts 2/5/1/1).
  apiMocks.admin.login.mockImplementation((credentials) => mockAdmin.login(credentials))
  apiMocks.admin.logout.mockImplementation(() => mockAdmin.logout())
  apiMocks.admin.getSession.mockImplementation(() => mockAdmin.getSession())
  apiMocks.admin.getOverview.mockImplementation(() => mockAdmin.getOverview())
  apiMocks.admin.onChange.mockImplementation((listener) => {
    apiMocks.listeners.add(listener)
    return () => apiMocks.listeners.delete(listener)
  })
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup() } catch { /* already stopped */ }
  }
  vi.useRealTimers()
  apiMocks.mockMode = true
  apiMocks.listeners.clear()
  window.localStorage.clear()
  resetMockAdmin()
  document.body.innerHTML = ''
})

describe('admin gate (RF14)', () => {
  it('shows a loading skeleton first — no flash of login while resolving', async () => {
    let resolveSession
    apiMocks.admin.getSession.mockImplementation(
      () => new Promise((resolve) => { resolveSession = resolve }),
    )

    mountAdmin()
    expect(document.querySelector('[data-admin-loading]')).not.toBeNull()
    expect(document.querySelector('[data-admin-login-form]')).toBeNull()
    expect(document.querySelector('[data-admin-loading]').textContent).toMatch(/Acquiring signal/)

    resolveSession(null)
    await flush()
    expect(document.querySelector('[data-admin-loading]')).toBeNull()
    expect(document.querySelector('[data-admin-login-form]')).not.toBeNull()
  })

  it('signed out renders the access-key login with a labelled password field', async () => {
    mountAdmin()
    await flush()

    const form = document.querySelector('[data-admin-login-form]')
    expect(form).not.toBeNull()
    const input = form.querySelector('input[name="accessKey"]')
    expect(input).not.toBeNull()
    expect(input.getAttribute('type')).toBe('password')
    expect(input.getAttribute('autocomplete')).toBe('off')
    const label = form.querySelector(`label[for="${input.id}"]`)
    expect(label?.textContent).toBe('Access key')
    expect(document.querySelector('[data-admin-overview]')).toBeNull()
    expect(document.querySelector('.admin-shell')).toBeNull()
  })

  it('shows the demo key hint only in mock mode', async () => {
    mountAdmin()
    await flush()
    expect(document.querySelector('[data-admin-mock-hint]')?.textContent).toContain(MOCK_ADMIN_KEY)
  })

  it('hides the mock hint when not in mock mode', async () => {
    apiMocks.mockMode = false
    mountAdmin()
    await flush()
    expect(document.querySelector('[data-admin-mock-hint]')).toBeNull()
    expect(document.querySelector('[data-admin-login-form]')).not.toBeNull()
  })

  it('persisted session restore: a stored admin session goes straight to the shell', async () => {
    await seedAdminSession()

    mountAdmin()
    await flush()

    expect(document.querySelector('[data-admin-login-form]')).toBeNull()
    expect(document.querySelector('.admin-shell')).not.toBeNull()
    expect(document.querySelector('[data-admin-overview]')).not.toBeNull()
    expect(document.querySelector('[data-overview-grid]')).not.toBeNull()
  })

  it('a non-admin (team) session is treated as signed out', async () => {
    apiMocks.admin.getSession.mockResolvedValue({
      user: {
        id: 'demo-team-andromeda',
        username: 'demo-andromeda',
        displayName: 'Team Andromeda',
        email: 'demo-andromeda@hth2027.example',
      },
    })

    mountAdmin()
    await flush()

    expect(document.querySelector('.admin-shell')).toBeNull()
    expect(document.querySelector('[data-admin-login-form]')).not.toBeNull()
  })

  it('admin.onChange drives transitions and cleanup unsubscribes', async () => {
    mountAdmin()
    await flush()
    expect(document.querySelector('[data-admin-login-form]')).not.toBeNull()
    expect(apiMocks.listeners.size).toBe(1)

    apiMocks.emit(ADMIN_SESSION)
    await flush()
    expect(document.querySelector('.admin-shell')).not.toBeNull()
    expect(document.querySelector('[data-admin-overview]')).not.toBeNull()

    apiMocks.emit(null)
    await flush()
    expect(document.querySelector('.admin-shell')).toBeNull()
    expect(document.querySelector('[data-admin-login-form]')).not.toBeNull()

    const cleanup = cleanups[cleanups.length - 1]
    cleanup()
    expect(apiMocks.listeners.size).toBe(0)
    expect(() => cleanup()).not.toThrow()
  })
})

describe('admin login (RF14)', () => {
  it('login success clears the key, persists only the session and reaches the overview', async () => {
    mountAdmin()
    await flush()

    const form = document.querySelector('[data-admin-login-form]')
    const input = form.querySelector('input[name="accessKey"]')
    input.value = MOCK_ADMIN_KEY
    submitForm(form)
    await flush()

    expect(apiMocks.admin.login).toHaveBeenCalledWith({ accessKey: MOCK_ADMIN_KEY })
    // Cleared from the (now unmounted) input and never written to storage.
    expect(input.value).toBe('')
    expect(JSON.stringify(window.localStorage)).not.toContain(MOCK_ADMIN_KEY)
    expect(document.body.textContent).not.toContain(MOCK_ADMIN_KEY)
    expect(document.querySelector('[data-admin-login-form]')).toBeNull()
    expect(document.querySelector('[data-admin-overview]')).not.toBeNull()
    expect(document.querySelector('[data-stat="team_count"]')?.textContent).toBe('2')
  })

  it('wrong key shows the generic error in the aria-live region and stays signed out', async () => {
    mountAdmin()
    await flush()

    const form = document.querySelector('[data-admin-login-form]')
    form.querySelector('input[name="accessKey"]').value = 'not-the-key'
    submitForm(form)
    await flush()

    const status = document.querySelector('[data-admin-login-status]')
    expect(status.textContent).toBe(
      'Admin sign-in failed. Check your access key and try again.',
    )
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(document.querySelector('[data-admin-login-form]')).not.toBeNull()
    expect(document.querySelector('.admin-shell')).toBeNull()
    expect(form.getAttribute('aria-busy')).toBe('false')
    expect(form.querySelector('button[type="submit"]').disabled).toBe(false)
  })

  it('busy state disables the form and blocks a second submit while signing in', async () => {
    let resolveLogin
    apiMocks.admin.login.mockImplementation(
      () => new Promise((resolve) => { resolveLogin = resolve }),
    )
    mountAdmin()
    await flush()

    const form = document.querySelector('[data-admin-login-form]')
    const input = form.querySelector('input[name="accessKey"]')
    const submit = form.querySelector('button[type="submit"]')
    input.value = MOCK_ADMIN_KEY
    submitForm(form)

    expect(form.getAttribute('aria-busy')).toBe('true')
    expect(input.disabled).toBe(true)
    expect(submit.disabled).toBe(true)
    expect(submit.textContent).toContain('Signing in')

    submitForm(form)
    expect(apiMocks.admin.login).toHaveBeenCalledTimes(1)

    resolveLogin(ADMIN_SESSION)
    await flush()
    expect(input.value).toBe('')
    expect(document.querySelector('[data-admin-overview]')).not.toBeNull()
  })

  it('logout signs out via the adapter and returns to a fresh login', async () => {
    await seedAdminSession()
    mountAdmin()
    await flush()
    expect(document.querySelector('.admin-shell')).not.toBeNull()

    document.querySelector('.admin-logout').click()
    await flush()

    expect(apiMocks.admin.logout).toHaveBeenCalledTimes(1)
    expect(document.querySelector('.admin-shell')).toBeNull()
    const form = document.querySelector('[data-admin-login-form]')
    expect(form).not.toBeNull()
    expect(form.querySelector('input[name="accessKey"]').value).toBe('')
    await expect(mockAdmin.getSession()).resolves.toBeNull()
  })
})

describe('admin overview (RF14)', () => {
  it('renders the four live counts from the mock adapter with feed attention', async () => {
    await seedAdminSession()
    mountAdmin()
    await flush()

    const value = (key) => document.querySelector(`[data-stat="${key}"]`)?.textContent
    expect(value('team_count')).toBe('2')
    expect(value('total_solves')).toBe('5')
    expect(value('pending_count')).toBe('1')
    expect(value('active_teams')).toBe('1')

    const overview = document.querySelector('[data-admin-overview]')
    expect(overview.textContent).toContain('Registered teams')
    expect(overview.textContent).toContain('Total solves')
    expect(overview.textContent).toContain('Pending verifications')
    expect(overview.textContent).toContain('Active teams')

    const pendingCard = document.querySelector('[data-pending-card]')
    expect(pendingCard.classList.contains('admin-stat-card--attention')).toBe(true)
    const feedLink = pendingCard.querySelector('[data-action="open-feed"]')
    expect(feedLink?.getAttribute('href')).toBe('/admin/feed')
    expect(feedLink?.textContent).toContain('Open feed')
  })

  it('loading skeleton ("Acquiring signal") shows while the first read is pending', async () => {
    await seedAdminSession()
    apiMocks.admin.getOverview.mockImplementation(() => new Promise(() => {}))

    mountAdmin()
    // Let the gate resolve its session; the overview read then stays
    // pending, so its skeleton must be what is on screen.
    await flush()
    expect(document.querySelector('[data-overview-loading]')).not.toBeNull()
    expect(document.querySelector('[data-overview-loading]').textContent).toMatch(/Acquiring signal/)
    expect(document.querySelector('[data-overview-grid]')).toBeNull()
  })

  it('error state offers a retry that recovers', async () => {
    await seedAdminSession()
    let calls = 0
    apiMocks.admin.getOverview.mockImplementation(async () => {
      calls += 1
      if (calls === 1) throw new Error('Could not load the overview.')
      return { team_count: 4, total_solves: 9, pending_count: 0, active_teams: 3 }
    })

    mountAdmin()
    await flush()

    expect(document.querySelector('[data-overview-error]')).not.toBeNull()
    expect(document.querySelector('[data-overview-error]').textContent).toMatch(/Signal lost/)
    expect(document.querySelector('[data-overview-grid]')).toBeNull()
    // No pending work, so no feed attention link in the error state either.
    expect(document.querySelector('[data-action="open-feed"]')).toBeNull()

    document.querySelector('[data-action="retry-overview"]').click()
    await flush()

    expect(document.querySelector('[data-overview-error]')).toBeNull()
    expect(document.querySelector('[data-stat="team_count"]')?.textContent).toBe('4')
    expect(document.querySelector('[data-stat="pending_count"]')?.textContent).toBe('0')
    expect(document.querySelector('[data-action="open-feed"]')).toBeNull()
  })

  it('shows the empty hint when there are no teams, beside the zeroed cards', async () => {
    await seedAdminSession()
    apiMocks.admin.getOverview.mockResolvedValue({
      team_count: 0,
      total_solves: 0,
      pending_count: 0,
      active_teams: 0,
    })

    mountAdmin()
    await flush()

    expect(document.querySelector('[data-overview-empty]')?.textContent).toMatch(/No teams yet/)
    expect(document.querySelector('[data-stat="team_count"]')?.textContent).toBe('0')
    expect(document.querySelector('[data-action="open-feed"]')).toBeNull()
  })

  it('manual Refresh refetches; a failed refresh keeps the last reading', async () => {
    await seedAdminSession()
    mountAdmin()
    await flush()
    expect(document.querySelector('[data-stat="team_count"]')?.textContent).toBe('2')

    apiMocks.admin.getOverview.mockRejectedValueOnce(new Error('down'))
    document.querySelector('[data-action="refresh-overview"]').click()
    await flush()

    expect(document.querySelector('[data-stat="team_count"]')?.textContent).toBe('2')
    const status = document.querySelector('[data-overview-status]')
    expect(status.textContent).toMatch(/Showing the last reading/)
    expect(status.getAttribute('aria-live')).toBe('polite')

    apiMocks.admin.getOverview.mockResolvedValue({
      team_count: 7,
      total_solves: 11,
      pending_count: 2,
      active_teams: 4,
    })
    document.querySelector('[data-action="refresh-overview"]').click()
    await flush()
    expect(document.querySelector('[data-stat="team_count"]')?.textContent).toBe('7')
    expect(document.querySelector('[data-overview-status]').textContent).toMatch(/Overview updated/)
  })

  it('refetches on window focus', async () => {
    await seedAdminSession()
    mountAdmin()
    await flush()
    expect(document.querySelector('[data-stat="team_count"]')?.textContent).toBe('2')

    apiMocks.admin.getOverview.mockResolvedValue({
      team_count: 6,
      total_solves: 5,
      pending_count: 1,
      active_teams: 2,
    })
    window.dispatchEvent(new window.Event('focus'))
    await flush()

    expect(document.querySelector('[data-stat="team_count"]')?.textContent).toBe('6')
  })

  it('auto-refreshes every 30s and stops interval + focus listeners on unmount', async () => {
    await seedAdminSession()
    vi.useFakeTimers()

    const { cleanup } = mountAdmin()
    await vi.advanceTimersByTimeAsync(0)
    expect(document.querySelector('[data-stat="team_count"]')?.textContent).toBe('2')
    const callsAfterLoad = apiMocks.admin.getOverview.mock.calls.length
    expect(callsAfterLoad).toBeGreaterThanOrEqual(1)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(apiMocks.admin.getOverview.mock.calls.length).toBeGreaterThan(callsAfterLoad)

    const callsBeforeUnmount = apiMocks.admin.getOverview.mock.calls.length
    cleanup()
    await vi.advanceTimersByTimeAsync(60_000)
    window.dispatchEvent(new window.Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(apiMocks.admin.getOverview.mock.calls.length).toBe(callsBeforeUnmount)
  })
})

describe('admin placeholder screens (RF14)', () => {
  const cases = [
    { screen: 'teams', label: 'Teams', active: 'Teams' },
    { screen: 'content', label: 'Content', active: 'Content' },
    { screen: 'feed', label: 'Feed', active: 'Feed' },
    { screen: 'history', label: 'History', active: 'History' },
    { screen: 'team-detail', label: 'Team progress', active: 'Teams', context: { id: 'team-42' } },
  ]

  for (const { screen, label, active, context } of cases) {
    it(`/${screen} renders the shell with an "arrives next" placeholder`, async () => {
      await seedAdminSession()
      mountAdmin({ screen, context })
      await flush()

      const panel = document.querySelector(`[data-admin-placeholder="${screen}"]`)
      expect(panel).not.toBeNull()
      expect(panel.textContent).toContain(label)
      expect(panel.textContent).toContain('arrives next')
      if (context?.id) expect(panel.textContent).toContain('team-42')
      expect(document.querySelector('.admin-shell')).not.toBeNull()
      expect(document.querySelector('.admin-nav__link.is-active')?.textContent).toBe(active)
      expect(apiMocks.admin.getOverview).not.toHaveBeenCalled()
    })
  }
})
