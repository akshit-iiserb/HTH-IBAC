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

vi.mock('../lib/api/index.js', () => api)

import { renderPlay, sectionKind } from './play.js'

const SESSION = {
  user: {
    id: 'demo-team-andromeda',
    username: 'demo-andromeda',
    displayName: 'Team Andromeda',
  },
}

function question(overrides = {}) {
  return {
    id: 'q1',
    parent_id: null,
    sort_order: 1,
    title: 'Question one',
    prompt_md: 'Prompt one?',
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

function content(progression, questions, overrides = {}) {
  return {
    section: {
      id: 'section-1',
      slug: 'a-section',
      title: 'A Section',
      intro_md: 'Section guidelines.',
      sort_order: 1,
      progression,
      ...overrides,
    },
    questions,
    map: { image_url: null, width: 1600, height: 1000, points: [], lines: [] },
  }
}

function rpcResult(overrides = {}) {
  return {
    result: 'wrong',
    attempts_left: 1,
    points_awarded: 0,
    message: 'Not quite - try again.',
    review_note: null,
    ...overrides,
  }
}

let root

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = '<div id="app"></div>'
  root = document.getElementById('app')
  api.auth.getSession.mockResolvedValue(SESSION)
  api.game.getTeamState.mockResolvedValue({ sections: [] })
})

async function mount() {
  renderPlay(root, { id: 'section-1' }, { isCurrent: () => true })
  await vi.waitFor(() => expect(root.querySelector('.play-page')).not.toBeNull())
}

async function waitForCard() {
  await vi.waitFor(() => expect(root.querySelector('.question-card')).not.toBeNull())
}

function submitAnswer(value, form = root.querySelector('.answer-form')) {
  form.querySelector('input').value = value
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}

describe('sectionKind', () => {
  it('infers the layout from the payload, not from a slug', () => {
    expect(sectionKind(content('open', []))).toBe('carousel')
    expect(sectionKind(content('sequential', [question()]))).toBe('hops')
    expect(sectionKind(content('sequential', [question({ children_total: 5 })]))).toBe(
      'sequence',
    )
    expect(sectionKind(content('sequential', [question({ parent_id: 'main' })]))).toBe(
      'sequence',
    )
  })
})

describe('S1 riddle carousel', () => {
  beforeEach(() => {
    api.game.getSectionContent.mockResolvedValue(
      content('open', [
        question({ id: 'q1', title: 'Riddle one', attempts_used: 1 }),
        question({ id: 'q2', title: 'Riddle two' }),
        question({ id: 'q3', title: 'Riddle three' }),
      ]),
    )
  })

  it('shows one card at a time with prev/next and dots', async () => {
    await mount()
    await vi.waitFor(() => expect(root.querySelector('.carousel')).not.toBeNull())

    const cards = () => root.querySelectorAll('.question-card')
    expect(cards()).toHaveLength(1)
    expect(cards()[0].querySelector('.question-card__title').textContent).toBe('Riddle one')
    expect(root.querySelector('.carousel__counter').textContent).toBe('Riddle 1 of 3')

    const [previous, next] = root.querySelectorAll('.carousel__arrow')
    expect(previous.disabled).toBe(true)
    expect(next.disabled).toBe(false)

    next.click()
    expect(cards()[0].querySelector('.question-card__title').textContent).toBe('Riddle two')
    expect(root.querySelector('.carousel__counter').textContent).toBe('Riddle 2 of 3')

    const dots = root.querySelectorAll('.carousel__dot')
    expect(dots).toHaveLength(3)
    expect(dots[1].getAttribute('aria-current')).toBe('true')
    expect(dots[0].hasAttribute('aria-current')).toBe(false)

    dots[2].click()
    expect(root.querySelector('.carousel__counter').textContent).toBe('Riddle 3 of 3')
    expect(root.querySelectorAll('.carousel__arrow')[1].disabled).toBe(true)
  })

  it('renders a labelled answer form and the attempts meter', async () => {
    await mount()
    await vi.waitFor(() => expect(root.querySelector('.carousel')).not.toBeNull())

    const field = root.querySelector('.field')
    expect(field).not.toBeNull()
    expect(field.querySelector('label')).not.toBeNull()
    expect(field.querySelector('input').disabled).toBe(false)
    expect([...root.querySelectorAll('button')].find((b) => b.textContent === 'Solve').disabled).toBe(
      false,
    )
    expect(root.querySelector('.attempt-meter__text').textContent).toBe('1 attempt left')
  })

  it('keeps the current riddle across a refetch after a submission', async () => {
    const first = content('open', [
      question({ id: 'q1', title: 'Riddle one' }),
      question({ id: 'q2', title: 'Riddle two' }),
      question({ id: 'q3', title: 'Riddle three' }),
    ])
    const second = content('open', [
      question({ id: 'q1', title: 'Riddle one' }),
      question({ id: 'q2', title: 'Riddle two', status: 'pending', attempts_used: 1 }),
      question({ id: 'q3', title: 'Riddle three' }),
    ])
    api.game.getSectionContent.mockResolvedValueOnce(first).mockResolvedValue(second)
    api.game.submitAnswer.mockResolvedValue(rpcResult({ result: 'pending', attempts_left: 1 }))

    await mount()
    await vi.waitFor(() => expect(root.querySelector('.carousel')).not.toBeNull())
    root.querySelectorAll('.carousel__arrow')[1].click()
    expect(root.querySelector('.carousel__counter').textContent).toBe('Riddle 2 of 3')

    submitAnswer('a guess')

    await vi.waitFor(() => expect(root.querySelector('.question-card--pending')).not.toBeNull())
    expect(root.querySelector('.carousel__counter').textContent).toBe('Riddle 2 of 3')
  })
})

describe('S1 pending flow', () => {
  const available = question({ id: 'q1', title: 'Riddle one' })
  const pending = question({ id: 'q1', title: 'Riddle one', status: 'pending', attempts_used: 1 })
  const rejected = question({
    id: 'q1',
    title: 'Riddle one',
    attempts_used: 1,
    review_note: 'Use the number of minutes.',
  })
  const pendingAgain = question({
    id: 'q1',
    title: 'Riddle one',
    status: 'pending',
    attempts_used: 2,
  })
  const failed = question({
    id: 'q1',
    title: 'Riddle one',
    status: 'failed',
    attempts_used: 2,
    review_note: 'Still not it.',
  })

  it('goes pending, shows the rejection note, then locks after the second attempt', async () => {
    api.game.getSectionContent
      .mockResolvedValueOnce(content('open', [available]))
      .mockResolvedValueOnce(content('open', [pending]))
      .mockResolvedValueOnce(content('open', [rejected]))
      .mockResolvedValueOnce(content('open', [pendingAgain]))
      .mockResolvedValueOnce(content('open', [failed]))
    api.game.submitAnswer.mockResolvedValue(
      rpcResult({ result: 'pending', attempts_left: 0 }),
    )

    await mount()
    await waitForCard()

    submitAnswer('wrong')

    await vi.waitFor(() => expect(root.querySelector('.question-card--pending')).not.toBeNull())
    expect(api.game.submitAnswer).toHaveBeenCalledWith('q1', 'wrong')
    expect(root.querySelector('.field__input').disabled).toBe(true)
    expect(root.querySelector('.field__input').placeholder).toBe('Awaiting organizer review')
    expect(root.querySelector('.question-card__feedback').textContent).toContain(
      'An organizer is checking your answer.',
    )
    expect(root.querySelector('.answer-form')).toBeNull()

    // An organizer rejected it: the note is shown and one attempt is left.
    await mount()
    await vi.waitFor(() => expect(root.querySelector('.review-note__copy')).not.toBeNull())
    expect(root.querySelector('.review-note__copy').textContent).toBe(
      'Use the number of minutes.',
    )
    expect(root.querySelector('.attempt-meter__text').textContent).toBe('1 attempt left')
    expect(root.querySelector('.field__input').disabled).toBe(false)

    submitAnswer('second wrong')
    await vi.waitFor(() => expect(root.querySelector('.question-card--pending')).not.toBeNull())

    // Second rejection with no attempts left: failed, no input.
    await mount()
    await vi.waitFor(() => expect(root.querySelector('.question-card--failed')).not.toBeNull())
    expect(root.querySelector('.badge').textContent).toContain('Failed')
    expect(root.querySelector('.field')).toBeNull()
    expect(root.querySelector('.question-card__feedback').textContent).toContain(
      'No attempts left.',
    )
  })
})

describe('S2 wiki hop viewer', () => {
  it('renders the breadcrumb trail, readable solved hops and the current hop', async () => {
    api.game.getSectionContent.mockResolvedValue(
      content('sequential', [
        question({
          id: 'h1',
          title: 'Hop one',
          status: 'solved',
          story_pages: [
            { id: 'p1', sort_order: 1, title: 'Story one', body_md: 'First page.', media: [] },
          ],
        }),
        question({ id: 'h2', title: 'Hop two', attempts_used: 1 }),
      ]),
    )
    await mount()
    await vi.waitFor(() => expect(root.querySelector('.hop-view')).not.toBeNull())

    const crumbs = root.querySelectorAll('.breadcrumb__item')
    expect(crumbs).toHaveLength(2)
    expect(crumbs[1].getAttribute('aria-current')).toBe('page')

    expect(root.querySelectorAll('.hop-history__item')).toHaveLength(1)
    expect(root.querySelector('.hop-history__summary').textContent).toContain('Hop one')

    const card = root.querySelector('.question-card')
    expect(card.querySelector('.question-card__title').textContent).toBe('Hop two')
    expect(card.querySelector('input').disabled).toBe(false)

    const details = root.querySelector('.hop-history__item')
    details.open = true
    expect(details.querySelector('.story-page__title').textContent).toBe('Story one')
  })

  it('completes a no-answer hop with Continue and shows the next hop', async () => {
    api.game.getSectionContent
      .mockResolvedValueOnce(
        content('sequential', [question({ id: 'h1', requires_answer: false })]),
      )
      .mockResolvedValueOnce(
        content('sequential', [
          question({ id: 'h1', requires_answer: false, status: 'solved' }),
          question({ id: 'h2', title: 'Next hop' }),
        ]),
      )
    api.game.completeStoryHop.mockResolvedValue(rpcResult({ result: 'solved' }))

    await mount()
    await vi.waitFor(() => expect(root.querySelector('.hop-view')).not.toBeNull())

    const action = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Continue')
    expect(action.disabled).toBe(false)
    action.click()

    await vi.waitFor(() =>
      expect(root.querySelector('.question-card__title').textContent).toBe('Next hop'),
    )
    expect(api.game.completeStoryHop).toHaveBeenCalledWith('h1')
  })
})

describe('S3 constellation sequence', () => {
  it('shows one sub-question at a time with the chapter and solved stops', async () => {
    api.game.getSectionContent.mockResolvedValue(
      content('sequential', [
        question({
          id: 'main-1',
          title: 'The Hunter',
          children_total: 5,
          children_solved: 1,
          answer_available: false,
          story_pages: [
            { id: 's1', sort_order: 1, title: 'Chapter story', body_md: 'Trace it.', media: [] },
          ],
        }),
        question({ id: 'c1', parent_id: 'main-1', sort_order: 1, title: 'Stop one', status: 'solved' }),
        question({ id: 'c2', parent_id: 'main-1', sort_order: 2, title: 'Stop two' }),
      ]),
    )
    await mount()
    await vi.waitFor(() => expect(root.querySelector('.sequence-view')).not.toBeNull())

    expect(root.querySelector('.chapter__title').textContent).toBe('The Hunter')
    expect(root.querySelector('.chapter__meta').textContent).toBe('1 of 5 stops solved')
    expect(root.querySelector('.chapter__gate').textContent).toContain('5 stops')

    expect(root.querySelectorAll('.stop-list__item')).toHaveLength(1)
    expect(root.querySelectorAll('.question-card')).toHaveLength(1)
    const card = root.querySelector('.question-card')
    expect(card.querySelector('.question-card__title').textContent).toBe('Stop two')
    expect(card.querySelector('.question-card__index').textContent).toBe('Stop 02 / 05')
  })

  it('reveals the main answer input only when answer_available is true', async () => {
    api.game.getSectionContent.mockResolvedValue(
      content('sequential', [
        question({
          id: 'main-1',
          title: 'The Hunter',
          children_total: 5,
          children_solved: 5,
          answer_available: true,
        }),
        ...Array.from({ length: 5 }, (_, index) =>
          question({
            id: `c${index + 1}`,
            parent_id: 'main-1',
            sort_order: index + 1,
            title: `Stop ${index + 1}`,
            status: 'solved',
          }),
        ),
      ]),
    )
    await mount()
    await vi.waitFor(() => expect(root.querySelector('.sequence-view')).not.toBeNull())

    const cards = root.querySelectorAll('.question-card')
    expect(cards).toHaveLength(1)
    expect(cards[0].dataset.questionId).toBe('main-1')
    expect(cards[0].querySelector('.question-card__index').textContent).toBe('Final answer')
    expect(cards[0].querySelector('.field__input')).not.toBeNull()
    expect(root.querySelector('.chapter__gate')).toBeNull()
    expect(root.querySelectorAll('.stop-list__item')).toHaveLength(5)
  })

  it('shows the completed state when every main is solved', async () => {
    api.game.getSectionContent.mockResolvedValue(
      content('sequential', [
        question({ id: 'main-1', status: 'solved', children_total: 5, children_solved: 5 }),
        question({ id: 'c1', parent_id: 'main-1', sort_order: 1, status: 'solved' }),
      ]),
    )
    await mount()
    await vi.waitFor(() => expect(root.querySelector('.sequence-view')).not.toBeNull())

    expect(root.querySelector('.state').textContent).toContain('Every constellation is named.')
    expect(root.querySelectorAll('.chapter-history__item')).toHaveLength(1)
  })
})

describe('answer submission controls', () => {
  it('does not submit twice while the first attempt is in flight', async () => {
    let resolveSubmit
    api.game.getSectionContent.mockResolvedValue(content('open', [question()]))
    api.game.submitAnswer.mockImplementation(
      () => new Promise((resolve) => {
        resolveSubmit = resolve
      }),
    )

    await mount()
    await waitForCard()

    const form = root.querySelector('.answer-form')
    submitAnswer('first', form)
    submitAnswer('second', form)

    expect(api.game.submitAnswer).toHaveBeenCalledTimes(1)
    expect(api.game.submitAnswer).toHaveBeenCalledWith('q1', 'first')
    expect(form.querySelector('input').disabled).toBe(true)
    expect([...form.querySelectorAll('button')].find((b) => b.textContent === 'Solve').disabled).toBe(
      true,
    )
    expect(root.querySelector('.question-card__feedback').textContent).toContain(
      'Checking your answer',
    )

    resolveSubmit(rpcResult())
    await vi.waitFor(() =>
      expect(root.querySelector('.answer-form input').disabled).toBe(false),
    )
    expect(api.game.submitAnswer).toHaveBeenCalledTimes(1)
  })

  it('re-enables the form and announces the error when the RPC fails', async () => {
    api.game.getSectionContent.mockResolvedValue(content('open', [question()]))
    api.game.submitAnswer.mockRejectedValue(new Error('Could not check your answer.'))

    await mount()
    await waitForCard()

    submitAnswer('guess')

    await vi.waitFor(() =>
      expect(root.querySelector('.question-card__feedback').textContent).toContain(
        'Could not check your answer.',
      ),
    )
    expect(root.querySelector('.question-card__feedback').classList).toContain(
      'question-card__feedback--error',
    )
    expect(root.querySelector('.answer-form input').disabled).toBe(false)
  })

  it('requests a pointing check only on a solved pointing question, once', async () => {
    api.game.getSectionContent
      .mockResolvedValueOnce(
        content('open', [
          question({
            id: 'q1',
            status: 'solved',
            has_pointing_task: true,
            pointing_bonus: 25,
            pointing_status: 'none',
          }),
        ]),
      )
      .mockResolvedValueOnce(
        content('open', [
          question({
            id: 'q1',
            status: 'solved',
            has_pointing_task: true,
            pointing_bonus: 25,
            pointing_status: 'requested',
          }),
        ]),
      )
    api.game.requestPointing.mockResolvedValue(rpcResult({ result: 'pending' }))

    await mount()
    await waitForCard()

    const cta = [...root.querySelectorAll('button')].find(
      (button) => button.textContent === 'Request pointing check',
    )
    expect(cta).toBeDefined()
    cta.click()

    await vi.waitFor(() =>
      expect(root.querySelector('.pointing-action__note').textContent).toContain(
        'Pointing check requested',
      ),
    )
    expect(api.game.requestPointing).toHaveBeenCalledWith('q1')
  })

  it('does not offer the pointing CTA before the question is solved', async () => {
    api.game.getSectionContent.mockResolvedValue(
      content('open', [question({ has_pointing_task: true, pointing_bonus: 25 })]),
    )
    await mount()
    await waitForCard()

    expect(
      [...root.querySelectorAll('button')].find(
        (button) => button.textContent === 'Request pointing check',
      ),
    ).toBeUndefined()
  })
})

describe('question card states', () => {
  it('shows the organizer review note and pending feedback', async () => {
    api.game.getSectionContent.mockResolvedValue(
      content('open', [
        question({
          id: 'q1',
          status: 'pending',
          review_note: 'Use the number of minutes.',
          attempts_used: 2,
        }),
      ]),
    )
    await mount()
    await waitForCard()

    expect(root.querySelector('.question-card__feedback').textContent).toContain(
      'An organizer is checking your answer.',
    )
    expect(root.querySelector('.review-note__copy').textContent).toBe(
      'Use the number of minutes.',
    )
    expect(root.querySelector('.field__input').disabled).toBe(true)
    expect(root.querySelector('.field__input').placeholder).toBe('Awaiting organizer review')
  })

  it('renders a failed question without an input', async () => {
    api.game.getSectionContent.mockResolvedValue(
      content('open', [question({ id: 'q1', status: 'failed', attempts_used: 2 })]),
    )
    await mount()
    await waitForCard()

    expect(root.querySelector('.badge').textContent).toContain('Failed')
    expect(root.querySelector('.question-card__feedback').textContent).toContain(
      'No attempts left.',
    )
    expect(root.querySelector('.field')).toBeNull()
  })

  it('renders the solution summary only when the adapter sent solution_meta', async () => {
    api.game.getSectionContent.mockResolvedValue(
      content('open', [
        question({
          id: 'q1',
          status: 'solved',
          solution_meta: { time: '8 minutes', place: 'The Sun' },
        }),
      ]),
    )
    await mount()
    await waitForCard()

    const terms = [...root.querySelectorAll('.solution-summary__list dt')].map((dt) => dt.textContent)
    expect(terms).toEqual(['time', 'place'])
    expect(root.querySelector('.question-card--solved')).not.toBeNull()
    expect(root.querySelector('.field')).toBeNull()
  })

  it('shows an infinity meter for unlimited attempts', async () => {
    api.game.getSectionContent.mockResolvedValue(
      content('sequential', [
        question({
          id: 'main',
          title: 'The Hunter',
          children_total: 5,
          children_solved: 0,
          answer_available: false,
          max_attempts: null,
        }),
        question({ id: 'child', parent_id: 'main', max_attempts: null, attempts_used: 3 }),
      ]),
    )
    await mount()
    await waitForCard()

    expect(root.querySelector('.attempt-meter__infinity').textContent).toBe('∞')
    expect(root.querySelector('.attempt-meter__text').textContent).toBe('Unlimited attempts')
  })
})

describe('progress strip', () => {
  it('renders one segment per question with status text and a counter', async () => {
    api.game.getSectionContent.mockResolvedValue(
      content('open', [
        question({ id: 'q1', title: 'One', status: 'solved' }),
        question({ id: 'q2', title: 'Two', status: 'pending', attempts_used: 1 }),
        question({ id: 'q3', title: 'Three', status: 'failed', attempts_used: 2 }),
      ]),
    )
    await mount()
    await waitForCard()

    const blocks = root.querySelectorAll('.progress-strip__block')
    expect(blocks).toHaveLength(3)
    expect(blocks[0].classList).toContain('progress-strip__block--solved')
    expect(blocks[1].classList).toContain('progress-strip__block--pending')
    expect(blocks[2].classList).toContain('progress-strip__block--failed')
    expect(blocks[1].textContent).toBe('Two: pending review')
    expect(root.querySelector('.progress-strip__items').getAttribute('aria-label')).toBe(
      'Section progress: 1 of 3 solved',
    )
    expect(root.querySelector('.progress-strip__count').textContent).toBe('1 / 3')
  })
})

describe('section completion', () => {
  it('refetches the menu state and names the next unlocked section', async () => {
    api.game.getSectionContent.mockResolvedValue(
      content('open', [
        question({ id: 'q1', status: 'solved' }),
        question({ id: 'q2', status: 'solved' }),
        question({ id: 'q3', status: 'solved' }),
      ]),
    )
    api.game.getTeamState.mockResolvedValue({
      sections: [
        { id: 'section-1', title: 'A Section', status: 'completed' },
        { id: 'section-2', title: 'The Wiki Hop', status: 'unlocked' },
      ],
    })

    await mount()
    await waitForCard()

    expect(api.game.getTeamState).toHaveBeenCalled()
    expect(root.textContent).toContain('Section complete')
    expect(root.textContent).toContain('The Wiki Hop is unlocked from the menu.')
    expect(root.querySelector('a[href="/"]')).not.toBeNull()
  })
})

describe('section play states', () => {
  it('renders the locked state and a way back', async () => {
    api.game.getSectionContent.mockResolvedValue({
      error: 'locked',
      message: 'This section is locked for your team.',
    })
    await mount()
    await vi.waitFor(() => expect(root.querySelector('.panel')).not.toBeNull())

    expect(root.textContent).toContain('This section is locked for your team.')
    expect(root.textContent).toContain('Solve the previous section to unlock it')
    expect(root.querySelector('a[href="/"]')).not.toBeNull()
  })

  it('renders the error state and retries', async () => {
    api.game.getSectionContent.mockRejectedValueOnce(new Error('offline'))
    api.game.getSectionContent.mockResolvedValue(content('open', [question()]))
    await mount()

    await vi.waitFor(() => expect(root.querySelector('.panel--error')).not.toBeNull())
    const retry = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Retry')
    retry.click()

    await vi.waitFor(() => expect(root.querySelector('.question-card')).not.toBeNull())
    expect(api.game.getSectionContent).toHaveBeenCalledTimes(2)
  })

  it('renders the empty state when a section has no visible questions', async () => {
    api.game.getSectionContent.mockResolvedValue(content('open', []))
    await mount()
    await vi.waitFor(() => expect(root.querySelector('.state')).not.toBeNull())

    expect(root.textContent).toContain('No riddles yet')
  })
})

describe('map overlay', () => {
  const MAP = {
    image_url: '/campus.png',
    width: 1600,
    height: 1000,
    points: [
      { question_id: 'c1', main_question_id: 'main-1', x: 18, y: 25, label: 'Library', sort_order: 1 },
    ],
    lines: [],
  }

  it('shows the header icon only when a point is revealed, then opens and closes the overlay', async () => {
    api.game.getSectionContent.mockResolvedValue({
      ...content('sequential', [
        question({ id: 'main-1', title: 'The Hunter', children_total: 5, children_solved: 1 }),
      ]),
      map: MAP,
    })
    await mount()
    await vi.waitFor(() => expect(root.querySelector('.sequence-view')).not.toBeNull())

    const trigger = root.querySelector('.site-header__map')
    expect(trigger).not.toBeNull()
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog')

    trigger.focus()
    trigger.click()

    const overlay = root.querySelector('.map-overlay')
    expect(overlay).not.toBeNull()
    expect(overlay.hidden).toBe(false)
    expect(overlay.querySelector('.map-point__label').textContent).toBe('Library')
    expect(document.activeElement).toBe(overlay.querySelector('.map-overlay__close'))

    overlay
      .querySelector('.map-overlay__close')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))

    expect(overlay.hidden).toBe(true)
    expect(document.activeElement).toBe(trigger)
  })

  it('hides the header icon when no point is revealed', async () => {
    api.game.getSectionContent.mockResolvedValue(
      content('sequential', [question({ id: 'main-1', children_total: 5 })]),
    )
    await mount()
    await vi.waitFor(() => expect(root.querySelector('.sequence-view')).not.toBeNull())

    expect(root.querySelector('.site-header__map')).toBeNull()
  })

  it('marks the chart complete when every main question is solved', async () => {
    api.game.getSectionContent.mockResolvedValue({
      ...content('sequential', [
        question({
          id: 'main-1',
          status: 'solved',
          children_total: 5,
          children_solved: 5,
        }),
      ]),
      map: MAP,
    })
    await mount()
    await vi.waitFor(() => expect(root.querySelector('.sequence-view')).not.toBeNull())

    root.querySelector('.site-header__map').click()

    expect(root.querySelector('.map-overlay--complete')).not.toBeNull()
  })
})

describe('play realtime', () => {
  let handlers
  let unsubscribe
  let cleanup

  function mountLive() {
    handlers = null
    unsubscribe = vi.fn()
    api.realtime.subscribeTeam.mockImplementation((teamId, next) => {
      handlers = next
      return unsubscribe
    })
    cleanup = renderPlay(root, { id: 'section-1' }, { isCurrent: () => true })
  }

  it('refetches on a review hint, keeps the carousel index and the typed draft', async () => {
    const first = content('open', [
      question({ id: 'q1', title: 'Riddle one' }),
      question({ id: 'q2', title: 'Riddle two' }),
    ])
    const second = content('open', [
      question({ id: 'q1', title: 'Riddle one' }),
      question({ id: 'q2', title: 'Riddle two', attempts_used: 1 }),
    ])
    api.game.getSectionContent.mockResolvedValueOnce(first).mockResolvedValue(second)

    mountLive()
    await vi.waitFor(() => expect(root.querySelector('.carousel')).not.toBeNull())
    expect(handlers).not.toBeNull()

    root.querySelectorAll('.carousel__arrow')[1].click()
    expect(root.querySelector('.carousel__counter').textContent).toBe('Riddle 2 of 2')

    const input = root.querySelector('.field__input')
    input.value = 'half-typed'
    input.focus()

    handlers.onEvent({ type: 'submission', table: 'submissions', eventType: 'UPDATE' })

    await vi.waitFor(() => expect(api.game.getSectionContent).toHaveBeenCalledTimes(2))
    expect(root.querySelector('.carousel__counter').textContent).toBe('Riddle 2 of 2')
    expect(root.querySelector('.field__input').value).toBe('half-typed')
    expect(document.activeElement).toBe(root.querySelector('.field__input'))
    cleanup()
  })

  it('applies an admin review result without a remount', async () => {
    api.game.getSectionContent
      .mockResolvedValueOnce(
        content('open', [question({ id: 'q1', title: 'Riddle one', status: 'pending' })]),
      )
      .mockResolvedValue(
        content('open', [
          question({
            id: 'q1',
            title: 'Riddle one',
            status: 'solved',
            solution_meta: { object: 'Observatory' },
          }),
        ]),
      )

    mountLive()
    await vi.waitFor(() => expect(root.querySelector('.question-card--pending')).not.toBeNull())

    handlers.onEvent({ type: 'submission', table: 'submissions', eventType: 'UPDATE' })

    await vi.waitFor(() => expect(root.querySelector('.question-card--solved')).not.toBeNull())
    expect(root.querySelector('.answer-form')).toBeNull()
    expect(root.querySelector('.solution-summary').textContent).toContain('Observatory')
    cleanup()
  })

  it('falls back to a refetch on a channel error and again after reconnect', async () => {
    api.game.getSectionContent.mockResolvedValue(content('open', [question()]))

    mountLive()
    await vi.waitFor(() => expect(root.querySelector('.question-card')).not.toBeNull())

    handlers.onStatus('error')
    await vi.waitFor(() => expect(api.game.getSectionContent).toHaveBeenCalledTimes(2))

    handlers.onStatus('connected')
    await vi.waitFor(() => expect(api.game.getSectionContent).toHaveBeenCalledTimes(3))
    cleanup()
  })

  it('unsubscribes on cleanup and ignores late hints', async () => {
    api.game.getSectionContent.mockResolvedValue(content('open', [question()]))

    mountLive()
    await vi.waitFor(() => expect(root.querySelector('.question-card')).not.toBeNull())

    cleanup()
    expect(unsubscribe).toHaveBeenCalledOnce()

    handlers.onEvent({ type: 'progress', table: 'progress', eventType: 'UPDATE' })
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(api.game.getSectionContent).toHaveBeenCalledTimes(1)
  })

  it('replaces the subscription when the screen mounts again', async () => {
    api.game.getSectionContent.mockResolvedValue(content('open', [question()]))

    mountLive()
    await vi.waitFor(() => expect(root.querySelector('.question-card')).not.toBeNull())
    const firstHandlers = handlers
    const firstUnsubscribe = unsubscribe

    mountLive()
    await vi.waitFor(() => expect(api.realtime.subscribeTeam).toHaveBeenCalledTimes(2))
    expect(firstUnsubscribe).toHaveBeenCalledOnce()

    firstHandlers.onEvent({ type: 'progress' })
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(api.game.getSectionContent).toHaveBeenCalledTimes(2)
    cleanup()
  })
})
