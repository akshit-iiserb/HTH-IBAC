// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  auth: { getSession: vi.fn(), logout: vi.fn(), onChange: vi.fn() },
  game: { getTeamState: vi.fn(), getSectionContent: vi.fn() },
  isMockMode: () => true,
}))

vi.mock('../lib/api/index.js', () => api)

import { renderSectionIntro } from './section-intro.js'

const SESSION = {
  user: { id: 'team-1', username: 'demo-andromeda', displayName: 'Team Andromeda' },
}

const CONTENT = {
  section: {
    id: 'section-1',
    slug: 'time-place-object',
    title: 'Alpha Section',
    intro_md: 'Read the **guidelines** first.',
    sort_order: 1,
    progression: 'open',
  },
  questions: [],
  map: { image_url: null, width: 1600, height: 1000, points: [], lines: [] },
}

let root

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = '<div id="app"></div>'
  root = document.getElementById('app')
  api.auth.getSession.mockResolvedValue(SESSION)
  api.game.getSectionContent.mockResolvedValue(CONTENT)
})

describe('section intro', () => {
  it('renders the title, guidelines and a Start link into the play route', async () => {
    renderSectionIntro(root, { id: 'section-1' }, { isCurrent: () => true })

    await vi.waitFor(() => expect(root.querySelector('.section-page__title')).not.toBeNull())
    expect(root.querySelector('.section-page__title').textContent).toBe('Alpha Section')
    expect(root.querySelector('.section-page__eyebrow').textContent).toBe('Section 01')
    expect(root.querySelector('.prose strong').textContent).toBe('guidelines')

    const start = [...root.querySelectorAll('a')].find((link) => link.textContent === 'Start')
    expect(start.getAttribute('href')).toBe('/section/section-1/play')
  })

  it('renders the locked state instead of Start', async () => {
    api.game.getSectionContent.mockResolvedValue({
      error: 'locked',
      message: 'This section is locked for your team.',
    })
    renderSectionIntro(root, { id: 'section-2' }, { isCurrent: () => true })

    await vi.waitFor(() => expect(root.querySelector('.state--locked')).not.toBeNull())
    expect(root.textContent).toContain('This section is locked for your team.')
    expect([...root.querySelectorAll('a')].some((link) => link.textContent === 'Start')).toBe(false)
  })

  it('renders the error state and retries', async () => {
    api.game.getSectionContent.mockRejectedValueOnce(new Error('offline'))
    renderSectionIntro(root, { id: 'section-1' }, { isCurrent: () => true })

    await vi.waitFor(() => expect(root.querySelector('.panel--error')).not.toBeNull())
    const retry = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Retry')
    retry.click()

    await vi.waitFor(() => expect(root.querySelector('.section-page__title')).not.toBeNull())
    expect(api.game.getSectionContent).toHaveBeenCalledTimes(2)
  })
})
