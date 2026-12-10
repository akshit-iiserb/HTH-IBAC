// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiMocks = vi.hoisted(() => ({
  auth: {
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    getSession: vi.fn(),
    onChange: vi.fn(() => () => {}),
  },
  game: {
    getTeamState: vi.fn(),
    getSectionContent: vi.fn(),
    submitAnswer: vi.fn(),
    completeStoryHop: vi.fn(),
    requestPointing: vi.fn(),
  },
}))

vi.mock('../lib/api/index.js', () => ({ auth: apiMocks.auth, game: apiMocks.game }))

import { renderHome } from './home.js'
import { renderMenu } from './menu.js'
import { renderSectionIntro, renderSectionPlay } from './section.js'

const cleanups = []

const SESSION = {
  user: { id: 'team-test', username: 'team-test', displayName: 'Team Test', email: 'team-test@example.test' },
}

async function flush() {
  for (let i = 0; i < 16; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < 16; i++) await Promise.resolve()
}

function mountInto(render, ...args) {
  const root = document.createElement('div')
  document.body.append(root)
  const cleanup = render(root, ...args)
  if (typeof cleanup === 'function') cleanups.push(cleanup)
  return { root, cleanup }
}

function pressEscape() {
  document.dispatchEvent(new window.KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
  }))
}

function mapButton() {
  return document.querySelector('[data-map-button]')
}

function mapSlot() {
  return document.querySelector('[data-map-slot]')
}

function question(overrides = {}) {
  return {
    id: 'q-main-1',
    parent_id: null,
    sort_order: 1,
    title: 'The Hunter',
    prompt_md: 'Name the constellation.',
    points: 150,
    max_attempts: null,
    attempts_used: 0,
    status: 'available',
    pointing_status: 'none',
    review_note: null,
    requires_answer: true,
    has_pointing_task: false,
    pointing_bonus: 0,
    answer_available: false,
    children_total: 2,
    children_solved: 0,
    story_pages: [],
    media: [],
    ...overrides,
  }
}

function s3Payload({ points = [], mainStatus = 'available' } = {}) {
  const child = (n) => question({
    id: `child-${n}`,
    parent_id: 'q-main-1',
    sort_order: n,
    title: `Stop ${n}`,
    points: 20,
    answer_available: true,
    children_total: 0,
    children_solved: 0,
  })
  return {
    section: {
      id: 'sec-s3',
      slug: 'constellation-chase',
      title: 'The Constellation Chase',
      intro_md: 'Solve the stops.',
      sort_order: 3,
      progression: 'sequential',
    },
    questions: [
      question({ status: mainStatus, children_solved: points.length }),
      child(1),
      child(2),
    ],
    map: {
      image_url: '/map-placeholder.svg',
      width: 1600,
      height: 1000,
      points,
      lines: points.length >= 2
        ? [{
          main_question_id: 'q-main-1',
          label: 'The Hunter',
          segments: [{ x1: points[0].x, y1: points[0].y, x2: points[1].x, y2: points[1].y }],
        }]
        : [],
    },
  }
}

const TWO_POINTS = [
  { question_id: 'child-1', main_question_id: 'q-main-1', x: 18, y: 25, label: 'Library', sort_order: 1 },
  { question_id: 'child-2', main_question_id: 'q-main-1', x: 24, y: 34, label: 'Student Union', sort_order: 2 },
]

function teamStatePayload({ available = false, sections } = {}) {
  return {
    team: { display_name: 'Team Test', username: 'team-test' },
    sections: sections ?? [
      { id: 'sec-s1', title: 'Time, Place, Object', sort_order: 1, status: 'completed' },
      { id: 'sec-s3', title: 'The Constellation Chase', sort_order: 3, status: 'unlocked' },
      { id: 'sec-locked', title: 'Locked Section', sort_order: 4, status: 'locked' },
    ],
    totals: { solved_count: 2, points: 100 },
    map: { available, revealed_points: available ? 2 : 0 },
  }
}

beforeEach(() => {
  document.body.innerHTML = ''
  window.localStorage.clear()
  for (const mock of Object.values(apiMocks.auth)) mock.mockReset?.()
  for (const mock of Object.values(apiMocks.game)) mock.mockReset?.()
  apiMocks.auth.getSession.mockResolvedValue(SESSION)
  apiMocks.auth.logout.mockResolvedValue(undefined)
  apiMocks.auth.onChange.mockImplementation(() => () => {})
  apiMocks.game.getTeamState.mockResolvedValue(teamStatePayload())
  apiMocks.game.getSectionContent.mockResolvedValue(s3Payload({ points: [] }))
  apiMocks.game.submitAnswer.mockResolvedValue({ result: 'solved' })
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = vi.fn(() => ({
      matches: false, media: '', onchange: null,
      addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
  }
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup() } catch { /* already stopped */ }
  }
  document.body.innerHTML = ''
  document.body.classList.remove('has-overlay')
  vi.restoreAllMocks()
})

describe('section play/intro map wiring (RF10)', () => {
  it('always shows the header map button, even with no points yet', async () => {
    apiMocks.game.getSectionContent.mockResolvedValue(s3Payload({ points: [] }))
    mountInto(renderSectionPlay, { id: 'sec-s3' })
    await flush()

    expect(mapSlot()).not.toBeNull()
    expect(mapSlot().hasAttribute('hidden')).toBe(false)
    expect(mapButton()).not.toBeNull()
    expect(document.querySelector('[data-map-overlay]').hidden).toBe(true)
  })

  it('shows the button with points, opens via the icon with focus in the dialog, Escape restores focus', async () => {
    apiMocks.game.getSectionContent.mockResolvedValue(s3Payload({ points: TWO_POINTS }))
    mountInto(renderSectionPlay, { id: 'sec-s3' })
    await flush()

    expect(mapSlot().hasAttribute('hidden')).toBe(false)
    const button = mapButton()
    button.focus()
    button.click()
    await flush()

    const overlay = document.querySelector('[data-map-overlay]')
    expect(overlay.hidden).toBe(false)
    expect(overlay.querySelector('[role="dialog"]')).not.toBeNull()
    expect(overlay.sheet?.contains(document.activeElement) ?? overlay.contains(document.activeElement)).toBe(true)
    expect([...overlay.querySelectorAll('.map-legend__name')].map((n) => n.textContent)).toEqual(['Library', 'Student Union'])
    expect(overlay.querySelectorAll('.map-line--over')).toHaveLength(1)
    // Legend title comes from the payload main question, even though the
    // point list itself carries no title.
    expect(overlay.querySelector('.map-legend__group-title').textContent).toContain('The Hunter')

    pressEscape()
    await flush()
    expect(overlay.hidden).toBe(true)
    expect(document.activeElement).toBe(button)
  })

  it('intro shell wires the same header slot when the header is present', async () => {
    apiMocks.game.getSectionContent.mockResolvedValue(s3Payload({ points: TWO_POINTS }))
    mountInto(renderSectionIntro, { id: 'sec-s3' })
    await flush()

    expect(mapSlot().hasAttribute('hidden')).toBe(false)
    mapButton().click()
    await flush()
    const overlay = document.querySelector('[data-map-overlay]')
    expect(overlay.hidden).toBe(false)
    expect(overlay.querySelector('[data-map-legend]')).not.toBeNull()
    pressEscape()
  })

  it('refetchSection refreshes an open overlay and toggles the icon', async () => {
    apiMocks.game.getSectionContent.mockResolvedValue(s3Payload({ points: [TWO_POINTS[0]] }))
    const { cleanup } = mountInto(renderSectionPlay, { id: 'sec-s3' })
    await flush()
    expect(mapSlot().hasAttribute('hidden')).toBe(false)

    mapButton().click()
    await flush()
    const overlay = document.querySelector('[data-map-overlay]')
    expect(overlay.hidden).toBe(false)
    expect(overlay.querySelectorAll('.map-point')).toHaveLength(1)
    expect(overlay.querySelector('[data-map-summary]').textContent).toBe('1 LOCATION REVEALED.')

    // Second stop solved elsewhere (RF12-style refetch): the open overlay
    // updates in place, focus stays trapped, and the line appears.
    apiMocks.game.getSectionContent.mockResolvedValue(s3Payload({ points: TWO_POINTS }))
    await cleanup.refetchSection()
    await flush()
    expect(overlay.hidden).toBe(false)
    expect(overlay.querySelectorAll('.map-point')).toHaveLength(2)
    expect(overlay.querySelectorAll('.map-line--over')).toHaveLength(1)
    expect(overlay.contains(document.activeElement)).toBe(true)

    // Points gone (reset by an organizer): icon stays, overlay empties.
    apiMocks.game.getSectionContent.mockResolvedValue(s3Payload({ points: [] }))
    await cleanup.refetchSection()
    await flush()
    expect(mapSlot().hasAttribute('hidden')).toBe(false)
    expect(overlay.querySelector('[data-map-empty]')).not.toBeNull()

    pressEscape()
    await flush()
    expect(overlay.hidden).toBe(true)
  })

  it('cleanup destroys the overlay and removes its scroll lock', async () => {
    apiMocks.game.getSectionContent.mockResolvedValue(s3Payload({ points: TWO_POINTS }))
    const { root, cleanup } = mountInto(renderSectionPlay, { id: 'sec-s3' })
    await flush()
    mapButton().click()
    await flush()
    expect(document.body.classList.contains('has-overlay')).toBe(true)

    cleanup()
    expect(document.querySelector('[data-map-overlay]')).toBeNull()
    expect(root.querySelector('[data-map-overlay]')).toBeNull()
    expect(document.body.classList.contains('has-overlay')).toBe(false)
    expect(() => pressEscape()).not.toThrow()
  })

  it('marks complete when every main question in the play payload is solved', async () => {
    apiMocks.game.getSectionContent.mockResolvedValue(
      s3Payload({ points: TWO_POINTS, mainStatus: 'solved' }),
    )
    mountInto(renderSectionPlay, { id: 'sec-s3' })
    await flush()
    mapButton().click()
    await flush()
    const overlay = document.querySelector('[data-map-overlay]')
    expect(overlay.querySelector('[data-map-complete]')?.textContent).toContain('Complete')
  })
})

describe('menu / home map wiring (RF10)', () => {
  it('menu reports availability to its host and openMap merges unlocked sections only', async () => {
    apiMocks.game.getTeamState.mockResolvedValue(teamStatePayload({ available: true }))
    apiMocks.game.getSectionContent.mockImplementation(async (sectionId) => {
      if (sectionId === 'sec-s3') return s3Payload({ points: TWO_POINTS })
      return {
        section: { id: sectionId, title: sectionId, sort_order: 1, progression: 'open' },
        questions: [],
        map: { image_url: '/map-placeholder.svg', width: 1600, height: 1000, points: [], lines: [] },
      }
    })

    const onMapAvailableChange = vi.fn()
    const { containerRoot } = (() => {
      const root = document.createElement('div')
      document.body.append(root)
      const cleanup = renderMenu(root, { onMapAvailableChange })
      cleanups.push(cleanup)
      return { containerRoot: root }
    })()
    await flush()

    expect(onMapAvailableChange).toHaveBeenCalled()
    const lastCall = onMapAvailableChange.mock.calls.at(-1)[0]
    expect(lastCall.available).toBe(true)
    expect(typeof lastCall.openMap).toBe('function')

    await lastCall.openMap()
    await flush()

    expect(apiMocks.game.getSectionContent).toHaveBeenCalledWith('sec-s1')
    expect(apiMocks.game.getSectionContent).toHaveBeenCalledWith('sec-s3')
    expect(apiMocks.game.getSectionContent).not.toHaveBeenCalledWith('sec-locked')

    const overlay = containerRoot.querySelector('[data-map-overlay]')
    expect(overlay).not.toBeNull()
    expect(overlay.hidden).toBe(false)
    expect([...overlay.querySelectorAll('.map-legend__name')].map((n) => n.textContent)).toEqual(['Library', 'Student Union'])
    pressEscape()
    await flush()
    expect(overlay.hidden).toBe(true)
  })

  it('home shell reveals the header map button only when teamState.map.available', async () => {
    apiMocks.game.getTeamState.mockResolvedValue(teamStatePayload({ available: true }))
    apiMocks.game.getSectionContent.mockImplementation(async (sectionId) => {
      if (sectionId === 'sec-s3') return s3Payload({ points: TWO_POINTS })
      return {
        section: { id: sectionId, title: sectionId, sort_order: 1, progression: 'open' },
        questions: [],
        map: { image_url: '/map-placeholder.svg', width: 1600, height: 1000, points: [], lines: [] },
      }
    })

    mountInto(renderHome)
    await flush()

    expect(document.querySelector('[data-home-menu]')).not.toBeNull()
    expect(mapSlot()).not.toBeNull()
    expect(mapSlot().hasAttribute('hidden')).toBe(false)

    const button = mapButton()
    button.focus()
    button.click()
    await flush()

    const overlay = document.querySelector('[data-map-overlay]')
    expect(overlay).not.toBeNull()
    expect(overlay.hidden).toBe(false)
    expect([...overlay.querySelectorAll('.map-legend__name')].map((n) => n.textContent)).toEqual(['Library', 'Student Union'])
    expect(apiMocks.game.getSectionContent).not.toHaveBeenCalledWith('sec-locked')

    pressEscape()
    await flush()
    expect(overlay.hidden).toBe(true)
    expect(document.activeElement).toBe(button)
  })

  it('home shell always shows the header map slot, even without revealed points', async () => {
    apiMocks.game.getTeamState.mockResolvedValue(teamStatePayload({ available: false }))
    mountInto(renderHome)
    await flush()
    expect(mapSlot()).not.toBeNull()
    expect(mapSlot().hasAttribute('hidden')).toBe(false)
    expect(document.querySelector('[data-map-overlay]')).toBeNull()
  })

  it('silent menu refetch keeps the header button visible when points go away', async () => {
    apiMocks.game.getTeamState.mockResolvedValue(teamStatePayload({ available: true }))
    const { root } = mountInto(renderHome)
    await flush()
    expect(mapSlot().hasAttribute('hidden')).toBe(false)

    apiMocks.game.getTeamState.mockResolvedValue(teamStatePayload({ available: false }))
    const menuSlot = root.querySelector('[data-menu-slot]')
    await menuSlot.refetchMenuSilent()
    await flush()
    expect(mapSlot().hasAttribute('hidden')).toBe(false)
  })
})
