// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  auth: { getSession: vi.fn(), logout: vi.fn(), onChange: vi.fn() },
  game: {
    getTeamState: vi.fn(),
    getSectionContent: vi.fn(),
    submitAnswer: vi.fn(),
    completeStoryHop: vi.fn(),
    requestPointing: vi.fn(),
  },
  realtime: { subscribeTeam: vi.fn() },
  isMockMode: () => true,
}))

vi.mock('./lib/api/index.js', () => api)

import { navigate, startApp } from './app.js'

const SESSION = {
  user: {
    id: 'demo-team-andromeda',
    username: 'demo-andromeda',
    displayName: 'Team Andromeda',
  },
}

const SECTION = {
  section: { id: 's1', title: 'Section one', progression: 'open', sort_order: 1 },
  questions: [],
  map: { image_url: null, width: 1600, height: 1000, points: [], lines: [] },
}

let unsubscribes

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = '<div id="app"></div>'
  history.replaceState({}, '', '/')

  api.auth.getSession.mockResolvedValue(SESSION)
  api.auth.onChange.mockReturnValue(() => {})
  api.game.getTeamState.mockResolvedValue({
    sections: [],
    totals: { solved_count: 0, points: 0 },
    map: { available: false, revealed_points: 0 },
  })
  api.game.getSectionContent.mockResolvedValue(SECTION)

  unsubscribes = []
  api.realtime.subscribeTeam.mockImplementation(() => {
    const off = vi.fn()
    unsubscribes.push(off)
    return off
  })

  startApp(document.getElementById('app'))
})

describe('realtime across navigation', () => {
  it('unsubscribes the old screen and never stacks a second subscription', async () => {
    await vi.waitFor(() => expect(api.realtime.subscribeTeam).toHaveBeenCalledTimes(1))

    navigate('/section/s1/play')
    await vi.waitFor(() => expect(api.realtime.subscribeTeam).toHaveBeenCalledTimes(2))
    expect(unsubscribes[0]).toHaveBeenCalledOnce()

    navigate('/')
    await vi.waitFor(() => expect(api.realtime.subscribeTeam).toHaveBeenCalledTimes(3))
    expect(unsubscribes[1]).toHaveBeenCalledOnce()

    navigate('/section/s1/play')
    await vi.waitFor(() => expect(api.realtime.subscribeTeam).toHaveBeenCalledTimes(4))
    expect(unsubscribes[2]).toHaveBeenCalledOnce()
    // Only the current screen is live.
    expect(unsubscribes[3]).not.toHaveBeenCalled()
  })
})
