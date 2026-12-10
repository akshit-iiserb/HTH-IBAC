// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  auth: { getSession: vi.fn(), logout: vi.fn(), onChange: vi.fn() },
  game: { getTeamState: vi.fn(), getSectionContent: vi.fn() },
  realtime: { subscribeTeam: vi.fn() },
  isMockMode: () => true,
}))

vi.mock('../lib/api/index.js', () => api)

import { renderMenu } from './menu.js'

const SESSION = {
  user: {
    id: 'demo-team-andromeda',
    username: 'demo-andromeda',
    displayName: 'Team Andromeda',
    email: 'demo-andromeda@hth2027.example',
  },
}

const TEAM_STATE = {
  team: { display_name: 'Team Andromeda', username: 'demo-andromeda' },
  sections: [
    {
      id: 'section-1',
      slug: 'time-place-object',
      title: 'Alpha Section',
      sort_order: 1,
      progression: 'open',
      status: 'completed',
      unlocked_at: '2026-12-09T17:00:00.000Z',
      intro_md: 'Intro one.',
    },
    {
      id: 'section-2',
      slug: 'the-wiki-hop',
      title: 'Beta Section',
      sort_order: 2,
      progression: 'sequential',
      status: 'unlocked',
      unlocked_at: '2026-12-09T19:30:00.000Z',
      intro_md: 'Intro two.',
    },
    {
      id: 'section-3',
      slug: 'the-constellation-chase',
      title: 'Gamma Section',
      sort_order: 3,
      progression: 'sequential',
      status: 'locked',
      unlocked_at: null,
      intro_md: null,
    },
  ],
  totals: { solved_count: 4, points: 375 },
  map: { available: true, revealed_points: 3 },
}

let root

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = '<div id="app"></div>'
  root = document.getElementById('app')
  api.game.getTeamState.mockResolvedValue(TEAM_STATE)
})

describe('menu section cards', () => {
  it('shows a loading skeleton first, then three cards in adapter order', async () => {
    renderMenu(root, SESSION)

    expect(root.querySelector('.skeleton')).not.toBeNull()
    await vi.waitFor(() => expect(root.querySelectorAll('.section-card')).toHaveLength(3))

    const cards = [...root.querySelectorAll('.section-card')]
    expect(cards.map((card) => card.dataset.sectionId)).toEqual([
      'section-1',
      'section-2',
      'section-3',
    ])
    expect(root.querySelector('.menu__totals').textContent).toContain('375')
  })

  it('links unlocked and completed cards, and stamps their status', async () => {
    renderMenu(root, SESSION)
    await vi.waitFor(() => expect(root.querySelectorAll('.section-card')).toHaveLength(3))

    const [completed, unlocked] = root.querySelectorAll('.section-card')
    expect(completed.tagName).toBe('A')
    expect(completed.getAttribute('href')).toBe('/section/section-1')
    expect(completed.querySelector('.badge').textContent).toContain('Completed')

    expect(unlocked.tagName).toBe('A')
    expect(unlocked.getAttribute('href')).toBe('/section/section-2')
    expect(unlocked.querySelector('.badge').textContent).toContain('Unlocked')
  })

  it('dims locked cards, makes them non-navigable and explains the unlock rule', async () => {
    renderMenu(root, SESSION)
    await vi.waitFor(() => expect(root.querySelectorAll('.section-card')).toHaveLength(3))

    const locked = root.querySelectorAll('.section-card')[2]
    expect(locked.tagName).toBe('DIV')
    expect(locked.hasAttribute('href')).toBe(false)
    expect(locked.querySelector('a')).toBeNull()
    expect(locked.classList.contains('section-card--locked')).toBe(true)
    expect(locked.querySelector('.badge').textContent).toContain('Locked')
    expect(locked.querySelector('.section-card__note').textContent).toBe(
      'Solve every question in Beta Section to unlock.',
    )
  })

  it('keeps the team identity in the header and lead', async () => {
    renderMenu(root, SESSION, { onLogout: () => {} })
    expect(root.querySelector('.site-header__team').textContent).toBe('Team Andromeda')
    expect(root.querySelector('.menu__lead').textContent).toContain('Team Andromeda')
    await vi.waitFor(() => expect(root.querySelectorAll('.section-card')).toHaveLength(3))
  })

  it('shows the error state and retries the read', async () => {
    api.game.getTeamState.mockRejectedValueOnce(new Error('offline'))
    renderMenu(root, SESSION)

    await vi.waitFor(() => expect(root.querySelector('.panel--error')).not.toBeNull())
    expect(root.textContent).toContain('Could not load your sections')

    const retry = [...root.querySelectorAll('button')].find(
      (button) => button.textContent === 'Retry',
    )
    retry.click()
    await vi.waitFor(() => expect(root.querySelectorAll('.section-card')).toHaveLength(3))
    expect(api.game.getTeamState).toHaveBeenCalledTimes(2)
  })

  it('shows the empty state when the hunt has no sections', async () => {
    api.game.getTeamState.mockResolvedValue({ ...TEAM_STATE, sections: [] })
    renderMenu(root, SESSION)

    await vi.waitFor(() => expect(root.querySelector('.state')).not.toBeNull())
    expect(root.textContent).toContain('No sections yet')
  })
})

describe('menu map overlay', () => {
  const MAP = {
    image_url: '/campus.png',
    width: 1600,
    height: 1000,
    points: [
      { question_id: 'c1', main_question_id: 'm1', x: 18, y: 25, label: 'Library', sort_order: 1 },
    ],
    lines: [],
  }

  it('shows the header map icon when the team has revealed points', async () => {
    renderMenu(root, SESSION)
    await vi.waitFor(() => expect(root.querySelectorAll('.section-card')).toHaveLength(3))

    expect(root.querySelector('.site-header__map')).not.toBeNull()
  })

  it('hides the icon when no point is revealed', async () => {
    api.game.getTeamState.mockResolvedValue({
      ...TEAM_STATE,
      map: { available: false, revealed_points: 0 },
    })
    renderMenu(root, SESSION)
    await vi.waitFor(() => expect(root.querySelectorAll('.section-card')).toHaveLength(3))

    expect(root.querySelector('.site-header__map')).toBeNull()
  })

  it('opens the overlay with the map merged from the unlocked sections', async () => {
    api.game.getSectionContent.mockImplementation(async (id) =>
      id === 'section-2'
        ? { map: MAP }
        : { map: { ...MAP, image_url: null, points: [], lines: [] } },
    )
    renderMenu(root, SESSION)
    await vi.waitFor(() => expect(root.querySelectorAll('.section-card')).toHaveLength(3))

    root.querySelector('.site-header__map').click()

    await vi.waitFor(() => expect(root.querySelector('.map-overlay')).not.toBeNull())
    expect(root.querySelectorAll('.map-point')).toHaveLength(1)
    expect(root.querySelector('.map-point__label').textContent).toBe('Library')
    expect(api.game.getSectionContent).toHaveBeenCalledWith('section-1')
    expect(api.game.getSectionContent).toHaveBeenCalledWith('section-2')
  })
})

describe('menu realtime', () => {
  let handlers
  let unsubscribe
  let cleanup

  async function mountLive() {
    handlers = null
    unsubscribe = vi.fn()
    api.realtime.subscribeTeam.mockImplementation((teamId, next) => {
      handlers = next
      return unsubscribe
    })
    cleanup = renderMenu(root, SESSION)
    await vi.waitFor(() => expect(root.querySelectorAll('.section-card')).toHaveLength(3))
  }

  it('refetches on an unlock hint without a loading flash and keeps focus', async () => {
    await mountLive()
    api.game.getTeamState.mockResolvedValue({
      ...TEAM_STATE,
      sections: TEAM_STATE.sections.map((section) =>
        section.id === 'section-3' ? { ...section, status: 'unlocked' } : section,
      ),
    })

    const locked = root.querySelectorAll('.section-card')[2]
    locked.tabIndex = -1
    locked.focus()
    expect(document.activeElement).toBe(locked)

    handlers.onEvent({ type: 'section_unlock', table: 'section_unlocks' })

    await vi.waitFor(() =>
      expect(root.querySelectorAll('.section-card')[2].tagName).toBe('A'),
    )
    expect(api.game.getTeamState).toHaveBeenCalledTimes(2)
    expect(root.querySelector('.skeleton')).toBeNull()
    expect(document.activeElement.dataset.sectionId).toBe('section-3')
    cleanup()
  })

  it('refetches on a channel error and again after reconnect', async () => {
    await mountLive()

    handlers.onStatus('error')
    await vi.waitFor(() => expect(api.game.getTeamState).toHaveBeenCalledTimes(2))

    handlers.onStatus('connected')
    await vi.waitFor(() => expect(api.game.getTeamState).toHaveBeenCalledTimes(3))
    cleanup()
  })

  it('unsubscribes on cleanup and stops reacting to hints', async () => {
    await mountLive()
    cleanup()
    expect(unsubscribe).toHaveBeenCalledOnce()

    handlers.onEvent({ type: 'progress', table: 'progress' })
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(api.game.getTeamState).toHaveBeenCalledTimes(1)
  })

  it('replaces the subscription on an in-place re-render instead of duplicating it', async () => {
    await mountLive()
    const firstHandlers = handlers
    const firstUnsubscribe = unsubscribe

    renderMenu(root, SESSION)
    await vi.waitFor(() => expect(api.realtime.subscribeTeam).toHaveBeenCalledTimes(2))
    expect(firstUnsubscribe).toHaveBeenCalledOnce()

    firstHandlers.onEvent({ type: 'progress', table: 'progress' })
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(api.game.getTeamState).toHaveBeenCalledTimes(2)
    cleanup()
  })
})
