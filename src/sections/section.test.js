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
  return root
}

function question(overrides = {}) {
  return {
    id: 'q-1',
    parent_id: null,
    sort_order: 1,
    title: 'Synthetic Question',
    prompt_md: 'Synthetic prompt text.',
    points: 100,
    max_attempts: 2,
    attempts_used: 0,
    status: 'available',
    pointing_status: 'none',
    review_note: null,
    requires_answer: true,
    has_pointing_task: false,
    pointing_bonus: 0,
    answer_available: true,
    children_total: 0,
    children_solved: 0,
    story_pages: [],
    media: [],
    ...overrides,
  }
}

function sectionObject(overrides = {}) {
  return {
    id: 'sec-alpha',
    slug: 'alpha-fixture',
    title: 'Alpha Section',
    intro_md: 'Read the **guidelines** carefully.',
    sort_order: 1,
    progression: 'open',
    ...overrides,
  }
}

function menuPayload() {
  return {
    team: { display_name: 'Team Test', username: 'team-test' },
    sections: [
      { id: 'sec-alpha', slug: 'alpha-fixture', title: 'Alpha Section', sort_order: 1, progression: 'open', status: 'completed', intro_md: 'Intro alpha.' },
      { id: 'sec-beta', slug: 'beta-fixture', title: 'Beta Section', sort_order: 2, progression: 'sequential', status: 'unlocked', intro_md: 'Intro beta.' },
      { id: 'sec-gamma', slug: 'gamma-fixture', title: 'Gamma Section', sort_order: 3, progression: 'sequential', status: 'locked', intro_md: null },
    ],
    totals: { solved_count: 4, points: 375 },
    map: { available: false, revealed_points: 0 },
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
  apiMocks.game.getTeamState.mockResolvedValue(menuPayload())
  apiMocks.game.submitAnswer.mockResolvedValue({ result: 'solved' })
  apiMocks.game.completeStoryHop.mockResolvedValue({ result: 'solved' })
  apiMocks.game.requestPointing.mockResolvedValue({ result: 'pending' })
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup() } catch { /* already stopped */ }
  }
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('hunt menu (RF07)', () => {
  it('renders skeleton while loading, then cards in payload order', async () => {
    let resolveState
    apiMocks.game.getTeamState.mockImplementation(() => new Promise((r) => { resolveState = r }))
    mountInto(renderMenu)
    expect(document.querySelector('[data-menu-loading]')).not.toBeNull()
    expect(document.querySelector('[data-section-card]')).toBeNull()

    resolveState(menuPayload())
    await flush()

    const cards = [...document.querySelectorAll('[data-section-card]')]
    expect(cards).toHaveLength(3)
    expect(cards[0].textContent).toContain('01')
    expect(cards[0].textContent).toContain('Alpha Section')
    expect(cards[0].textContent).toContain('Completed')
    expect(cards[1].textContent).toContain('Beta Section')
    expect(cards[1].textContent).toContain('Unlocked')
    expect(document.querySelector('[data-menu-totals]').textContent).toContain('4 solves')
    expect(document.querySelector('[data-menu-totals]').textContent).toContain('375 points')
  })

  it('links unlocked/completed cards and keeps locked cards non-links with an unlock explanation', async () => {
    mountInto(renderMenu)
    await flush()

    const completed = document.querySelector('a[data-section-status="completed"]')
    expect(completed?.getAttribute('href')).toBe('/section/sec-alpha')
    expect(completed?.hasAttribute('data-link')).toBe(true)
    const unlocked = document.querySelector('a[data-section-status="unlocked"]')
    expect(unlocked?.getAttribute('href')).toBe('/section/sec-beta')

    const locked = document.querySelector('[data-section-status="locked"]')
    expect(locked.tagName).toBe('ARTICLE')
    expect(locked.querySelector('a')).toBeNull()
    expect(document.querySelector('a[href="/section/sec-gamma"]')).toBeNull()
    expect(locked.textContent).toContain('Locked')
    const explanation = locked.querySelector('[data-unlock-explanation]')
    expect(explanation?.textContent).toContain('Beta Section')
    expect(explanation?.textContent).toMatch(/unlock/i)
  })

  it('renders an empty state when there are no sections', async () => {
    apiMocks.game.getTeamState.mockResolvedValue({
      sections: [],
      totals: { solved_count: 0, points: 0 },
    })
    mountInto(renderMenu)
    await flush()
    expect(document.querySelector('[data-menu-state="empty"]')).not.toBeNull()
    expect(document.querySelector('[data-section-card]')).toBeNull()
  })

  it('renders error + retry and reloads on retry', async () => {
    apiMocks.game.getTeamState
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(menuPayload())
    mountInto(renderMenu)
    await flush()

    expect(document.querySelector('[data-menu-state="error"]')).not.toBeNull()
    document.querySelector('[data-action="retry-menu"]').click()
    await flush()
    expect(apiMocks.game.getTeamState).toHaveBeenCalledTimes(2)
    expect(document.querySelectorAll('[data-section-card]')).toHaveLength(3)
  })

  it('cleanup stops a late load from rendering', async () => {
    let resolveState
    apiMocks.game.getTeamState.mockImplementation(() => new Promise((r) => { resolveState = r }))
    const root = mountInto(renderMenu)
    const cleanup = cleanups[cleanups.length - 1]
    cleanup()
    resolveState(menuPayload())
    await flush()
    expect(root.querySelector('[data-section-card]')).toBeNull()
  })
})

describe('section intro (RF07)', () => {
  it('renders title, markdown guidelines, Start and back-to-menu', async () => {
    const payload = {
      section: sectionObject({
        intro_md: 'Read the **guidelines** carefully.\n\n<script>alert(1)</script>',
      }),
      questions: [
        question({ id: 'q-1', status: 'solved', attempts_used: 1 }),
        question({ id: 'q-2', sort_order: 2, title: 'Second Synthetic', status: 'available' }),
      ],
    }
    apiMocks.game.getSectionContent.mockResolvedValue(payload)
    mountInto(renderSectionIntro, { id: 'sec-alpha' })
    await flush()

    expect(document.querySelector('#main h1')?.textContent).toBe('Alpha Section')
    const guidelines = document.querySelector('[data-intro-guidelines]')
    expect(guidelines.querySelector('strong')?.textContent).toBe('guidelines')
    expect(guidelines.querySelector('script')).toBeNull()
    const start = document.querySelector('a[data-action="start-section"]')
    expect(start?.getAttribute('href')).toBe('/section/sec-alpha/play')
    expect(start?.hasAttribute('data-link')).toBe(true)
    expect(document.querySelector('.section-back-link').textContent).toContain('Back to menu')
    expect(document.querySelector('[data-section-progress-hint]').textContent)
      .toContain('1 of 2 main questions solved')
  })

  it('shows a loading skeleton first', async () => {
    let resolveContent
    apiMocks.game.getSectionContent.mockImplementation(() => new Promise((r) => { resolveContent = r }))
    mountInto(renderSectionIntro, { id: 'sec-alpha' })
    expect(document.querySelector('[data-loading]')).not.toBeNull()
    resolveContent({ section: sectionObject(), questions: [] })
    await flush()
    expect(document.querySelector('[data-loading]')).toBeNull()
    expect(document.querySelector('#main h1')?.textContent).toBe('Alpha Section')
  })

  it('renders locked and not-found states without a Start link', async () => {
    apiMocks.game.getSectionContent.mockResolvedValue({
      error: 'locked',
      message: 'Locked for this fixture team.',
    })
    mountInto(renderSectionIntro, { id: 'sec-gamma' })
    await flush()
    expect(document.querySelector('[data-state="locked"]')).not.toBeNull()
    expect(document.querySelector('#main').textContent).toContain('Locked for this fixture team.')
    expect(document.querySelector('a[data-action="start-section"]')).toBeNull()

    apiMocks.game.getSectionContent.mockResolvedValue({
      error: 'not_found',
      message: 'Section not found.',
    })
    mountInto(renderSectionIntro, { id: 'sec-missing' })
    await flush()
    expect(document.querySelector('[data-state="not_found"]')).not.toBeNull()
    expect(document.querySelector('#login-form')).toBeNull()
  })

  it('renders error + retry and reloads', async () => {
    apiMocks.game.getSectionContent
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ section: sectionObject(), questions: [] })
    mountInto(renderSectionIntro, { id: 'sec-alpha' })
    await flush()
    expect(document.querySelector('[data-state="error"]')).not.toBeNull()
    document.querySelector('[data-action="retry"]').click()
    await flush()
    expect(apiMocks.game.getSectionContent).toHaveBeenCalledTimes(2)
    expect(document.querySelector('#main h1')?.textContent).toBe('Alpha Section')
  })
})

describe('play view: open carousel (RF07)', () => {
  function openPayload() {
    return {
      section: sectionObject({ progression: 'open' }),
      questions: [
        question({
          id: 'q-1',
          title: 'First Card',
          prompt_md: 'First synthetic prompt.',
          status: 'solved',
          attempts_used: 2,
          solution_meta: { when: 'Dawnford', where: 'North Yard' },
          media: [{ id: 'm-1', url: 'https://example.com/a.png', alt: 'Synthetic alt text', sort_order: 1 }],
        }),
        question({
          id: 'q-2',
          sort_order: 2,
          title: 'Second Card',
          prompt_md: 'Second synthetic prompt.',
          status: 'available',
          attempts_used: 1,
        }),
        question({
          id: 'q-3',
          sort_order: 3,
          title: 'Third Card',
          prompt_md: 'Third synthetic prompt.',
          status: 'pending',
          attempts_used: 1,
          review_note: 'Synthetic organizer note.',
        }),
      ],
    }
  }

  it('shows one card at a time with prev/next, dots, attempts and disabled controls', async () => {
    apiMocks.game.getSectionContent.mockResolvedValue(openPayload())
    mountInto(renderSectionPlay, { id: 'sec-alpha' })
    await flush()

    // Starts on the first available/pending card.
    let cards = document.querySelectorAll('[data-question-card]')
    expect(cards).toHaveLength(1)
    expect(document.querySelector('[data-question-card]')?.getAttribute('data-question-id')).toBe('q-2')
    expect(document.querySelector('[data-question-card]').textContent).toContain('Second synthetic prompt.')
    expect(document.querySelector('[data-attempts-meter]').getAttribute('aria-label')).toBe('1 of 2 attempts used')
    expect(document.querySelector('[data-attempts-meter]').textContent).toContain('1 attempt left')

    // No solution summary on an unsolved card.
    expect(document.querySelector('[data-solution-meta]')).toBeNull()

    // Disabled answer controls + next-stage note, and clicking them mutates nothing.
    const input = document.querySelector('[data-answer-input]')
    const solve = document.querySelector('[data-action="solve-answer"]')
    expect(input.disabled).toBe(true)
    expect(solve.disabled).toBe(true)
    expect(document.querySelector('[data-next-stage-note]').textContent)
      .toContain('Answers open in the next stage.')
    solve.click()
    input.closest('form')?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
    expect(apiMocks.game.submitAnswer).not.toHaveBeenCalled()
    expect(apiMocks.game.completeStoryHop).not.toHaveBeenCalled()
    expect(apiMocks.game.requestPointing).not.toHaveBeenCalled()

    // Progress strip: one segment per main question.
    expect(document.querySelectorAll('[data-progress-segment]')).toHaveLength(3)
    expect(document.querySelector('[data-progress-text]').textContent).toContain('1 of 3 solved')
    expect(document.querySelector('[data-map-slot]')?.hasAttribute('hidden')).toBe(true)

    // Prev goes to the solved card, which gains the solution summary + media alt.
    document.querySelector('[data-carousel-prev]').click()
    await flush()
    expect(document.querySelector('[data-question-card]')?.getAttribute('data-question-id')).toBe('q-1')
    expect(document.querySelector('[data-carousel-prev]').disabled).toBe(true)
    expect(document.querySelector('[data-solution-meta]').textContent).toContain('Dawnford')
    expect(document.querySelector('[data-solution-meta]').textContent).toContain('North Yard')
    expect(document.querySelector('[data-question-card] img')?.getAttribute('alt')).toBe('Synthetic alt text')

    // Dots jump; the pending card shows its review note.
    const dots = document.querySelectorAll('[data-carousel-dot]')
    expect(dots).toHaveLength(3)
    dots[2].click()
    await flush()
    expect(document.querySelector('[data-question-card]')?.getAttribute('data-question-id')).toBe('q-3')
    expect(dots[2].getAttribute('aria-current')).toBe('true')
    expect(dots[0].hasAttribute('aria-current')).toBe(false)
    expect(document.querySelector('[data-review-note]').textContent).toContain('Synthetic organizer note.')
    expect(document.querySelector('[data-carousel-next]').disabled).toBe(true)
    expect(document.querySelector('[data-carousel-counter]').textContent).toContain('3 / 3')

    expect(apiMocks.game.submitAnswer).not.toHaveBeenCalled()
  })
})

describe('play view: sequential hop viewer (RF07)', () => {
  function hopPayload(currentOverrides = {}) {
    return {
      section: sectionObject({ progression: 'sequential', id: 'sec-beta', title: 'Beta Section' }),
      questions: [
        question({
          id: 'hop-1',
          title: 'Hop Alpha',
          prompt_md: 'Hop alpha prompt.',
          status: 'solved',
          attempts_used: 1,
          story_pages: [{ id: 'sp-1', sort_order: 1, title: 'Opening Page', body_md: 'Opening story text.', media: [] }],
        }),
        question({
          id: 'hop-2',
          sort_order: 2,
          title: 'Hop Beta',
          prompt_md: 'Hop beta prompt.',
          status: 'available',
          attempts_used: 1,
          ...currentOverrides,
        }),
      ],
    }
  }

  it('renders breadcrumb, collapsible solved hop and the current card', async () => {
    apiMocks.game.getSectionContent.mockResolvedValue(hopPayload())
    mountInto(renderSectionPlay, { id: 'sec-beta' })
    await flush()

    const crumbs = document.querySelectorAll('[data-breadcrumb-item]')
    expect(crumbs).toHaveLength(2)
    expect(crumbs[1].hasAttribute('aria-current')).toBe(true)
    expect(document.querySelector('[data-breadcrumb]').textContent).toContain('/')

    const solved = document.querySelector('[data-solved-hop]')
    expect(solved).not.toBeNull()
    expect(solved.hasAttribute('open')).toBe(false)
    expect(solved.textContent).toContain('Opening story text.')
    expect(solved.textContent).toContain('Hop alpha prompt.')
    expect(solved.textContent).toContain('Solved')

    const active = document.querySelectorAll('[data-active-question]')
    expect(active).toHaveLength(1)
    expect(active[0].getAttribute('data-question-id')).toBe('hop-2')
    expect(active[0].textContent).toContain('Hop beta prompt.')
    expect(document.querySelector('[data-next-hop-hint]').textContent).toMatch(/next one/i)

    const solve = document.querySelector('[data-action="solve-answer"]')
    expect(solve.disabled).toBe(true)
    solve.click()
    expect(apiMocks.game.submitAnswer).not.toHaveBeenCalled()
  })

  it('renders a disabled Continue for a no-answer hop instead of SOLVE', async () => {
    apiMocks.game.getSectionContent.mockResolvedValue(hopPayload({
      requires_answer: false,
      prompt_md: 'Rest stop prompt.',
    }))
    mountInto(renderSectionPlay, { id: 'sec-beta' })
    await flush()

    const cont = document.querySelector('[data-action="continue-hop"]')
    expect(cont).not.toBeNull()
    expect(cont.disabled).toBe(true)
    expect(cont.textContent).toContain('CONTINUE')
    expect(document.querySelector('[data-action="solve-answer"]')).toBeNull()
    cont.click()
    expect(apiMocks.game.completeStoryHop).not.toHaveBeenCalled()
    expect(apiMocks.game.submitAnswer).not.toHaveBeenCalled()
  })
})

describe('play view: sequential chapter sequence (RF07)', () => {
  function sequencePayload(mainOverrides = {}, childrenStatus = ['solved', 'available']) {
    return {
      section: sectionObject({ progression: 'sequential', id: 'sec-gamma', title: 'Gamma Section' }),
      questions: [
        question({
          id: 'main-1',
          title: 'Main Chapter One',
          prompt_md: 'Name the shape once the stops are done.',
          status: 'available',
          max_attempts: null,
          children_total: 2,
          children_solved: childrenStatus.filter((s) => s === 'solved').length,
          answer_available: false,
          story_pages: [{ id: 'sp-main', sort_order: 1, title: 'Chapter Page', body_md: 'Chapter story text.', media: [] }],
          ...mainOverrides,
        }),
        question({
          id: 'child-1',
          parent_id: 'main-1',
          sort_order: 1,
          title: 'Stop Alpha',
          prompt_md: 'Alpha stop prompt.',
          status: childrenStatus[0],
          max_attempts: null,
        }),
        question({
          id: 'child-2',
          parent_id: 'main-1',
          sort_order: 2,
          title: 'Stop Beta',
          prompt_md: 'Beta stop prompt.',
          status: childrenStatus[1],
          max_attempts: null,
        }),
      ],
    }
  }

  it('shows one active sub-question, solved stops, and no main answer while gated', async () => {
    apiMocks.game.getSectionContent.mockResolvedValue(sequencePayload())
    mountInto(renderSectionPlay, { id: 'sec-gamma' })
    await flush()

    expect(document.querySelector('[data-main-question]')?.getAttribute('data-question-id')).toBe('main-1')
    expect(document.querySelector('[data-main-question]').textContent).toContain('Chapter story text.')

    const active = document.querySelectorAll('[data-active-question]')
    expect(active).toHaveLength(1)
    expect(active[0].getAttribute('data-question-id')).toBe('child-2')
    expect(active[0].textContent).toContain('Beta stop prompt.')
    expect(active[0].textContent).toContain('Unlimited attempts')

    expect(document.querySelector('[data-solved-stops]').textContent).toContain('Stop Alpha')
    expect(document.querySelector('[data-children-progress]').textContent).toContain('1 of 2 stops solved')

    expect(document.querySelector('[data-main-answer-locked]')).not.toBeNull()
    expect(document.querySelector('[data-answer-input][data-question-id="main-1"]')).toBeNull()
    expect(document.querySelector('[data-action="solve-answer"][data-question-id="main-1"]')).toBeNull()
    // The child's own (disabled) control is present.
    expect(document.querySelector('[data-action="solve-answer"][data-question-id="child-2"]')?.disabled).toBe(true)

    document.querySelector('[data-action="solve-answer"][data-question-id="child-2"]').click()
    expect(apiMocks.game.submitAnswer).not.toHaveBeenCalled()
  })

  it('shows the main answer area only when answer_available, and the solution only with solution_meta', async () => {
    apiMocks.game.getSectionContent.mockResolvedValue(sequencePayload(
      { answer_available: true },
      ['solved', 'solved'],
    ))
    mountInto(renderSectionPlay, { id: 'sec-gamma' })
    await flush()

    expect(document.querySelectorAll('[data-active-question]')).toHaveLength(0)
    expect(document.querySelector('[data-main-answer-locked]')).toBeNull()
    const mainSolve = document.querySelector('[data-action="solve-answer"][data-question-id="main-1"]')
    expect(mainSolve).not.toBeNull()
    expect(mainSolve.disabled).toBe(true)
    expect(document.querySelector('[data-solution-meta]')).toBeNull()

    // Solved main with solution_meta surfaces the summary.
    apiMocks.game.getSectionContent.mockResolvedValue(sequencePayload(
      {
        answer_available: true,
        status: 'solved',
        solution_meta: { shape: 'Synthetic Shape' },
      },
      ['solved', 'solved'],
    ))
    mountInto(renderSectionPlay, { id: 'sec-gamma' })
    await flush()
    expect(document.querySelector('[data-solution-meta]').textContent).toContain('Synthetic Shape')
  })
})

describe('play view states (RF07)', () => {
  it('renders locked, empty and error+retry states', async () => {
    apiMocks.game.getSectionContent.mockResolvedValue({
      error: 'locked',
      message: 'Locked for this fixture team.',
    })
    mountInto(renderSectionPlay, { id: 'sec-gamma' })
    await flush()
    expect(document.querySelector('[data-state="locked"]')).not.toBeNull()
    expect(document.querySelector('[data-question-card]')).toBeNull()

    apiMocks.game.getSectionContent.mockResolvedValue({
      section: sectionObject({ progression: 'open' }),
      questions: [],
    })
    const emptyRoot = mountInto(renderSectionPlay, { id: 'sec-alpha' })
    await flush()
    expect(emptyRoot.querySelector('[data-state="empty"]')).not.toBeNull()
    expect(emptyRoot.querySelector('#main h1')?.textContent).toBe('Alpha Section')

    apiMocks.game.getSectionContent
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({
        section: sectionObject({ progression: 'open' }),
        questions: [question({ id: 'q-9', title: 'Recovered Card' })],
      })
    mountInto(renderSectionPlay, { id: 'sec-alpha' })
    await flush()
    expect(document.querySelector('[data-state="error"]')).not.toBeNull()
    document.querySelector('[data-action="retry"]').click()
    await flush()
    expect(document.querySelector('[data-question-card]')?.textContent).toContain('Recovered Card')
  })
})
