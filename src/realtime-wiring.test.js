// @vitest-environment happy-dom
/**
 * RF12 screen wiring against the real mock adapter (no facade mock):
 * team screens subscribe to `team:<session user id>`, admin screens to
 * the T11 admin channels, hints are debounced refetch triggers, and
 * unmount/remount never duplicates a subscription. The "second actor"
 * (an organizer reviewing/unlocking) is driven through the mock store
 * helpers in the same realm — the mock store is in-memory per page, so
 * this exercises the exact subscribe -> debounce -> silent refetch path
 * a cross-browser Supabase event would take.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { game, realtime } from './lib/api/index.js'
import { mockAdmin, resetMockAdmin } from './lib/api/mock/admin.js'
import { mockAuth, resetMockAuth } from './lib/api/mock/auth.js'
import { MOCK_ADMIN_KEY } from './lib/api/mock/fixtures.js'
import {
  resetMockGame,
  reviewMockSubmission,
  setMockSectionUnlock,
} from './lib/api/mock/game.js'
import { MOCK_SECTION_IDS } from './lib/api/mock/game-fixtures.js'
import { emitMockAdminEvent, emitMockTeamEvent, resetMockRealtime } from './lib/api/mock/realtime.js'
import { renderAdmin } from './admin/index.js'
import { renderMenu } from './sections/menu.js'
import { renderSectionIntro, renderSectionPlay } from './sections/section.js'

const TEAM = 'demo-team-cassiopeia'
const Q2 = 'b1000000-0000-4000-8000-000000000002'
const Q3 = 'b1000000-0000-4000-8000-000000000003'
const S2 = MOCK_SECTION_IDS.s2

const cleanups = []

async function flush() {
  for (let i = 0; i < 24; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < 24; i++) await Promise.resolve()
}

/** Wait out the 150ms wiring debounce, then let refetches land.
 *  Rounds of sleep+flush (not one fixed sleep) so the assertion holds
 *  even when parallel test workers delay timers under load. */
async function waitForHint() {
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setTimeout(r, 250))
    await flush()
  }
}

async function flushMicrotasks() {
  for (let i = 0; i < 24; i++) await Promise.resolve()
}

function mountInto(render, ...args) {
  const root = document.createElement('div')
  document.body.append(root)
  const cleanup = render(root, ...args)
  if (typeof cleanup === 'function') cleanups.push(cleanup)
  return { root, cleanup }
}

function countTeamStateCalls() {
  const original = game.getTeamState
  const counter = {
    calls: 0,
    restore() {
      game.getTeamState = original
    },
  }
  game.getTeamState = (...args) => {
    counter.calls += 1
    return original(...args)
  }
  return counter
}

function sectionCard(sectionId) {
  return document.querySelector(`[data-section-card][data-section-id="${sectionId}"]`)
}

beforeEach(() => {
  vi.stubEnv('VITE_USE_MOCKS', '1')
  document.body.innerHTML = ''
  window.localStorage.clear()
  resetMockAuth()
  resetMockAdmin()
  resetMockGame()
  resetMockRealtime()
})

afterEach(async () => {
  vi.useRealTimers()
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup() } catch { /* already stopped */ }
  }
  document.body.innerHTML = ''
  resetMockRealtime()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('contestant menu realtime (RF12)', () => {
  it('unlocks a section live and coalesces a burst into one silent refetch', async () => {
    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    const counter = countTeamStateCalls()
    try {
      mountInto(renderMenu, { teamId: TEAM })
      // Poll instead of one flush(): under parallel-worker load the lazy
      // mock import + first load can outlast a single 0ms tick (flake fix).
      await vi.waitFor(
        () => {
          expect(sectionCard(S2)?.getAttribute('data-section-status')).toBe('locked')
        },
        { timeout: 5000, interval: 50 },
      )

      counter.calls = 0
      // Organizer unlocks S2 in the mock store; two extra hints inside
      // the debounce window must not multiply refetches.
      setMockSectionUnlock(TEAM, S2, true)
      emitMockTeamEvent(TEAM, 'progress', { team_id: TEAM, question_id: Q2 })
      emitMockTeamEvent(TEAM, 'progress', { team_id: TEAM, question_id: Q3 })
      await vi.waitFor(
        () => {
          expect(sectionCard(S2)?.getAttribute('data-section-status')).toBe('unlocked')
        },
        { timeout: 5000, interval: 50 },
      )
      await waitForHint()

      expect(counter.calls).toBe(1)
      const card = sectionCard(S2)
      expect(card?.getAttribute('data-section-status')).toBe('unlocked')
      expect(card?.tagName).toBe('A')
      expect(card?.getAttribute('href')).toBe(`/section/${S2}`)
    } finally {
      counter.restore()
    }
  })

  it('unsubscribes on unmount and remounts with exactly one subscription', async () => {
    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })

    const first = mountInto(renderMenu, { teamId: TEAM })
    await flush()
    expect(emitMockTeamEvent(TEAM, 'progress', { team_id: TEAM })).toBe(true)
    first.cleanup()
    expect(emitMockTeamEvent(TEAM, 'progress', { team_id: TEAM })).toBe(false)

    const counter = countTeamStateCalls()
    try {
      mountInto(renderMenu, { teamId: TEAM })
      await flush()
      counter.calls = 0
      expect(emitMockTeamEvent(TEAM, 'progress', { team_id: TEAM })).toBe(true)
      await waitForHint()
      // Exactly one live subscription: the burst refetches once.
      expect(counter.calls).toBe(1)
    } finally {
      counter.restore()
    }
  })

  it('keeps the 30s fallback running while the channel is unavailable', async () => {
    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    vi.useFakeTimers()
    const unsubscribe = vi.fn()
    const originalSubscribe = realtime.subscribeTeam
    realtime.subscribeTeam = (teamId, handlers) => {
      handlers.onStatus?.('unavailable')
      return unsubscribe
    }
    const counter = countTeamStateCalls()
    let cleanup
    try {
      cleanup = mountInto(renderMenu, { teamId: TEAM }).cleanup
      await flushMicrotasks()
      const afterMount = counter.calls
      expect(afterMount).toBeGreaterThanOrEqual(1)

      await vi.advanceTimersByTimeAsync(30_000)
      await flushMicrotasks()
      expect(counter.calls).toBeGreaterThan(afterMount)

      const beforeCleanup = counter.calls
      await vi.advanceTimersByTimeAsync(30_000)
      await flushMicrotasks()
      expect(counter.calls).toBeGreaterThan(beforeCleanup)
    } finally {
      counter.restore()
      realtime.subscribeTeam = originalSubscribe
      vi.useRealTimers()
    }
    cleanup()
    expect(unsubscribe).toHaveBeenCalledOnce()
  })
})

describe('contestant play realtime (RF12)', () => {
  it('review approval refetches in place, preserving carousel position and focus', async () => {
    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    const { cleanup } = mountInto(renderSectionPlay, { id: MOCK_SECTION_IDS.s1 })
    await flush()

    // Seeded state: Q2 pending is the opening card; move to Q3 first.
    const dots = document.querySelectorAll('[data-carousel-dot]')
    expect(dots).toHaveLength(3)
    dots[2].click()
    await flush()
    expect(document.querySelector('[data-carousel-counter]')?.textContent).toBe('3 / 3')
    const inputQ3 = document.querySelector(`[data-answer-input][data-question-id="${Q3}"]`)
    expect(inputQ3).not.toBeNull()
    inputQ3.focus()
    inputQ3.value = 'comp'

    // Organizer approves the seeded Q2 submission in the mock store.
    const reviewed = reviewMockSubmission(
      { teamId: TEAM, questionId: Q2, kind: 'answer' },
      { decision: 'approved' },
    )
    expect(reviewed?.status).toBe('approved')
    await waitForHint()

    // Carousel position preserved, focus returned to Q3's (rebuilt) input.
    expect(document.querySelector('[data-carousel-counter]')?.textContent).toBe('3 / 3')
    const activeCard = document.querySelector('[data-active-question]')
    expect(activeCard?.getAttribute('data-question-id')).toBe(Q3)
    const rebuiltInput = document.querySelector(`[data-answer-input][data-question-id="${Q3}"]`)
    expect(rebuiltInput).not.toBeNull()
    expect(document.activeElement).toBe(rebuiltInput)

    // Q2 now reads solved with its solution summary, no reload needed.
    document.querySelectorAll('[data-carousel-dot]')[1].click()
    await flush()
    const q2Card = document.querySelector('[data-active-question]')
    expect(q2Card?.getAttribute('data-question-id')).toBe(Q2)
    expect(q2Card?.getAttribute('data-status')).toBe('solved')
    expect(q2Card.querySelector('[data-solution-meta]')).not.toBeNull()
    expect(q2Card.textContent).toContain('100 pts')

    // The mounted play screen holds exactly the team subscription:
    // emitting reaches it, and unmounting drops it.
    expect(emitMockTeamEvent(TEAM, 'progress', { team_id: TEAM })).toBe(true)
    cleanup()
    expect(emitMockTeamEvent(TEAM, 'progress', { team_id: TEAM })).toBe(false)
  })

  it('wires the intro shell to the same silent refetch path', async () => {
    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    const { cleanup } = mountInto(renderSectionIntro, { id: MOCK_SECTION_IDS.s1 })
    await flush()
    expect(document.querySelector('[data-section-progress-hint]')?.textContent).toContain(
      '1 of 3 main questions solved',
    )

    reviewMockSubmission(
      { teamId: TEAM, questionId: Q2, kind: 'answer' },
      { decision: 'approved' },
    )
    await waitForHint()
    expect(document.querySelector('[data-section-progress-hint]')?.textContent).toContain(
      '2 of 3 main questions solved',
    )
    cleanup()
    expect(emitMockTeamEvent(TEAM, 'progress', { team_id: TEAM })).toBe(false)
  })
})

describe('admin realtime wiring (RF12)', () => {
  it('overview counts drop live when a submission is reviewed', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    mountInto(renderAdmin, { screen: 'overview' })
    await flush()

    const stat = (key) => document.querySelector(`[data-stat="${key}"]`)?.textContent
    expect(stat('pending_count')).toBe('1')
    expect(stat('total_solves')).toBe('5')

    reviewMockSubmission(
      { teamId: TEAM, questionId: Q2, kind: 'answer' },
      { decision: 'approved' },
    )
    await waitForHint()

    expect(stat('pending_count')).toBe('0')
    expect(stat('total_solves')).toBe('6')
  })

  it('feed refetches live but never swaps the list under an open review dialog', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    mountInto(renderAdmin, { screen: 'feed' })
    await flush()
    expect(document.querySelector('[data-feed-count]')?.textContent).toContain('1 waiting')

    document.querySelector('[data-action="approve-submission"]').click()
    await flush()
    expect(document.querySelector('[data-feed-review-dialog]')).not.toBeNull()

    // Another organizer approves it while this dialog is open: the hint
    // fires, the silent refetch is skipped, the list stays put.
    reviewMockSubmission(
      { teamId: TEAM, questionId: Q2, kind: 'answer' },
      { decision: 'approved' },
    )
    await waitForHint()
    expect(document.querySelector('[data-feed-review-dialog]')).not.toBeNull()
    expect(document.querySelector('[data-action="approve-submission"]')).not.toBeNull()

    // Close the dialog, then the next hint refreshes the queue.
    document.querySelector('[data-action="cancel-review"]').click()
    await flush()
    emitMockAdminEvent('admin:feed', {
      table: 'submissions',
      eventType: 'UPDATE',
      new: { team_id: TEAM },
    })
    await waitForHint()
    expect(document.querySelector('[data-feed-empty]')).not.toBeNull()
    expect(document.querySelector('[data-action="approve-submission"]')).toBeNull()
  })

  it('teams list reflects solves live via the overview channel', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    mountInto(renderAdmin, { screen: 'teams' })
    await flush()

    const cells = () => {
      const link = document.querySelector(`[data-team-id="${TEAM}"]`)
      return [...link.closest('tr').querySelectorAll('td')].map((cell) => cell.textContent)
    }
    expect(cells()[2]).toBe('1')
    expect(cells()[3]).toBe('100')

    reviewMockSubmission(
      { teamId: TEAM, questionId: Q2, kind: 'answer' },
      { decision: 'approved' },
    )
    await waitForHint()

    expect(cells()[2]).toBe('2')
    expect(cells()[3]).toBe('200')
  })

  it('team detail reflects a review live via its admin:team channel', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    mountInto(renderAdmin, { screen: 'team-detail', context: { id: TEAM } })
    await flush()

    const solvedFact = () =>
      document.querySelector('[data-team-fact="solved_count"]')?.textContent
    expect(solvedFact()).toBe('1')
    const resetButton = () =>
      document.querySelector(`[data-action="reset-question"][data-question-id="${Q2}"]`)
    expect(resetButton()?.disabled).toBe(false)

    reviewMockSubmission(
      { teamId: TEAM, questionId: Q2, kind: 'answer' },
      { decision: 'approved' },
    )
    await waitForHint()

    expect(solvedFact()).toBe('2')
    expect(resetButton()?.disabled).toBe(true)
    const row = resetButton()?.closest('tr')
    expect(row?.textContent).toContain('Solved')
  })

  it('history gains audit rows live and expanded details survive the refetch', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    mountInto(renderAdmin, { screen: 'history' })
    await flush()
    expect(document.querySelector('[data-history-empty]')).not.toBeNull()

    const [pending] = await mockAdmin.listPendingSubmissions()
    await mockAdmin.reviewSubmission(pending.submission_id, { decision: 'approve' })
    await waitForHint()

    expect(document.querySelector('[data-history-action="review_submission"]')).not.toBeNull()
    const reviewDetails = document.querySelector('[data-history-details]')
    const reviewRowId = reviewDetails?.getAttribute('data-history-details-id')
    expect(reviewRowId).toBeTruthy()
    reviewDetails.open = true
    reviewDetails.dispatchEvent(new window.Event('toggle'))
    await flush()
    expect(reviewDetails.open).toBe(true)

    // A second action hints on overview; history refetches and the
    // previously expanded row stays expanded.
    await mockAdmin.setSectionUnlock(TEAM, S2, true)
    await waitForHint()
    expect(document.querySelector('[data-history-action="set_section_unlock"]')).not.toBeNull()
    const reopened = document.querySelector(
      `[data-history-details-id="${reviewRowId}"]`,
    )
    expect(reopened?.open).toBe(true)
  })

  it('admin subscriptions drop on unmount (no delivery after cleanup)', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    const { cleanup } = mountInto(renderAdmin, { screen: 'overview' })
    await flush()
    expect(
      emitMockAdminEvent('admin:overview', { table: 'teams', eventType: 'UPDATE', new: {} }),
    ).toBe(true)
    cleanup()
    expect(
      emitMockAdminEvent('admin:overview', { table: 'teams', eventType: 'UPDATE', new: {} }),
    ).toBe(false)
    mountInto(renderAdmin, { screen: 'overview' })
    await flush()
    // Remount holds exactly one overview listener.
    expect(
      emitMockAdminEvent('admin:overview', { table: 'teams', eventType: 'UPDATE', new: {} }),
    ).toBe(true)
  })
})
