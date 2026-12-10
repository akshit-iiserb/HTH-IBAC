// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const authMock = vi.hoisted(() => ({
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  getSession: vi.fn(),
  onChange: vi.fn(),
}))

const gameMock = vi.hoisted(() => ({
  getTeamState: vi.fn(),
  getSectionContent: vi.fn(),
}))

vi.mock('./lib/api/index.js', () => ({
  auth: authMock,
  game: gameMock,
  realtime: { subscribeTeam: vi.fn(() => () => {}) },
  isMockMode: () => true,
}))

import { startApp } from './app.js'
import { renderHome } from './sections/home.js'

const SESSION = {
  user: {
    id: 'demo-team-andromeda',
    username: 'demo-andromeda',
    displayName: 'Team Andromeda',
    email: 'demo-andromeda@hth2027.example',
  },
}

function mount() {
  document.body.innerHTML = '<div id="app"></div>'
  history.replaceState({}, '', '/')
  startApp(document.getElementById('app'))
}

beforeEach(() => {
  vi.resetAllMocks()
  authMock.onChange.mockReturnValue(() => {})
  gameMock.getTeamState.mockResolvedValue({
    sections: [],
    totals: { solved_count: 0, points: 0 },
    map: { available: false, revealed_points: 0 },
  })
})

describe('home auth gate', () => {
  it('ignores a stale render context instead of overwriting the screen', () => {
    const root = document.createElement('div')
    root.textContent = 'current screen'

    renderHome(root, undefined, { isCurrent: () => false })

    expect(root.textContent).toBe('current screen')
    expect(authMock.getSession).not.toHaveBeenCalled()
  })

  it('restores a session and renders the menu with the team name', async () => {
    authMock.getSession.mockResolvedValue(SESSION)
    mount()

    await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull())
    expect(document.querySelector('.site-header__team').textContent).toBe('Team Andromeda')
    expect(document.querySelector('.menu__lead').textContent).toContain('Team Andromeda')
    expect(
      [...document.querySelectorAll('button')].some((button) => button.textContent === 'Log out'),
    ).toBe(true)
  })

  it('shows the public landing when there is no session', async () => {
    authMock.getSession.mockResolvedValue(null)
    mount()

    await vi.waitFor(() => expect(document.querySelector('#login-form')).not.toBeNull())
    expect(document.querySelector('.menu')).toBeNull()
  })

  it('logs out and returns to the landing', async () => {
    authMock.getSession.mockResolvedValue(SESSION)
    authMock.logout.mockImplementation(async () => {
      authMock.getSession.mockResolvedValue(null)
    })
    mount()

    await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull())
    const logout = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Log out',
    )
    logout.click()

    await vi.waitFor(() => expect(document.querySelector('#login-form')).not.toBeNull())
    expect(authMock.logout).toHaveBeenCalledOnce()
    expect(document.querySelector('.menu')).toBeNull()
  })
})
