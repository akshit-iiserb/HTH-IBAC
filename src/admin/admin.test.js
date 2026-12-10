// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const adminMock = vi.hoisted(() => ({
  login: vi.fn(),
  logout: vi.fn(),
  getSession: vi.fn(),
  getOverview: vi.fn(),
  listPendingSubmissions: vi.fn(),
  reviewSubmission: vi.fn(),
}))

vi.mock('../lib/api/index.js', () => ({
  admin: adminMock,
  isMockMode: () => true,
}))

import { renderAdmin } from './index.js'
import { renderAdminLogin } from './login.js'
import { renderAdminOverview } from './overview.js'

const COUNTS = {
  team_count: 2,
  total_solves: 5,
  pending_count: 1,
  active_teams: 1,
}

const ADMIN_SESSION = {
  user: { id: 'mock-admin', displayName: 'Organizer', isAdmin: true },
}

function submitAccessKey(root, value) {
  const input = root.querySelector('#admin-access-key')
  input.value = value
  root
    .querySelector('form')
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  return input
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('admin access-key login', () => {
  it('signs in, clears the key and hands off', async () => {
    adminMock.login.mockResolvedValue(ADMIN_SESSION)
    const root = document.createElement('div')
    const onAuthenticated = vi.fn()

    renderAdminLogin(root, { onAuthenticated })
    const input = submitAccessKey(root, 'demo-admin-key')

    await vi.waitFor(() => expect(onAuthenticated).toHaveBeenCalledOnce())
    expect(adminMock.login).toHaveBeenCalledWith({ accessKey: 'demo-admin-key' })
    // The key is dropped as soon as the session exists.
    expect(input.value).toBe('')
  })

  it('shows the generic error and stays on the form when the key is wrong', async () => {
    adminMock.login.mockRejectedValue(new Error('server says no'))
    const root = document.createElement('div')
    const onAuthenticated = vi.fn()
    renderAdminLogin(root, { onAuthenticated })

    submitAccessKey(root, 'wrong-key')

    await vi.waitFor(() =>
      expect(root.querySelector('.admin-access__status').textContent).toMatch(
        /sign-in failed/i,
      ),
    )
    expect(onAuthenticated).not.toHaveBeenCalled()
    expect(root.querySelector('.admin-access__status').getAttribute('aria-live')).toBe(
      'polite',
    )
  })

  it('validates an empty key without calling the adapter', () => {
    const root = document.createElement('div')
    renderAdminLogin(root)
    submitAccessKey(root, '')
    expect(adminMock.login).not.toHaveBeenCalled()
    expect(root.querySelector('.field__error').textContent).toMatch(/access key/i)
  })
})

describe('admin overview', () => {
  it('renders the counts from the adapter', async () => {
    adminMock.getOverview.mockResolvedValue(COUNTS)
    const region = document.createElement('div')

    const dispose = renderAdminOverview(region)

    await vi.waitFor(() =>
      expect(region.querySelector('[data-stat="team_count"] [data-value]')).not.toBeNull(),
    )
    expect(region.querySelector('[data-stat="team_count"] [data-value]').textContent).toBe('02')
    expect(region.querySelector('[data-stat="total_solves"] [data-value]').textContent).toBe('05')
    expect(region.querySelector('[data-stat="pending_count"] [data-value]').textContent).toBe('01')
    expect(region.querySelector('[data-stat="active_teams"] [data-value]').textContent).toBe('01')
    expect(region.querySelector('.overview-toolbar__meta').textContent).toMatch(/updated/i)
    dispose()
  })

  it('shows a loading state before the first reading', () => {
    adminMock.getOverview.mockReturnValue(new Promise(() => {}))
    const region = document.createElement('div')

    const dispose = renderAdminOverview(region)

    expect(region.querySelector('.skeleton')).not.toBeNull()
    expect(region.querySelector('.overview-toolbar__meta').textContent).toMatch(
      /acquiring signal/i,
    )
    dispose()
  })

  it('shows an error state and retries', async () => {
    adminMock.getOverview.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(COUNTS)
    const region = document.createElement('div')

    const dispose = renderAdminOverview(region)

    await vi.waitFor(() =>
      expect(region.querySelector('.panel--error')).not.toBeNull(),
    )
    const retry = [...region.querySelectorAll('button')].find(
      (button) => button.textContent === 'Retry',
    )
    retry.click()

    await vi.waitFor(() =>
      expect(region.querySelector('[data-stat="team_count"] [data-value]')).not.toBeNull(),
    )
    expect(region.querySelector('.panel--error')).toBeNull()
    dispose()
  })

  it('keeps the last reading when a refresh fails', async () => {
    adminMock.getOverview.mockResolvedValueOnce(COUNTS).mockRejectedValueOnce(new Error('offline'))
    const region = document.createElement('div')

    const dispose = renderAdminOverview(region)
    await vi.waitFor(() =>
      expect(region.querySelector('[data-stat="team_count"] [data-value]')).not.toBeNull(),
    )

    region.querySelector('.overview-toolbar__refresh').click()

    await vi.waitFor(() =>
      expect(region.querySelector('.overview-toolbar__meta').textContent).toMatch(
        /refresh failed/i,
      ),
    )
    expect(region.querySelector('[data-stat="team_count"] [data-value]').textContent).toBe('02')
    dispose()
  })

  it('cleans up its refresh timer on navigation', () => {
    adminMock.getOverview.mockResolvedValue(COUNTS)
    const region = document.createElement('div')
    const clearInterval = vi.spyOn(window, 'clearInterval')

    const dispose = renderAdminOverview(region)
    dispose()

    expect(clearInterval).toHaveBeenCalled()
    clearInterval.mockRestore()
  })
})

describe('admin route gate', () => {
  it('shows the login when there is no session', async () => {
    adminMock.getSession.mockResolvedValue(null)
    const root = document.createElement('div')

    const dispose = renderAdmin(root)

    await vi.waitFor(() => expect(root.querySelector('.admin-access')).not.toBeNull())
    expect(root.querySelector('.admin-shell')).toBeNull()
    dispose()
  })

  it('mounts the shell with the overview and signs out', async () => {
    adminMock.getSession.mockResolvedValue(ADMIN_SESSION)
    adminMock.getOverview.mockResolvedValue(COUNTS)
    adminMock.logout.mockResolvedValue()
    const root = document.createElement('div')

    const dispose = renderAdmin(root)

    await vi.waitFor(() => expect(root.querySelector('.admin-shell')).not.toBeNull())
    expect(root.querySelector('.admin-nav__item[aria-current="page"]').dataset.nav).toBe(
      'overview',
    )
    await vi.waitFor(() =>
      expect(root.querySelector('[data-stat="team_count"] [data-value]')).not.toBeNull(),
    )

    root.querySelector('.admin-sidebar__logout').click()

    await vi.waitFor(() => expect(root.querySelector('.admin-access')).not.toBeNull())
    expect(adminMock.logout).toHaveBeenCalledOnce()
    dispose()
  })

  it('mounts the feed screen for /admin/feed', async () => {
    adminMock.getSession.mockResolvedValue(ADMIN_SESSION)
    adminMock.listPendingSubmissions.mockResolvedValue([])
    const root = document.createElement('div')

    const dispose = renderAdmin(root, { screen: 'feed' })

    await vi.waitFor(() => expect(root.querySelector('.admin-shell')).not.toBeNull())
    expect(root.querySelector('.admin-nav__item[aria-current="page"]').dataset.nav).toBe('feed')
    expect(root.querySelector('.admin-main h1').textContent).toBe('Feed')
    await vi.waitFor(() => expect(root.querySelector('[data-state="empty"]')).not.toBeNull())
    expect(adminMock.getOverview).not.toHaveBeenCalled()
    dispose()
  })
})
