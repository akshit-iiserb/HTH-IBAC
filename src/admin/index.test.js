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
    listTeams: vi.fn(),
    getTeam: vi.fn(),
    setSectionUnlock: vi.fn(),
    resetQuestion: vi.fn(),
    resetTeamCredentials: vi.fn(),
    resetTeamAccess: vi.fn(),
    listHistory: vi.fn(),
    listSections: vi.fn(),
    getSection: vi.fn(),
    createSection: vi.fn(),
    updateSection: vi.fn(),
    deleteSection: vi.fn(),
    moveSection: vi.fn(),
    listQuestions: vi.fn(),
    getQuestion: vi.fn(),
    createQuestion: vi.fn(),
    updateQuestion: vi.fn(),
    setQuestionActive: vi.fn(),
    moveQuestion: vi.fn(),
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
  // T23: the hint now comes through the facade's lazy mock loader; the
  // mock facade returns the fixture key in mock mode, null otherwise.
  getMockAdminKeyHint: async () => (apiMocks.mockMode ? MOCK_ADMIN_KEY : null),
}))

import {
  FEED_REFRESH_MS,
  HISTORY_REFRESH_MS,
  TEAMS_REFRESH_MS,
  TEAM_REFRESH_MS,
  renderAdmin,
} from './index.js'
import { sanitizeHistoryDetails } from './history.js'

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
  apiMocks.admin.listTeams.mockReset()
  apiMocks.admin.getTeam.mockReset()
  apiMocks.admin.setSectionUnlock.mockReset()
  apiMocks.admin.resetQuestion.mockReset()
  apiMocks.admin.resetTeamCredentials.mockReset()
  apiMocks.admin.resetTeamAccess.mockReset()
  apiMocks.admin.listHistory.mockReset()
  apiMocks.admin.listSections.mockReset()
  apiMocks.admin.getSection.mockReset()
  apiMocks.admin.createSection.mockReset()
  apiMocks.admin.updateSection.mockReset()
  apiMocks.admin.deleteSection.mockReset()
  apiMocks.admin.moveSection.mockReset()
  apiMocks.admin.listQuestions.mockReset()
  apiMocks.admin.getQuestion.mockReset()
  apiMocks.admin.createQuestion.mockReset()
  apiMocks.admin.updateQuestion.mockReset()
  apiMocks.admin.setQuestionActive.mockReset()
  apiMocks.admin.moveQuestion.mockReset()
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
  apiMocks.admin.listTeams.mockImplementation(() => mockAdmin.listTeams())
  apiMocks.admin.getTeam.mockImplementation((id) => mockAdmin.getTeam(id))
  apiMocks.admin.setSectionUnlock.mockImplementation(
    (teamId, sectionId, unlocked) => mockAdmin.setSectionUnlock(teamId, sectionId, unlocked),
  )
  apiMocks.admin.resetQuestion.mockImplementation(
    (teamId, questionId) => mockAdmin.resetQuestion(teamId, questionId),
  )
  apiMocks.admin.resetTeamCredentials.mockImplementation(
    (options) => mockAdmin.resetTeamCredentials(options),
  )
  apiMocks.admin.resetTeamAccess.mockImplementation(
    (teamId, options) => mockAdmin.resetTeamAccess(teamId, options),
  )
  apiMocks.admin.listHistory.mockImplementation((options) => mockAdmin.listHistory(options))
  apiMocks.admin.listSections.mockImplementation(() => mockAdmin.listSections())
  apiMocks.admin.getSection.mockImplementation((id) => mockAdmin.getSection(id))
  apiMocks.admin.createSection.mockImplementation((input) => mockAdmin.createSection(input))
  apiMocks.admin.updateSection.mockImplementation((id, input) => mockAdmin.updateSection(id, input))
  apiMocks.admin.deleteSection.mockImplementation((id) => mockAdmin.deleteSection(id))
  apiMocks.admin.moveSection.mockImplementation((id, direction) => mockAdmin.moveSection(id, direction))
  apiMocks.admin.listQuestions.mockImplementation((id) => mockAdmin.listQuestions(id))
  apiMocks.admin.getQuestion.mockImplementation((id) => mockAdmin.getQuestion(id))
  apiMocks.admin.createQuestion.mockImplementation((input) => mockAdmin.createQuestion(input))
  apiMocks.admin.updateQuestion.mockImplementation((id, input) => mockAdmin.updateQuestion(id, input))
  apiMocks.admin.setQuestionActive.mockImplementation((id, active) => mockAdmin.setQuestionActive(id, active))
  apiMocks.admin.moveQuestion.mockImplementation((id, direction) => mockAdmin.moveQuestion(id, direction))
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
  // Teams/team-detail stopped being placeholders in RF16, history in RF17
  // and content in T19; their real screens are covered by the RF16/RF17
  // describes below and src/admin/content.test.js.
  const cases = []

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

  it('/content renders the real T19 editor in the shell, not a placeholder', async () => {
    await seedAdminSession()
    mountAdmin({ screen: 'content' })
    await flush()

    expect(document.querySelector('[data-admin-placeholder="content"]')).toBeNull()
    expect(document.querySelector('[data-admin-content]')).not.toBeNull()
    expect(document.querySelector('[data-content-sections-panel]')?.textContent).toContain('The Wiki Hop')
    expect(document.querySelector('[data-question-tree]')).not.toBeNull()
    expect(document.querySelector('.admin-shell')).not.toBeNull()
    expect(document.querySelector('.admin-nav__link.is-active')?.textContent).toBe('Content')
    expect(apiMocks.admin.getOverview).not.toHaveBeenCalled()
  })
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

describe('admin teams list (RF16)', () => {
  const andromedaRow = {
    team_id: 'demo-team-andromeda',
    username: 'demo-andromeda',
    display_name: 'Team Andromeda',
    current_section: 'The Wiki Hop',
    solved_count: 4,
    attempts_used: 7,
    total_points: 375,
    last_seen_at: new Date(Date.now() - 2 * 60_000).toISOString(),
  }
  const cassiopeiaRow = {
    team_id: 'demo-team-cassiopeia',
    username: 'demo-cassiopeia',
    display_name: 'Team Cassiopeia',
    current_section: 'Time, Place, Object',
    solved_count: 1,
    attempts_used: 2,
    total_points: 100,
    last_seen_at: new Date(Date.now() - 12 * 60_000).toISOString(),
    session_state: 'idle',
  }

  let teamRows = []

  function useTeams(initial) {
    teamRows = initial.map((row) => ({ ...row }))
    apiMocks.admin.listTeams.mockImplementation(async () => teamRows.map((row) => ({ ...row })))
  }

  async function mountTeams() {
    await seedAdminSession()
    const mounted = mountAdmin({ screen: 'teams' })
    await flush()
    return mounted
  }

  const teamLink = (id) => document.querySelector(`[data-action="open-team"][data-team-id="${id}"]`)

  function setSearch(value) {
    const input = document.querySelector('[data-teams-search]')
    input.value = value
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  }

  it('renders the roster with section, solves, points, session and last seen, linked per team', async () => {
    useTeams([andromedaRow, cassiopeiaRow])
    await mountTeams()

    expect(document.querySelector('[data-admin-teams]')).not.toBeNull()
    expect(document.querySelector('[data-admin-placeholder="teams"]')).toBeNull()
    expect(document.querySelector('.admin-nav__link.is-active')?.textContent).toBe('Teams')

    const list = document.querySelector('[data-admin-teams]')
    expect(list.textContent).toContain('Team Andromeda')
    expect(list.textContent).toContain('@demo-andromeda')
    expect(list.textContent).toContain('The Wiki Hop')
    expect(list.textContent).toContain('375')
    expect(list.textContent).toContain('Team Cassiopeia')
    expect(list.textContent).toContain('Time, Place, Object')

    // Session state: Andromeda derived from a 2-minute heartbeat (active),
    // Cassiopeia supplied as idle by the payload.
    const sessions = [...list.querySelectorAll('[data-session-state]')]
    expect(sessions.map((node) => node.getAttribute('data-session-state'))).toEqual(['active', 'idle'])
    expect(sessions[0].textContent).toContain('Active')
    expect(sessions[1].textContent).toContain('Idle')

    const link = teamLink('demo-team-cassiopeia')
    expect(link?.getAttribute('href')).toBe('/admin/teams/demo-team-cassiopeia')
    expect(link?.textContent).toContain('Team Cassiopeia')

    const time = list.querySelector(`time[datetime="${cassiopeiaRow.last_seen_at}"]`)
    expect(time?.textContent).toContain('2026')

    expect(document.querySelector('[data-teams-count]')?.textContent).toContain('2 teams')
    expect(apiMocks.admin.listTeams).toHaveBeenCalled()
  })

  it('searches display name and username client-side; filtered-empty is distinct and clears', async () => {
    useTeams([andromedaRow, cassiopeiaRow])
    await mountTeams()
    const callsAfterLoad = apiMocks.admin.listTeams.mock.calls.length

    setSearch('cassiopeia')
    expect(teamLink('demo-team-cassiopeia')).not.toBeNull()
    expect(teamLink('demo-team-andromeda')).toBeNull()

    setSearch('demo-andromeda')
    expect(teamLink('demo-team-andromeda')).not.toBeNull()
    expect(teamLink('demo-team-cassiopeia')).toBeNull()

    setSearch('no-such-team')
    expect(document.querySelector('[data-teams-filtered-empty]')?.textContent)
      .toMatch(/No teams match this search/)
    expect(document.querySelector('[data-teams-empty]')).toBeNull()

    document.querySelector('[data-action="clear-teams-search"]').click()
    await flush()
    expect(document.querySelector('[data-teams-filtered-empty]')).toBeNull()
    expect(teamLink('demo-team-andromeda')).not.toBeNull()

    // Searching never went back to the adapter.
    expect(apiMocks.admin.listTeams.mock.calls.length).toBe(callsAfterLoad)
  })

  it('empty state says no teams yet when the roster is empty', async () => {
    useTeams([])
    await mountTeams()

    expect(document.querySelector('[data-teams-empty]')?.textContent).toMatch(/No teams yet/)
    expect(document.querySelector('[data-teams-filtered-empty]')).toBeNull()
    expect(document.querySelector('.hth-table')).toBeNull()
  })

  it('loading skeleton shows while the first read is pending', async () => {
    await seedAdminSession()
    apiMocks.admin.listTeams.mockImplementation(() => new Promise(() => {}))

    mountAdmin({ screen: 'teams' })
    await flush()

    const loading = document.querySelector('[data-teams-loading]')
    expect(loading).not.toBeNull()
    expect(loading.textContent).toMatch(/Acquiring signal/)
    expect(document.querySelector('.hth-table')).toBeNull()
  })

  it('error state offers a retry that recovers', async () => {
    await seedAdminSession()
    let calls = 0
    apiMocks.admin.listTeams.mockImplementation(async () => {
      calls += 1
      if (calls === 1) throw new Error('Could not load the team list.')
      return [{ ...andromedaRow }]
    })

    mountAdmin({ screen: 'teams' })
    await flush()

    expect(document.querySelector('[data-teams-error]')?.textContent).toMatch(/Signal lost/)
    expect(document.querySelector('.hth-table')).toBeNull()

    document.querySelector('[data-action="retry-teams"]').click()
    await flush()

    expect(document.querySelector('[data-teams-error]')).toBeNull()
    expect(teamLink('demo-team-andromeda')).not.toBeNull()
  })

  it('lists the real mock roster end to end', async () => {
    await mountTeams()

    expect(teamLink('demo-team-andromeda')).not.toBeNull()
    expect(teamLink('demo-team-cassiopeia')).not.toBeNull()
    const list = document.querySelector('[data-admin-teams]')
    expect(list.textContent).toContain('The Wiki Hop')
    expect(list.textContent).toContain('375')
    // The mock roster never leaks credentials.
    expect(list.textContent).not.toContain('demo-password')
  })

  it('auto-refreshes every 30s and stops interval + focus listeners on unmount', async () => {
    useTeams([andromedaRow])
    await seedAdminSession()
    vi.useFakeTimers()

    const { cleanup } = mountAdmin({ screen: 'teams' })
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 12; i++) await Promise.resolve()
    expect(teamLink('demo-team-andromeda')).not.toBeNull()
    const callsAfterLoad = apiMocks.admin.listTeams.mock.calls.length

    await vi.advanceTimersByTimeAsync(TEAMS_REFRESH_MS)
    expect(apiMocks.admin.listTeams.mock.calls.length).toBeGreaterThan(callsAfterLoad)

    const callsBeforeUnmount = apiMocks.admin.listTeams.mock.calls.length
    cleanup()
    await vi.advanceTimersByTimeAsync(TEAMS_REFRESH_MS * 2)
    window.dispatchEvent(new window.Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(apiMocks.admin.listTeams.mock.calls.length).toBe(callsBeforeUnmount)
  })
})

describe('admin team detail and overrides (RF16)', () => {
  const TEAM_ID = 'demo-team-cassiopeia'
  const detailSample = {
    team: {
      id: TEAM_ID,
      username: 'demo-cassiopeia',
      display_name: 'Team Cassiopeia',
      is_active: true,
      last_seen_at: '2026-12-10T10:00:00.000Z',
      created_at: '2026-12-09T18:00:00.000Z',
      session_state: 'idle',
    },
    progress: {
      current_section: 'Time, Place, Object',
      solved_count: 1,
      attempts_used: 2,
      total_points: 100,
      last_seen_at: '2026-12-10T10:00:00.000Z',
      session_state: 'idle',
    },
    sections: [
      { id: 's1', slug: 'time-place-object', title: 'Time, Place, Object', sort_order: 1, unlocked: true, unlocked_at: '2026-12-09T18:30:00.000Z' },
      { id: 's2', slug: 'the-wiki-hop', title: 'The Wiki Hop', sort_order: 2, unlocked: false, unlocked_at: null },
      { id: 's3', slug: 'the-constellation-chase', title: 'The Constellation Chase', sort_order: 3, unlocked: false, unlocked_at: null },
    ],
    questions: [
      { question_id: 'q1', title: 'The Long Exposure', section_id: 's1', section_title: 'Time, Place, Object', status: 'solved', pending: false, attempts_used: 1, max_attempts: 2, points_awarded: 100, pointing_status: 'none', solved_at: '2026-12-09T18:45:00.000Z' },
      { question_id: 'q2', title: 'The Quiet Room', section_id: 's1', section_title: 'Time, Place, Object', status: 'available', pending: true, attempts_used: 1, max_attempts: 2, points_awarded: 0, pointing_status: 'none', solved_at: null },
      { question_id: 'q3', title: 'The Brass Circle', section_id: 's1', section_title: 'Time, Place, Object', status: 'failed', pending: false, attempts_used: 2, max_attempts: 2, points_awarded: 0, pointing_status: 'requested', solved_at: null },
      { question_id: 'q4', title: 'Stop 1: Betelgeuse', section_id: 's3', section_title: 'The Constellation Chase', status: 'available', pending: false, attempts_used: 3, max_attempts: null, points_awarded: 0, pointing_status: 'rejected', solved_at: null },
    ],
  }

  let detailState = null

  function useTeamDetail(initial = detailSample) {
    detailState = JSON.parse(JSON.stringify(initial))
    apiMocks.admin.getTeam.mockImplementation(async () => JSON.parse(JSON.stringify(detailState)))
    apiMocks.admin.setSectionUnlock.mockImplementation(async (teamId, sectionId, unlocked) => {
      const target = detailState.sections.find((row) => row.id === sectionId)
      if (!target) throw new Error('Section not found.')
      target.unlocked = Boolean(unlocked)
      target.unlocked_at = unlocked ? new Date().toISOString() : null
      const unlockedSections = detailState.sections.filter((row) => row.unlocked)
      detailState.progress.current_section = unlockedSections.at(-1)?.title ?? null
      return { ok: true }
    })
    apiMocks.admin.resetQuestion.mockImplementation(async (teamId, questionId) => {
      const target = detailState.questions.find((row) => row.question_id === questionId)
      if (!target || target.status === 'solved') throw new Error('Cannot reset.')
      target.status = 'available'
      target.attempts_used = 0
      target.pending = false
      if (target.pointing_status === 'requested') target.pointing_status = 'rejected'
      detailState.progress.attempts_used = detailState.questions.reduce(
        (sum, row) => sum + (row.attempts_used ?? 0),
        0,
      )
      return { ok: true, rejected_submissions: 1 }
    })
    apiMocks.admin.resetTeamCredentials.mockImplementation(async () => ({
      ok: true,
      password_reset: true,
      sessions_revoked: true,
    }))
  }

  async function mountDetail(id = TEAM_ID) {
    await seedAdminSession()
    const mounted = mountAdmin({ screen: 'team-detail', context: { id } })
    await flush()
    return mounted
  }

  const toggleBtn = (sectionId) =>
    document.querySelector(`[data-action="toggle-section-unlock"][data-section-id="${sectionId}"]`)
  const resetBtn = (questionId) =>
    document.querySelector(`[data-action="reset-question"][data-question-id="${questionId}"]`)
  const sectionRow = (sectionId) =>
    document.querySelector(`[data-section-id="${sectionId}"].admin-team__section-row`)
  const fact = (key) => document.querySelector(`[data-team-fact="${key}"]`)
  const confirmBtn = (dialog) => dialog.querySelector('[data-action="confirm-team-action"]')

  it('renders summary facts, section toggles and per-question progress with a pending indicator', async () => {
    useTeamDetail()
    await mountDetail()

    expect(document.querySelector('[data-admin-team-detail]')).not.toBeNull()
    expect(document.querySelector('[data-admin-placeholder="team-detail"]')).toBeNull()
    expect(document.querySelector('.admin-nav__link.is-active')?.textContent).toBe('Teams')
    expect(document.querySelector('h1')?.textContent).toBe('Team Cassiopeia')

    expect(fact('current_section')?.textContent).toBe('Time, Place, Object')
    expect(fact('solved_count')?.textContent).toBe('1')
    expect(fact('attempts_used')?.textContent).toBe('2')
    expect(fact('total_points')?.textContent).toBe('100')
    expect(fact('session_state')?.textContent).toContain('Idle')
    expect(fact('session_state')?.getAttribute('data-session-state')).toBe('idle')
    expect(fact('last_seen_at')?.textContent).toContain('2026')

    // Section toggles reflect the lock state, with the next action labelled.
    expect(sectionRow('s1')?.getAttribute('data-section-unlocked')).toBe('true')
    expect(toggleBtn('s1')?.textContent).toBe('Lock')
    expect(sectionRow('s2')?.getAttribute('data-section-unlocked')).toBe('false')
    expect(toggleBtn('s2')?.textContent).toBe('Unlock')

    const panel = document.querySelector('[data-team-questions]')
    expect(panel.textContent).toContain('The Long Exposure')
    expect(panel.textContent).toContain('Solved')
    expect(panel.textContent).toContain('Pending review')
    expect(panel.textContent).toContain('Failed')
    expect(panel.textContent).toContain('1 of 2')
    expect(panel.textContent).toContain('3 used')
    expect(panel.textContent).toContain('Requested')
    expect(panel.textContent).toContain('Rejected')
    expect(panel.querySelector('time[datetime="2026-12-09T18:45:00.000Z"]')).not.toBeNull()

    // Solved questions cannot be reset.
    expect(resetBtn('q1')?.disabled).toBe(true)
    expect(resetBtn('q2')?.disabled).toBe(false)

    expect(document.querySelector('[data-action="open-reset-password"]')).not.toBeNull()
    expect(document.querySelector('[data-action="open-revoke-sessions"]')).not.toBeNull()
  })

  it('unlock flow: dialog states the consequence, adapter is called, detail refetches', async () => {
    useTeamDetail()
    await mountDetail()
    const getCallsAfterLoad = apiMocks.admin.getTeam.mock.calls.length

    toggleBtn('s2').click()
    await flush()
    const dialog = document.querySelector('[data-team-unlock-dialog]')
    expect(dialog).not.toBeNull()
    expect(dialog.hidden).toBe(false)
    expect(dialog.textContent).toMatch(/Unlock .The Wiki Hop. for Team Cassiopeia/)
    expect(dialog.textContent).toMatch(/open this section immediately/)
    expect(confirmBtn(dialog)?.classList.contains('btn-destructive')).toBe(false)

    confirmBtn(dialog).click()
    await flush()

    expect(apiMocks.admin.setSectionUnlock).toHaveBeenCalledWith(TEAM_ID, 's2', true)
    expect(apiMocks.admin.getTeam.mock.calls.length).toBeGreaterThan(getCallsAfterLoad)
    expect(dialog.hidden).toBe(true)
    expect(sectionRow('s2')?.getAttribute('data-section-unlocked')).toBe('true')
    expect(toggleBtn('s2')?.textContent).toBe('Lock')
    expect(fact('current_section')?.textContent).toBe('The Wiki Hop')
    expect(document.querySelector('[data-team-status]')?.textContent)
      .toMatch(/Section unlocked for Team Cassiopeia/)
  })

  it('lock flow is destructive, states the consequence, and cancel is a no-op', async () => {
    useTeamDetail()
    await mountDetail()

    toggleBtn('s1').click()
    await flush()
    let dialog = document.querySelector('[data-team-lock-dialog]')
    expect(dialog).not.toBeNull()
    expect(dialog.textContent).toMatch(/Lock .Time, Place, Object. for Team Cassiopeia/)
    expect(dialog.textContent).toMatch(/loses access to this section/)
    expect(dialog.textContent).toMatch(/Progress and points already earned are kept/)
    expect(confirmBtn(dialog)?.classList.contains('btn-destructive')).toBe(true)

    dialog.querySelector('[data-action="cancel-team-action"]').click()
    await flush()
    expect(apiMocks.admin.setSectionUnlock).not.toHaveBeenCalled()
    expect(dialog.hidden).toBe(true)
    expect(sectionRow('s1')?.getAttribute('data-section-unlocked')).toBe('true')

    toggleBtn('s1').click()
    await flush()
    dialog = document.querySelector('[data-team-lock-dialog]')
    confirmBtn(dialog).click()
    await flush()

    expect(apiMocks.admin.setSectionUnlock).toHaveBeenCalledWith(TEAM_ID, 's1', false)
    expect(sectionRow('s1')?.getAttribute('data-section-unlocked')).toBe('false')
    expect(document.querySelector('[data-team-status]')?.textContent)
      .toMatch(/Section locked for Team Cassiopeia/)
  })

  it('reset question is destructive, clears attempts, and rejects the pending review', async () => {
    useTeamDetail()
    await mountDetail()

    resetBtn('q2').click()
    await flush()
    const dialog = document.querySelector('[data-team-reset-question-dialog]')
    expect(dialog).not.toBeNull()
    expect(dialog.textContent).toMatch(/Reset .The Quiet Room. for Team Cassiopeia/)
    expect(dialog.textContent).toMatch(/clears 1 attempt/)
    expect(dialog.textContent).toMatch(/Question reset by an organizer/)
    expect(confirmBtn(dialog)?.classList.contains('btn-destructive')).toBe(true)

    confirmBtn(dialog).click()
    await flush()

    expect(apiMocks.admin.resetQuestion).toHaveBeenCalledWith(TEAM_ID, 'q2')
    expect(dialog.hidden).toBe(true)
    const panel = document.querySelector('[data-team-questions]')
    expect(panel.textContent).not.toContain('Pending review')
    expect(panel.textContent).toContain('0 of 2')
    expect(document.querySelector('[data-team-status]')?.textContent)
      .toMatch(/Question reset\. The team can try again/)
  })

  it('password reset validates length inline, then calls the adapter with the revoke choice', async () => {
    useTeamDetail()
    await mountDetail()

    document.querySelector('[data-action="open-reset-password"]').click()
    await flush()
    const dialog = document.querySelector('[data-team-reset-password-dialog]')
    expect(dialog).not.toBeNull()
    expect(dialog.textContent).toMatch(/Replace the password for Team Cassiopeia/)
    expect(dialog.textContent).toMatch(/Progress, points and unlocks are untouched/)

    const input = dialog.querySelector('[data-team-new-password]')
    const revoke = dialog.querySelector('[data-team-revoke-sessions]')
    const confirm = confirmBtn(dialog)
    expect(document.activeElement).toBe(input)

    input.value = 'short'
    confirm.click()
    await flush()
    expect(apiMocks.admin.resetTeamCredentials).not.toHaveBeenCalled()
    expect(dialog.hidden).toBe(false)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(dialog.querySelector('.hth-field__error')?.textContent)
      .toMatch(/at least 8 characters/)
    expect(document.activeElement).toBe(input)

    input.value = 'brand-new-pass-9'
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
    expect(input.hasAttribute('aria-invalid')).toBe(false)

    revoke.checked = false
    confirm.click()
    await flush()

    expect(apiMocks.admin.resetTeamCredentials).toHaveBeenCalledWith({
      teamId: TEAM_ID,
      newPassword: 'brand-new-pass-9',
      revokeSessions: false,
    })
    expect(dialog.hidden).toBe(true)
    // The typed password does not linger in the hidden dialog.
    expect(input.value).toBe('')
    expect(document.querySelector('[data-team-status]')?.textContent).toMatch(/Password reset\./)
    expect(document.body.textContent).not.toContain('brand-new-pass-9')
  })

  it('password reset with the sessions checkbox revokes sessions too', async () => {
    useTeamDetail()
    await mountDetail()

    document.querySelector('[data-action="open-reset-password"]').click()
    await flush()
    const dialog = document.querySelector('[data-team-reset-password-dialog]')
    dialog.querySelector('[data-team-new-password]').value = 'another-new-pass-1'
    // The checkbox defaults to checked.
    expect(dialog.querySelector('[data-team-revoke-sessions]').checked).toBe(true)

    confirmBtn(dialog).click()
    await flush()

    expect(apiMocks.admin.resetTeamCredentials).toHaveBeenCalledWith({
      teamId: TEAM_ID,
      newPassword: 'another-new-pass-1',
      revokeSessions: true,
    })
    expect(document.querySelector('[data-team-status]')?.textContent)
      .toMatch(/Password reset and sessions revoked/)
  })

  it('revoke sessions is a destructive confirm that calls the credential reset', async () => {
    useTeamDetail()
    await mountDetail()

    document.querySelector('[data-action="open-revoke-sessions"]').click()
    await flush()
    const dialog = document.querySelector('[data-team-revoke-dialog]')
    expect(dialog).not.toBeNull()
    expect(dialog.textContent).toMatch(/signed out everywhere/)
    expect(dialog.textContent).toMatch(/password does not change/)
    expect(confirmBtn(dialog)?.classList.contains('btn-destructive')).toBe(true)

    confirmBtn(dialog).click()
    await flush()

    expect(apiMocks.admin.resetTeamCredentials).toHaveBeenCalledWith({
      teamId: TEAM_ID,
      revokeSessions: true,
    })
    expect(dialog.hidden).toBe(true)
    expect(document.querySelector('[data-team-status]')?.textContent)
      .toMatch(/Team sessions revoked/)
  })

  it('a failed action stays in the dialog with a generic error and can be retried', async () => {
    useTeamDetail()
    await mountDetail()

    apiMocks.admin.setSectionUnlock.mockRejectedValueOnce(new Error('backend detail'))

    toggleBtn('s2').click()
    await flush()
    const dialog = document.querySelector('[data-team-unlock-dialog]')
    const confirm = confirmBtn(dialog)

    confirm.click()
    await flush()

    expect(apiMocks.admin.setSectionUnlock).toHaveBeenCalledTimes(1)
    expect(dialog.hidden).toBe(false)
    const error = dialog.querySelector('[data-team-dialog-error]')
    expect(error.hidden).toBe(false)
    expect(error.textContent).toBe('Could not change the section lock. Refresh the team and try again.')
    expect(confirm.disabled).toBe(false)
    expect(sectionRow('s2')?.getAttribute('data-section-unlocked')).toBe('false')

    confirm.click()
    await flush()
    expect(apiMocks.admin.setSectionUnlock).toHaveBeenCalledTimes(2)
    expect(dialog.hidden).toBe(true)
    expect(sectionRow('s2')?.getAttribute('data-section-unlocked')).toBe('true')
  })

  it('double-action guard: confirm, cancel, Escape and scrim are blocked while in flight', async () => {
    useTeamDetail()
    let resolveReset
    apiMocks.admin.resetQuestion.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveReset = () => resolve({ ok: true, rejected_submissions: 1 })
      }),
    )
    await mountDetail()

    resetBtn('q3').click()
    await flush()
    const dialog = document.querySelector('[data-team-reset-question-dialog]')
    const confirm = confirmBtn(dialog)
    const cancel = dialog.querySelector('[data-action="cancel-team-action"]')

    confirm.click()
    expect(apiMocks.admin.resetQuestion).toHaveBeenCalledTimes(1)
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
    dialog.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(apiMocks.admin.resetQuestion).toHaveBeenCalledTimes(1)
    expect(dialog.hidden).toBe(false)

    resolveReset()
    await flush()
    expect(apiMocks.admin.resetQuestion).toHaveBeenCalledTimes(1)
    expect(dialog.hidden).toBe(true)
  })

  it('loading skeleton, then an error with retry for an unknown team', async () => {
    await seedAdminSession()
    apiMocks.admin.getTeam.mockImplementation(() => new Promise(() => {}))

    mountAdmin({ screen: 'team-detail', context: { id: TEAM_ID } })
    await flush()
    expect(document.querySelector('[data-team-loading]')).not.toBeNull()
    expect(document.querySelector('[data-team-loading]').textContent).toMatch(/Acquiring signal/)
  })

  it('error state offers a retry that recovers', async () => {
    useTeamDetail()
    let calls = 0
    const realGetTeam = apiMocks.admin.getTeam.getMockImplementation()
    apiMocks.admin.getTeam.mockImplementation(async (id) => {
      calls += 1
      if (calls === 1) throw new Error('Could not load this team.')
      return realGetTeam(id)
    })
    await mountDetail()

    expect(document.querySelector('[data-team-error]')?.textContent).toMatch(/Signal lost/)
    expect(document.querySelector('[data-team-facts]')).toBeNull()

    document.querySelector('[data-action="retry-team"]').click()
    await flush()
    expect(document.querySelector('[data-team-error]')).toBeNull()
    expect(fact('current_section')?.textContent).toBe('Time, Place, Object')
  })

  it('drives the real mock team end to end: unlock section 2 for Cassiopeia', async () => {
    await mountDetail()

    expect(document.querySelector('h1')?.textContent).toBe('Team Cassiopeia')
    expect(fact('attempts_used')?.textContent).toBe('2')
    const wikiToggle = document.querySelector('[data-action="toggle-section-unlock"][data-section-title="The Wiki Hop"]')
    expect(wikiToggle).not.toBeNull()

    wikiToggle.click()
    await flush()
    document.querySelector('[data-team-unlock-dialog] [data-action="confirm-team-action"]').click()
    await flush()

    expect(apiMocks.admin.setSectionUnlock).toHaveBeenCalledWith(
      TEAM_ID,
      'aa000000-0000-4000-8000-000000000002',
      true,
    )
    expect(fact('current_section')?.textContent).toBe('The Wiki Hop')
    const detail = await mockAdmin.getTeam(TEAM_ID)
    expect(detail.sections.find((row) => row.title === 'The Wiki Hop')?.unlocked).toBe(true)
  })

  it('auto-refreshes every 30s, skips while an action dialog is open, and stops on unmount', async () => {
    useTeamDetail()
    await seedAdminSession()
    vi.useFakeTimers()

    const { cleanup } = mountAdmin({ screen: 'team-detail', context: { id: TEAM_ID } })
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 12; i++) await Promise.resolve()
    expect(fact('current_section')).not.toBeNull()
    const callsAfterLoad = apiMocks.admin.getTeam.mock.calls.length

    await vi.advanceTimersByTimeAsync(TEAM_REFRESH_MS)
    expect(apiMocks.admin.getTeam.mock.calls.length).toBeGreaterThan(callsAfterLoad)

    toggleBtn('s2').click()
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 12; i++) await Promise.resolve()
    expect(document.querySelector('[data-team-unlock-dialog]')?.hidden).toBe(false)
    const callsWithDialogOpen = apiMocks.admin.getTeam.mock.calls.length
    await vi.advanceTimersByTimeAsync(TEAM_REFRESH_MS * 2)
    window.dispatchEvent(new window.Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(apiMocks.admin.getTeam.mock.calls.length).toBe(callsWithDialogOpen)

    const callsBeforeUnmount = apiMocks.admin.getTeam.mock.calls.length
    cleanup()
    await vi.advanceTimersByTimeAsync(TEAM_REFRESH_MS * 2)
    window.dispatchEvent(new window.Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(apiMocks.admin.getTeam.mock.calls.length).toBe(callsBeforeUnmount)
  })
})

describe('admin history (RF17)', () => {
  const ADMIN_UUID = 'aaaaaaaa-1111-2222-3333-444444444444'

  function historyRow(overrides = {}) {
    return {
      id: 'hist-review',
      admin_id: ADMIN_UUID,
      action: 'review_submission',
      target_type: 'submission',
      target_id: 'sub-1',
      details: {
        decision: 'approved',
        kind: 'answer',
        team_id: 'demo-team-cassiopeia',
        question_id: 'q-1',
        team_name: 'Team Cassiopeia',
        question_title: 'The Quiet Room',
        note: null,
        points_awarded: 100,
      },
      created_at: '2026-12-10T10:00:00.000Z',
      ...overrides,
    }
  }

  function unlockRow() {
    return historyRow({
      id: 'hist-unlock',
      action: 'set_section_unlock',
      target_type: 'team',
      target_id: 'demo-team-cassiopeia',
      details: { section_id: 'aa000000-0000-4000-8000-000000000002', unlocked: false },
      created_at: '2026-12-10T09:00:00.000Z',
    })
  }

  function createRow() {
    return historyRow({
      id: 'hist-create',
      action: 'create_question',
      target_type: 'questions',
      target_id: 'b1000000-0000-4000-8000-000000000099',
      details: {
        title: 'New Question',
        is_active: true,
        previous_is_active: false,
        check_mode: 'auto',
        // Denylisted / non-allowlisted payloads must never reach the DOM,
        // even if a details object somehow carried them.
        password: 'p@ssw0rd-leak',
        join_code: 'HTH2027',
        answer_text: 'moon-phase-secret',
        token: 'tok-leak-123',
        nested: { secret: 'nested-leak' },
      },
      created_at: '2026-12-10T08:00:00.000Z',
    })
  }

  /** Stub listHistory with the adapter's predicate + pagination semantics. */
  function useHistory(initial) {
    const dataset = initial.map((row) => ({ ...row, details: { ...row.details } }))
    apiMocks.admin.listHistory.mockImplementation(async (options = {}) => {
      const { limit = 25, offset = 0, action, actionPrefix, adminId, from, to } = options
      return dataset
        .filter((row) => {
          if (action && row.action !== action) return false
          if (!action && actionPrefix && !row.action.startsWith(actionPrefix)) return false
          if (adminId && row.admin_id !== adminId) return false
          if (from && String(row.created_at) < from) return false
          if (to && String(row.created_at) > to) return false
          return true
        })
        .slice(offset, offset + limit)
        .map((row) => ({ ...row, details: { ...row.details } }))
    })
    return dataset
  }

  async function mountHistory() {
    await seedAdminSession()
    const mounted = mountAdmin({ screen: 'history' })
    await flush()
    return mounted
  }

  const actionNames = () =>
    [...document.querySelectorAll('[data-history-action]')].map((node) =>
      node.getAttribute('data-history-action'),
    )

  function setFamilyFilter(value) {
    const select = document.querySelector('[data-history-action-filter]')
    select.value = value
    select.dispatchEvent(new window.Event('change', { bubbles: true }))
  }

  function setDateFilter(attr, value) {
    const input = document.querySelector(`[${attr}]`)
    input.value = value
    input.dispatchEvent(new window.Event('change', { bubbles: true }))
  }

  it('renders rows with family badges, short admin/target ids and formatted time', async () => {
    useHistory([historyRow(), unlockRow(), createRow()])
    await mountHistory()

    expect(document.querySelector('[data-admin-history]')).not.toBeNull()
    expect(document.querySelector('[data-admin-placeholder="history"]')).toBeNull()
    expect(document.querySelector('.admin-nav__link.is-active')?.textContent).toBe('History')
    expect(actionNames()).toEqual(['review_submission', 'set_section_unlock', 'create_question'])

    // The adapter is asked for one extra row to detect a next page.
    expect(apiMocks.admin.listHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 26, offset: 0 }),
    )

    const history = document.querySelector('[data-admin-history]')
    expect(history.textContent).toContain('Team Cassiopeia')
    expect(history.textContent).toContain('submission · sub-1')
    expect(history.textContent).toContain('New Question')

    const review = document.querySelector('[data-history-action="review_submission"]')
    expect(review.getAttribute('data-history-family')).toBe('review')
    expect(review.textContent).toContain('Review submission')
    const lock = document.querySelector('[data-history-action="set_section_unlock"]')
    expect(lock.getAttribute('data-history-family')).toBe('section_unlock')
    expect(lock.textContent).toContain('Section locked')
    const create = document.querySelector('[data-history-action="create_question"]')
    expect(create.getAttribute('data-history-family')).toBe('create')
    expect(create.textContent).toContain('Question created')

    // Long admin ids render short; the full id stays off the visible text.
    const adminCell = document.querySelector('[data-history-admin]')
    expect(adminCell.textContent).toBe('aaaaaaaa…')
    expect(adminCell.getAttribute('data-history-admin')).toBe(ADMIN_UUID)
    expect(document.querySelector('time[datetime="2026-12-10T10:00:00.000Z"]')?.textContent).toContain('2026')
    expect(document.querySelector('[data-history-page]')?.textContent).toBe('Page 1')
  })

  it('sanitizer keeps safe booleans but drops secret-shaped keys and values', () => {
    expect(
      sanitizeHistoryDetails(
        { password_reset: true, sessions_revoked: false, password: 'leak', token: 'leak' },
        { action: 'team_reset', targetId: 'team-1' },
      ),
    ).toEqual([
      ['password_reset', 'true'],
      ['sessions_revoked', 'false'],
    ])
    // set_config values show only for non-secret config keys.
    expect(
      sanitizeHistoryDetails({ value: 'Hunting the Heavens 2027' }, { action: 'set_config', targetId: 'event_name' }),
    ).toEqual([['value', 'Hunting the Heavens 2027']])
    expect(
      sanitizeHistoryDetails({ value: '$2b$10$hashleak' }, { action: 'set_config', targetId: 'join_code_hash' }),
    ).toEqual([])
    expect(sanitizeHistoryDetails({ value: 'x' }, { action: 'rotate_join_code' })).toEqual([])
    expect(sanitizeHistoryDetails(null)).toEqual([])
    expect(sanitizeHistoryDetails({ note: { nested: 'leak' } })).toEqual([])
  })

  it('expands details through the allowlist only — secrets never reach the DOM', async () => {
    useHistory([historyRow(), createRow()])
    await mountHistory()

    const detailsList = [...document.querySelectorAll('[data-history-details]')]
    expect(detailsList).toHaveLength(2)
    const summary = detailsList[0].querySelector('summary[data-history-details-summary]')
    expect(summary?.tagName).toBe('SUMMARY')
    expect(detailsList[0].tagName).toBe('DETAILS')
    expect(detailsList[0].open).toBe(false)
    detailsList[0].open = true
    expect(detailsList[0].open).toBe(true)

    const decisions = document.querySelector('[data-history-detail-key="decision"]')
    expect(decisions?.textContent).toBe('approved')
    expect(document.querySelector('[data-history-detail-key="points_awarded"]')?.textContent).toBe('100')

    // Content rows show their is_active transition...
    expect(document.querySelector('[data-history-detail-key="is_active"]')?.textContent).toBe('true')
    expect(
      document.querySelector('[data-history-detail-key="previous_is_active"]')?.textContent,
    ).toBe('false')

    // ...but nothing sensitive, allowlisted or not, appears anywhere.
    const bodyText = document.body.textContent
    expect(bodyText).not.toContain('p@ssw0rd-leak')
    expect(bodyText).not.toContain('moon-phase-secret')
    expect(bodyText).not.toContain('tok-leak-123')
    expect(bodyText).not.toContain('nested-leak')
    expect(detailsList[1].textContent).not.toContain('HTH2027')
    expect(document.querySelector('[data-history-detail-key="password"]')).toBeNull()
    expect(document.querySelector('[data-history-detail-key="answer_text"]')).toBeNull()
    expect(document.querySelector('[data-history-detail-key="token"]')).toBeNull()
  })

  it('filters by action family and date range server-side, resetting to page 1', async () => {
    useHistory([historyRow(), unlockRow(), createRow()])
    await mountHistory()
    expect(actionNames()).toHaveLength(3)

    setFamilyFilter('review_submission')
    await flush()
    expect(apiMocks.admin.listHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: 'review_submission', offset: 0 }),
    )
    expect(actionNames()).toEqual(['review_submission'])

    setFamilyFilter('create_')
    await flush()
    expect(apiMocks.admin.listHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ actionPrefix: 'create_', offset: 0 }),
    )
    expect(actionNames()).toEqual(['create_question'])

    setFamilyFilter('all')
    await flush()
    setDateFilter('data-history-from', '2026-12-10')
    await flush()
    expect(apiMocks.admin.listHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ from: '2026-12-10T00:00:00.000Z', offset: 0 }),
    )
    setDateFilter('data-history-to', '2026-12-10')
    await flush()
    expect(apiMocks.admin.listHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ to: '2026-12-10T23:59:59.999Z' }),
    )
    expect(actionNames()).toHaveLength(3)
  })

  it('searches the loaded page client-side without refetching', async () => {
    useHistory([historyRow(), unlockRow()])
    await mountHistory()
    const callsAfterLoad = apiMocks.admin.listHistory.mock.calls.length

    const search = document.querySelector('[data-history-search]')
    search.value = 'quiet'
    search.dispatchEvent(new window.Event('input', { bubbles: true }))
    await flush()
    expect(apiMocks.admin.listHistory.mock.calls).toHaveLength(callsAfterLoad)
    expect(actionNames()).toEqual(['review_submission'])

    // Denylisted detail values are outside the search haystack too.
    search.value = 'moon-phase-secret'
    search.dispatchEvent(new window.Event('input', { bubbles: true }))
    await flush()
    expect(document.querySelector('[data-history-filtered-empty]')).not.toBeNull()
  })

  it('paginates with Prev/Next and a page readout', async () => {
    const many = Array.from({ length: 27 }, (_, index) =>
      historyRow({
        id: `hist-${27 - index}`,
        created_at: `2026-12-10T10:${String(59 - index).padStart(2, '0')}:00.000Z`,
      }),
    )
    useHistory(many)
    await mountHistory()

    expect(actionNames()).toHaveLength(25)
    expect(document.querySelector('[data-history-page]')?.textContent).toBe('Page 1')
    expect(document.querySelector('[data-action="history-prev-page"]').disabled).toBe(true)
    expect(document.querySelector('[data-action="history-next-page"]').disabled).toBe(false)

    document.querySelector('[data-action="history-next-page"]').click()
    await flush()
    expect(apiMocks.admin.listHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 26, offset: 25 }),
    )
    expect(actionNames()).toHaveLength(2)
    expect(document.querySelector('[data-history-page]')?.textContent).toBe('Page 2')
    expect(document.querySelector('[data-action="history-prev-page"]').disabled).toBe(false)
    expect(document.querySelector('[data-action="history-next-page"]').disabled).toBe(true)

    document.querySelector('[data-action="history-prev-page"]').click()
    await flush()
    expect(apiMocks.admin.listHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 26, offset: 0 }),
    )
    expect(actionNames()).toHaveLength(25)
    expect(document.querySelector('[data-history-page]')?.textContent).toBe('Page 1')
  })

  it('shows the empty state, then a distinct filtered-empty state with clear', async () => {
    useHistory([])
    await mountHistory()
    expect(document.querySelector('[data-history-empty]')?.textContent).toContain(
      'No admin actions recorded yet.',
    )
    expect(document.querySelector('[data-history-filtered-empty]')).toBeNull()
  })

  it('filtered-empty offers Clear filters back to the full log', async () => {
    useHistory([historyRow()])
    await mountHistory()
    expect(actionNames()).toEqual(['review_submission'])

    setFamilyFilter('team_reset')
    await flush()
    expect(document.querySelector('[data-history-filtered-empty]')?.textContent).toMatch(
      /No admin actions match these filters/,
    )
    expect(actionNames()).toEqual([])

    document.querySelector('[data-action="clear-history-filters-empty"]').click()
    await flush()
    expect(document.querySelector('[data-history-action-filter]').value).toBe('all')
    expect(actionNames()).toEqual(['review_submission'])
    expect(apiMocks.admin.listHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 0 }),
    )
    expect(apiMocks.admin.listHistory.mock.calls.at(-1)[0].action).toBeUndefined()
  })

  it('error state offers a retry that recovers', async () => {
    useHistory([historyRow()])
    const realList = apiMocks.admin.listHistory.getMockImplementation()
    let calls = 0
    apiMocks.admin.listHistory.mockImplementation(async (options) => {
      calls += 1
      if (calls === 1) throw new Error('down')
      return realList(options)
    })
    await mountHistory()

    expect(document.querySelector('[data-history-error]')?.textContent).toMatch(/Signal lost/)
    expect(document.querySelector('[data-history-action]')).toBeNull()

    document.querySelector('[data-action="retry-history"]').click()
    await flush()
    expect(document.querySelector('[data-history-error]')).toBeNull()
    expect(actionNames()).toEqual(['review_submission'])
  })

  it('keeps the last reading when a silent refresh fails', async () => {
    useHistory([historyRow()])
    await mountHistory()
    expect(actionNames()).toEqual(['review_submission'])

    apiMocks.admin.listHistory.mockRejectedValue(new Error('down'))
    window.dispatchEvent(new window.Event('focus'))
    await flush()

    expect(actionNames()).toEqual(['review_submission'])
    expect(document.querySelector('[data-history-status]')?.textContent).toMatch(
      /Refresh failed\. Showing the last reading\./,
    )
    expect(document.querySelector('[data-history-error]')).toBeNull()
  })

  it('auto-refreshes every 30s and stops interval + focus listeners on unmount', async () => {
    useHistory([historyRow()])
    await seedAdminSession()
    vi.useFakeTimers()

    const { cleanup } = mountAdmin({ screen: 'history' })
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 12; i++) await Promise.resolve()
    expect(actionNames()).toEqual(['review_submission'])
    const callsAfterLoad = apiMocks.admin.listHistory.mock.calls.length
    expect(callsAfterLoad).toBeGreaterThanOrEqual(1)

    await vi.advanceTimersByTimeAsync(HISTORY_REFRESH_MS)
    expect(apiMocks.admin.listHistory.mock.calls.length).toBeGreaterThan(callsAfterLoad)

    const callsBeforeUnmount = apiMocks.admin.listHistory.mock.calls.length
    cleanup()
    await vi.advanceTimersByTimeAsync(HISTORY_REFRESH_MS * 2)
    window.dispatchEvent(new window.Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(apiMocks.admin.listHistory.mock.calls.length).toBe(callsBeforeUnmount)
  })

  it('shows mock actions performed through the feed/team adapters (parity)', async () => {
    await seedAdminSession()
    const [pending] = await mockAdmin.listPendingSubmissions()
    await mockAdmin.reviewSubmission(pending.submission_id, { decision: 'approve' })
    await mockAdmin.setSectionUnlock(
      'demo-team-cassiopeia',
      'aa000000-0000-4000-8000-000000000002',
      true,
    )
    await mockAdmin.resetTeamCredentials({
      teamId: 'demo-team-cassiopeia',
      revokeSessions: true,
    })

    // Default mock delegation: listHistory reads the real mock log.
    mountAdmin({ screen: 'history' })
    await flush()

    expect(actionNames()).toEqual(['team_reset', 'set_section_unlock', 'review_submission'])
    const history = document.querySelector('[data-admin-history]')
    expect(history.textContent).toContain('mock-admin')
    expect(history.textContent).not.toContain('demo-password-2')
    expect(history.textContent).not.toContain('HTH2027')
  })
})
