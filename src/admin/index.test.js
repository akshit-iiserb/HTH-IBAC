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
    listPendingSubmissions: vi.fn(),
    reviewSubmission: vi.fn(),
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

import { FEED_REFRESH_MS, renderAdmin } from './index.js'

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
  apiMocks.admin.listPendingSubmissions.mockReset()
  apiMocks.admin.reviewSubmission.mockReset()
  apiMocks.admin.onChange.mockReset()
  // Default boundary delegates to the real mock adapter (demo-admin-key,
  // persisted session in localStorage, fixtures counts 2/5/1/1).
  apiMocks.admin.login.mockImplementation((credentials) => mockAdmin.login(credentials))
  apiMocks.admin.logout.mockImplementation(() => mockAdmin.logout())
  apiMocks.admin.getSession.mockImplementation(() => mockAdmin.getSession())
  apiMocks.admin.getOverview.mockImplementation(() => mockAdmin.getOverview())
  apiMocks.admin.listPendingSubmissions.mockImplementation(
    () => mockAdmin.listPendingSubmissions(),
  )
  apiMocks.admin.reviewSubmission.mockImplementation(
    (id, options) => mockAdmin.reviewSubmission(id, options),
  )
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

describe('admin verification feed (RF15)', () => {
  const answerRow = {
    submission_id: 'sub-1',
    team_id: 'demo-team-cassiopeia',
    display_name: 'Team Cassiopeia',
    question_id: 'q-quiet-room',
    question_title: 'The Quiet Room',
    kind: 'answer',
    answer_text: 'the observatory',
    check_source: 'admin',
    created_at: '2026-12-09T19:00:00.000Z',
    attempts_used: 1,
    max_attempts: 2,
  }
  const pointingRow = {
    submission_id: 'sub-2',
    team_id: 'demo-team-andromeda',
    display_name: 'Team Andromeda',
    question_id: 'q-the-dome',
    question_title: 'The Dome',
    kind: 'pointing',
    answer_text: null,
    check_source: 'admin',
    created_at: '2026-12-09T19:05:00.000Z',
  }

  let pendingRows = []

  function usePending(initial) {
    pendingRows = initial.map((row) => ({ ...row }))
    apiMocks.admin.listPendingSubmissions.mockImplementation(async () =>
      pendingRows.map((row) => ({ ...row })))
    apiMocks.admin.reviewSubmission.mockImplementation(async (id, options) => {
      pendingRows = pendingRows.filter((row) => row.submission_id !== id)
      return {
        result: options.decision === 'approve' ? 'approved' : 'rejected',
        message: options.decision === 'approve' ? 'Answer approved.' : 'Answer rejected.',
      }
    })
  }

  async function mountFeed() {
    await seedAdminSession()
    const mounted = mountAdmin({ screen: 'feed' })
    await flush()
    return mounted
  }

  const approveBtn = (id) =>
    document.querySelector(`[data-action="approve-submission"][data-submission-id="${id}"]`)
  const rejectBtn = (id) =>
    document.querySelector(`[data-action="reject-submission"][data-submission-id="${id}"]`)

  function setKindFilter(value) {
    const select = document.querySelector('[data-feed-kind-filter]')
    select.value = value
    select.dispatchEvent(new window.Event('change', { bubbles: true }))
  }

  function setSearch(value) {
    const input = document.querySelector('[data-feed-search]')
    input.value = value
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  }

  beforeEach(() => {
    pendingRows = []
  })

  it('lists pending answers and pointing checks, badged, oldest first as returned', async () => {
    usePending([answerRow, pointingRow])
    await mountFeed()

    expect(document.querySelector('[data-admin-feed]')).not.toBeNull()
    expect(document.querySelector('[data-admin-placeholder="feed"]')).toBeNull()
    expect(document.querySelector('.admin-nav__link.is-active')?.textContent).toBe('Feed')

    const feed = document.querySelector('[data-admin-feed]')
    expect(feed.textContent).toContain('Team Cassiopeia')
    expect(feed.textContent).toContain('The Quiet Room')
    expect(feed.textContent).toContain('"the observatory"')
    expect(feed.textContent).toContain('Team Andromeda')
    expect(feed.textContent).toContain('The Dome')
    expect(feed.textContent).toContain('Pointing check requested')

    const answerBadge = document.querySelector('[data-feed-kind="answer"] .hth-badge')
    const pointingBadge = document.querySelector('[data-feed-kind="pointing"] .hth-badge')
    expect(answerBadge?.textContent).toContain('Answer')
    expect(pointingBadge?.textContent).toContain('Pointing')

    // Order is the adapter's order (oldest first), not re-sorted locally.
    const order = [...document.querySelectorAll('[data-action="approve-submission"]')]
      .map((button) => button.getAttribute('data-submission-id'))
    expect(order).toEqual(['sub-1', 'sub-2'])

    // Submitted time and attempts render when the payload provides them.
    const time = document.querySelector('time[datetime="2026-12-09T19:00:00.000Z"]')
    expect(time?.textContent).toContain('2026')
    expect(feed.textContent).toContain('Attempts')
    expect(feed.textContent).toContain('1 of 2')

    expect(apiMocks.admin.listPendingSubmissions).toHaveBeenCalled()
  })

  it('filters by kind and by team/question search, client-side over the loaded list', async () => {
    usePending([answerRow, pointingRow])
    await mountFeed()
    const callsAfterLoad = apiMocks.admin.listPendingSubmissions.mock.calls.length

    setKindFilter('pointing')
    expect(approveBtn('sub-1')).toBeNull()
    expect(approveBtn('sub-2')).not.toBeNull()

    setKindFilter('answer')
    expect(approveBtn('sub-1')).not.toBeNull()
    expect(approveBtn('sub-2')).toBeNull()

    setKindFilter('all')
    setSearch('cassiopeia')
    expect(approveBtn('sub-1')).not.toBeNull()
    expect(approveBtn('sub-2')).toBeNull()

    setSearch('dome')
    expect(approveBtn('sub-1')).toBeNull()
    expect(approveBtn('sub-2')).not.toBeNull()

    setSearch('')
    expect(approveBtn('sub-1')).not.toBeNull()
    expect(approveBtn('sub-2')).not.toBeNull()

    // Filtering never went back to the adapter.
    expect(apiMocks.admin.listPendingSubmissions.mock.calls.length).toBe(callsAfterLoad)
  })

  it('approve flow: dialog states the consequence, adapter is called, refetch clears the row', async () => {
    usePending([answerRow, pointingRow])
    await mountFeed()
    const callsAfterLoad = apiMocks.admin.listPendingSubmissions.mock.calls.length

    approveBtn('sub-1').click()
    await flush()

    const dialog = document.querySelector('[data-feed-approve-dialog]')
    expect(dialog).not.toBeNull()
    expect(dialog.hidden).toBe(false)
    expect(dialog.querySelector('[role="dialog"]')).not.toBeNull()
    expect(dialog.textContent).toMatch(/solves .The Quiet Room. for Team Cassiopeia and awards its points once/)
    expect(dialog.textContent).toContain('"the observatory"')

    dialog.querySelector('[data-action="confirm-approve"]').click()
    await flush()

    expect(apiMocks.admin.reviewSubmission).toHaveBeenCalledWith('sub-1', { decision: 'approve' })
    expect(apiMocks.admin.listPendingSubmissions.mock.calls.length).toBeGreaterThan(callsAfterLoad)
    expect(approveBtn('sub-1')).toBeNull()
    expect(approveBtn('sub-2')).not.toBeNull()
    expect(document.querySelector('[data-feed-status]')?.textContent).toMatch(/Answer approved/)
  })

  it('pointing approve dialog states the bonus consequence; cancel closes without reviewing', async () => {
    usePending([pointingRow])
    await mountFeed()

    approveBtn('sub-2').click()
    await flush()
    const dialog = document.querySelector('[data-feed-approve-dialog]')
    expect(dialog.textContent).toMatch(/pointing bonus to Team Andromeda once/)

    dialog.querySelector('[data-action="cancel-review"]').click()
    await flush()
    expect(apiMocks.admin.reviewSubmission).not.toHaveBeenCalled()
    expect(dialog.hidden).toBe(true)
    expect(approveBtn('sub-2')).not.toBeNull()
  })

  it('Escape closes the review dialog without calling the adapter', async () => {
    usePending([answerRow])
    await mountFeed()

    approveBtn('sub-1').click()
    await flush()
    const dialog = document.querySelector('[data-feed-approve-dialog]')
    expect(dialog.hidden).toBe(false)

    document.dispatchEvent(new window.KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    }))
    await flush()
    expect(dialog.hidden).toBe(true)
    expect(apiMocks.admin.reviewSubmission).not.toHaveBeenCalled()
  })

  it('reject requires a note: empty and whitespace are blocked inline, then a noted reject succeeds', async () => {
    usePending([answerRow])
    await mountFeed()

    rejectBtn('sub-1').click()
    await flush()
    const dialog = document.querySelector('[data-feed-reject-dialog]')
    expect(dialog).not.toBeNull()
    expect(dialog.hidden).toBe(false)
    expect(dialog.textContent).toMatch(/attempt is already consumed/)
    expect(dialog.querySelector('[data-action="confirm-reject"]')?.classList.contains('btn-destructive')).toBe(true)

    const note = dialog.querySelector('[data-feed-reject-note]')
    const confirm = dialog.querySelector('[data-action="confirm-reject"]')

    confirm.click()
    await flush()
    expect(apiMocks.admin.reviewSubmission).not.toHaveBeenCalled()
    expect(dialog.hidden).toBe(false)
    expect(note.getAttribute('aria-invalid')).toBe('true')
    expect(dialog.querySelector('.hth-field__error')?.textContent).toMatch(/Add a note for the team/)
    expect(document.activeElement).toBe(note)

    note.value = '   '
    note.dispatchEvent(new window.Event('input', { bubbles: true }))
    confirm.click()
    await flush()
    expect(apiMocks.admin.reviewSubmission).not.toHaveBeenCalled()
    expect(note.getAttribute('aria-invalid')).toBe('true')

    note.value = 'That is the dome, not the observatory.'
    note.dispatchEvent(new window.Event('input', { bubbles: true }))
    expect(note.hasAttribute('aria-invalid')).toBe(false)

    confirm.click()
    await flush()
    expect(apiMocks.admin.reviewSubmission).toHaveBeenCalledWith('sub-1', {
      decision: 'reject',
      note: 'That is the dome, not the observatory.',
    })
    expect(dialog.hidden).toBe(true)
    expect(approveBtn('sub-1')).toBeNull()
    expect(document.querySelector('[data-feed-empty]')?.textContent)
      .toContain('All clear. No submissions waiting.')
  })

  it('double-action guard: a second confirm while a review is in flight never re-calls the adapter', async () => {
    usePending([answerRow, pointingRow])
    let resolveReview
    apiMocks.admin.reviewSubmission.mockImplementation(
      (id) => new Promise((resolve) => {
        resolveReview = () => {
          pendingRows = pendingRows.filter((row) => row.submission_id !== id)
          resolve({ result: 'approved', message: 'Answer approved.' })
        }
      }),
    )
    await mountFeed()

    approveBtn('sub-1').click()
    await flush()
    const dialog = document.querySelector('[data-feed-approve-dialog]')
    const confirm = dialog.querySelector('[data-action="confirm-approve"]')
    const cancel = dialog.querySelector('[data-action="cancel-review"]')

    confirm.click()
    expect(apiMocks.admin.reviewSubmission).toHaveBeenCalledTimes(1)
    expect(confirm.disabled).toBe(true)
    expect(cancel.disabled).toBe(true)
    expect(dialog.querySelector('[role="dialog"]')?.getAttribute('aria-busy')).toBe('true')

    confirm.click()
    cancel.click()
    document.dispatchEvent(new window.KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    }))
    expect(apiMocks.admin.reviewSubmission).toHaveBeenCalledTimes(1)
    expect(dialog.hidden).toBe(false)

    resolveReview()
    await flush()
    expect(apiMocks.admin.reviewSubmission).toHaveBeenCalledTimes(1)
    expect(approveBtn('sub-1')).toBeNull()
    expect(approveBtn('sub-2')).not.toBeNull()
  })

  it('empty state says all clear when nothing is waiting', async () => {
    usePending([])
    await mountFeed()

    const empty = document.querySelector('[data-feed-empty]')
    expect(empty?.textContent).toContain('All clear. No submissions waiting.')
    expect(document.querySelector('[data-feed-filtered-empty]')).toBeNull()
    expect(document.querySelector('[data-feed-status]')?.textContent).toMatch(/All clear/)
    expect(document.querySelector('.hth-table')).toBeNull()
  })

  it('filtered-empty state is distinct from all-clear and clears back to the list', async () => {
    usePending([answerRow])
    await mountFeed()

    setKindFilter('pointing')
    const filteredEmpty = document.querySelector('[data-feed-filtered-empty]')
    expect(filteredEmpty?.textContent).toMatch(/No submissions match these filters/)
    expect(document.querySelector('[data-feed-empty]')).toBeNull()
    expect(approveBtn('sub-1')).toBeNull()

    document.querySelector('[data-action="clear-feed-filters"]').click()
    await flush()
    expect(document.querySelector('[data-feed-filtered-empty]')).toBeNull()
    expect(approveBtn('sub-1')).not.toBeNull()
  })

  it('loading skeleton shows while the first read is pending', async () => {
    await seedAdminSession()
    apiMocks.admin.listPendingSubmissions.mockImplementation(() => new Promise(() => {}))

    mountAdmin({ screen: 'feed' })
    await flush()

    const loading = document.querySelector('[data-feed-loading]')
    expect(loading).not.toBeNull()
    expect(loading.textContent).toMatch(/Acquiring signal/)
    expect(loading.querySelectorAll('.hth-skeleton').length).toBeGreaterThan(0)
    expect(document.querySelector('.hth-table')).toBeNull()
  })

  it('error state offers a retry that recovers', async () => {
    await seedAdminSession()
    let calls = 0
    apiMocks.admin.listPendingSubmissions.mockImplementation(async () => {
      calls += 1
      if (calls === 1) throw new Error('Could not load the verification feed.')
      return [{ ...answerRow }]
    })

    mountAdmin({ screen: 'feed' })
    await flush()

    expect(document.querySelector('[data-feed-error]')?.textContent).toMatch(/Signal lost/)
    expect(document.querySelector('.hth-table')).toBeNull()

    document.querySelector('[data-action="retry-feed"]').click()
    await flush()

    expect(document.querySelector('[data-feed-error]')).toBeNull()
    expect(approveBtn('sub-1')).not.toBeNull()
  })

  it('lists and approves the real mock pending answer end to end', async () => {
    await mountFeed()

    const seededId = 'e2000000-0000-4000-8000-000000000001'
    expect(approveBtn(seededId)).not.toBeNull()
    const feed = document.querySelector('[data-admin-feed]')
    expect(feed.textContent).toContain('Team Cassiopeia')
    expect(feed.textContent).toContain('"the observatory"')

    approveBtn(seededId).click()
    await flush()
    document.querySelector('[data-action="confirm-approve"]').click()
    await flush()

    expect(apiMocks.admin.reviewSubmission).toHaveBeenCalledWith(seededId, { decision: 'approve' })
    expect(approveBtn(seededId)).toBeNull()
    expect(document.querySelector('[data-feed-empty]')?.textContent)
      .toContain('All clear. No submissions waiting.')
  })

  it('auto-refreshes every 30s, skips while a review dialog is open, and stops on unmount', async () => {
    usePending([answerRow])
    await seedAdminSession()
    vi.useFakeTimers()

    const { cleanup } = mountAdmin({ screen: 'feed' })
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 12; i++) await Promise.resolve()
    expect(approveBtn('sub-1')).not.toBeNull()
    const callsAfterLoad = apiMocks.admin.listPendingSubmissions.mock.calls.length
    expect(callsAfterLoad).toBeGreaterThanOrEqual(1)

    await vi.advanceTimersByTimeAsync(FEED_REFRESH_MS)
    expect(apiMocks.admin.listPendingSubmissions.mock.calls.length).toBeGreaterThan(callsAfterLoad)

    // While a review dialog is open, interval ticks must not refetch
    // (and swap the list out from under the modal).
    approveBtn('sub-1').click()
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 12; i++) await Promise.resolve()
    expect(document.querySelector('[data-feed-review-dialog]')?.hidden).toBe(false)
    const callsWithDialogOpen = apiMocks.admin.listPendingSubmissions.mock.calls.length
    await vi.advanceTimersByTimeAsync(FEED_REFRESH_MS * 2)
    window.dispatchEvent(new window.Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(apiMocks.admin.listPendingSubmissions.mock.calls.length).toBe(callsWithDialogOpen)

    const callsBeforeUnmount = apiMocks.admin.listPendingSubmissions.mock.calls.length
    cleanup()
    await vi.advanceTimersByTimeAsync(FEED_REFRESH_MS * 2)
    window.dispatchEvent(new window.Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(apiMocks.admin.listPendingSubmissions.mock.calls.length).toBe(callsBeforeUnmount)
  })
})
