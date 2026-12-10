import { game, realtime } from '../lib/api/index.js'
import {
  createBadge,
  createButton,
  createInput,
  createMapOverlay,
  createToast,
} from '../components/index.js'
import { isSectionComplete } from '../lib/game-logic.js'
import { disposeCleanup, registerCleanup } from '../lib/lifecycle.js'
import { renderMarkdown } from '../lib/markdown.js'
import { createTeamShell, endSession, withTeamSession } from './team-session.js'
import {
  createEmptyState,
  createErrorState,
  createLoadingState,
  createLockedState,
} from './states.js'

/**
 * Puzzle view at `/section/:id/play` (SPEC.md 5.3, 6).
 *
 * The section type is inferred from the adapter payload, never from a
 * hardcoded slug or order:
 *   - `open` progression          -> S1 riddle carousel
 *   - `sequential` with children  -> S3 constellation sequence
 *   - `sequential` without        -> S2 wiki hop viewer
 *
 * Answers are submitted through the adapter and the section content is
 * refetched afterwards: the RPC result is a hint, the read model is the state.
 * The same rules run in the SQL RPCs and in `src/lib/game-logic.js`.
 */

let cardCount = 0

const STATUS = {
  available: { label: 'Open', badge: 'open' },
  pending: { label: 'Pending review', badge: 'pending' },
  solved: { label: 'Solved', badge: 'solved' },
  failed: { label: 'Failed', badge: 'failed' },
}

const PROGRESS_LABEL = {
  solved: 'solved',
  pending: 'pending review',
  failed: 'failed',
  active: 'active',
  locked: 'upcoming',
}

function pad(value) {
  return String(value).padStart(2, '0')
}

/**
 * Which contestant layout a section needs.
 * @param {object} content `get_section_content` payload
 * @returns {'carousel'|'hops'|'sequence'}
 */
export function sectionKind(content) {
  const questions = content?.questions ?? []
  if (content?.section?.progression === 'open') return 'carousel'
  if (questions.some((question) => question.parent_id || (question.children_total ?? 0) > 0)) {
    return 'sequence'
  }
  return 'hops'
}

/* ------------------------------------------------------------------------- */
/* Shared card pieces                                                         */
/* ------------------------------------------------------------------------- */

/**
 * Attempt meter: one block per attempt, filled = used, or an infinity mark
 * when attempts are unlimited. The text is the accessible label.
 * @param {{max_attempts: number|null, attempts_used: number}} question
 */
export function createAttemptMeter(question) {
  const meter = document.createElement('div')
  meter.className = 'attempt-meter'

  if (question.max_attempts == null) {
    const mark = document.createElement('span')
    mark.className = 'attempt-meter__infinity'
    mark.setAttribute('aria-hidden', 'true')
    mark.textContent = '∞'
    const text = document.createElement('span')
    text.className = 'attempt-meter__text'
    text.textContent = 'Unlimited attempts'
    meter.append(mark, text)
    return meter
  }

  const max = Math.max(0, Number(question.max_attempts) || 0)
  const used = Math.min(max, Math.max(0, Number(question.attempts_used) || 0))
  const left = max - used

  const blocks = document.createElement('span')
  blocks.className = 'attempt-meter__blocks'
  blocks.setAttribute('aria-hidden', 'true')
  for (let index = 0; index < max; index += 1) {
    const block = document.createElement('span')
    block.className = 'attempt-meter__block'
    if (index < used) block.classList.add('attempt-meter__block--used')
    blocks.append(block)
  }

  const text = document.createElement('span')
  text.className = 'attempt-meter__text'
  text.setAttribute('aria-live', 'polite')
  text.textContent = left === 1 ? '1 attempt left' : `${left} attempts left`

  meter.append(blocks, text)
  return meter
}

/**
 * Sticky progress strip (DESIGN.md 4.2): one segment per question, with the
 * status in text for screen readers and a solved counter for everyone.
 * @param {Array<object>} questions
 * @param {{activeId?: string|null}} [options] the question currently being worked on
 * @returns {HTMLElement|null}
 */
export function createProgressStrip(questions, { activeId = null } = {}) {
  const items = (Array.isArray(questions) ? questions : []).filter(Boolean)
  if (!items.length) return null

  const solved = items.filter((question) => question.status === 'solved').length
  const strip = document.createElement('div')
  strip.className = 'progress-strip'

  const list = document.createElement('ol')
  list.className = 'progress-strip__items'
  list.setAttribute('aria-label', `Section progress: ${solved} of ${items.length} solved`)

  const fallbackActive = items.find((question) => question.status === 'available')?.id ?? null
  const active = activeId ?? fallbackActive

  for (const question of items) {
    let status = 'locked'
    if (question.status === 'solved') status = 'solved'
    else if (question.status === 'pending') status = 'pending'
    else if (question.status === 'failed') status = 'failed'
    else if (question.id === active) status = 'active'
    const item = document.createElement('li')
    item.className = `progress-strip__block progress-strip__block--${status}`
    const text = document.createElement('span')
    text.className = 'visually-hidden'
    text.textContent = `${question.title ?? 'Question'}: ${PROGRESS_LABEL[status]}`
    item.append(text)
    list.append(item)
  }

  const counter = document.createElement('p')
  counter.className = 'progress-strip__count'
  counter.setAttribute('aria-hidden', 'true')
  counter.textContent = `${solved} / ${items.length}`

  strip.append(list, counter)
  return strip
}

function createMediaList(media) {
  const nodes = []
  for (const item of media ?? []) {
    if (!item?.url) continue
    const figure = document.createElement('figure')
    figure.className = 'question-media'
    const image = document.createElement('img')
    image.src = item.url
    image.alt = item.alt ?? ''
    image.loading = 'lazy'
    figure.append(image)
    nodes.push(figure)
  }
  return nodes
}

function createStoryPages(pages) {
  return [...(pages ?? [])]
    .sort((a, b) => a.sort_order - b.sort_order || String(a.id).localeCompare(String(b.id)))
    .map((page) => {
      const article = document.createElement('section')
      article.className = 'story-page'
      if (page.title) {
        const title = document.createElement('h3')
        title.className = 'story-page__title'
        title.textContent = page.title
        article.append(title)
      }
      const body = document.createElement('div')
      body.className = 'story-page__body prose'
      body.append(renderMarkdown(page.body_md))
      article.append(body, ...createMediaList(page.media))
      return article
    })
}

function createSolutionSummary(meta) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null
  const entries = Object.entries(meta)
  if (!entries.length) return null

  const wrapper = document.createElement('div')
  wrapper.className = 'solution-summary'
  const label = document.createElement('p')
  label.className = 'solution-summary__label'
  label.textContent = 'Solution'
  const list = document.createElement('dl')
  list.className = 'solution-summary__list'
  for (const [key, value] of entries) {
    const term = document.createElement('dt')
    term.textContent = key.replace(/_/g, ' ')
    const detail = document.createElement('dd')
    detail.textContent = typeof value === 'string' ? value : JSON.stringify(value)
    list.append(term, detail)
  }
  wrapper.append(label, list)
  return wrapper
}

function feedbackFor(question) {
  if (question.status === 'pending') return 'An organizer is checking your answer.'
  if (question.status === 'solved') return 'Solved.'
  if (question.status === 'failed') return 'No attempts left. Ask an organizer.'
  if (question.review_note) return 'An organizer reviewed your answer. You can try again.'
  if (
    question.max_attempts != null &&
    (question.attempts_used ?? 0) >= question.max_attempts
  ) {
    return 'No attempts left. Ask an organizer.'
  }
  return ''
}

function createFeedbackRegion(question) {
  const feedback = document.createElement('div')
  feedback.className = 'question-card__feedback'
  feedback.setAttribute('role', 'status')
  feedback.setAttribute('aria-live', 'polite')
  feedback.tabIndex = -1
  const text = feedbackFor(question)
  if (text) {
    const copy = document.createElement('p')
    copy.textContent = text
    feedback.append(copy)
  }
  return feedback
}

function setFeedback(region, message, tone = 'info') {
  const copy = document.createElement('p')
  copy.textContent = message
  region.replaceChildren(copy)
  region.classList.toggle('question-card__feedback--error', tone === 'error')
}

function errorMessage(error) {
  const message = error?.message
  return typeof message === 'string' && message ? message : 'Signal lost. Check your connection and retry.'
}

/**
 * Run an answer-engine action once: disable the controls while it is in
 * flight, announce it, then let the parent refetch and re-render. If the
 * refetch kept the old card mounted, re-enable it for a retry.
 */
function createActionRunner({ feedback, controls = [], onSettled }) {
  let busy = false
  return async function run(action, pendingCopy) {
    if (busy) return
    busy = true
    for (const control of controls) control.disabled = true
    setFeedback(feedback, pendingCopy)
    try {
      await action()
      await onSettled?.()
      if (controls[0]?.isConnected) {
        busy = false
        for (const control of controls) control.disabled = false
      }
    } catch (error) {
      busy = false
      for (const control of controls) control.disabled = false
      setFeedback(feedback, errorMessage(error), 'error')
    }
  }
}

function createAnswerForm(question, actions, feedback) {
  const form = document.createElement('form')
  form.className = 'answer-form'
  form.noValidate = true

  const field = createInput({
    label: 'Your answer',
    placeholder: 'Type your answer',
    attributes: { autocomplete: 'off', spellcheck: 'false' },
  })
  const solve = createButton({ label: 'Solve', variant: 'primary', type: 'submit' })
  form.append(field, solve)

  const run = createActionRunner({
    feedback,
    controls: [field.input, solve],
    onSettled: actions.settled,
  })

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const answer = field.input.value
    if (!answer.trim()) {
      setFeedback(feedback, 'Enter an answer.', 'error')
      field.input.focus()
      return
    }
    run(() => actions.submit(answer), 'Checking your answer...')
  })

  return form
}

function createContinueArea(actions, feedback) {
  const wrapper = document.createElement('div')
  wrapper.className = 'hop-continue'
  const button = createButton({ label: 'Continue', variant: 'primary' })
  wrapper.append(button)

  const run = createActionRunner({
    feedback,
    controls: [button],
    onSettled: actions.settled,
  })
  button.addEventListener('click', () => run(() => actions.completeHop(), 'Completing hop...'))
  return wrapper
}

function createPointingArea(question, actions, feedback) {
  if (!question.has_pointing_task || question.status !== 'solved') return null

  const wrapper = document.createElement('div')
  wrapper.className = 'pointing-action'

  if (question.pointing_status === 'requested') {
    const note = document.createElement('p')
    note.className = 'pointing-action__note'
    note.textContent = 'Pointing check requested. An organizer will review it.'
    wrapper.append(note)
    return wrapper
  }

  if (question.pointing_status === 'approved') {
    const note = document.createElement('p')
    note.className = 'pointing-action__note pointing-action__note--awarded'
    note.textContent = `Pointing check approved: +${question.pointing_bonus ?? 0} bonus.`
    wrapper.append(note)
    return wrapper
  }

  if (typeof actions?.requestPointing !== 'function') return wrapper

  const button = createButton({ label: 'Request pointing check', variant: 'ghost' })
  wrapper.append(button)
  const run = createActionRunner({
    feedback,
    controls: [button],
    onSettled: actions.settled,
  })
  button.addEventListener('click', () =>
    run(() => actions.requestPointing(), 'Requesting pointing check...'),
  )
  return wrapper
}

function createAnswerArea(question, actions, feedback) {
  const area = document.createElement('div')
  area.className = 'question-card__answer'

  const pointing = createPointingArea(question, actions, feedback)
  if (pointing) area.append(pointing)

  if (question.status === 'solved' || question.status === 'failed') return area
  if (!actions) return area

  if (question.status === 'pending') {
    area.append(
      createInput({
        label: 'Your answer',
        placeholder: 'Awaiting organizer review',
        disabled: true,
      }),
    )
    return area
  }

  if (question.max_attempts != null && (question.attempts_used ?? 0) >= question.max_attempts) {
    return area
  }

  if (!question.answer_available) {
    const gate = document.createElement('p')
    gate.className = 'question-card__gate'
    gate.textContent = `Solve all ${question.children_total ?? 0} stops to unlock the final answer. (${question.children_solved ?? 0} of ${question.children_total ?? 0} solved)`
    area.append(gate)
    return area
  }

  if (!question.requires_answer) {
    if (typeof actions.completeHop === 'function') area.append(createContinueArea(actions, feedback))
    return area
  }

  if (typeof actions.submit === 'function') {
    area.append(createAnswerForm(question, actions, feedback))
  }
  return area
}

/**
 * One question card: title, story, media, prompt, attempts, status, feedback,
 * organizer note, solution summary (only when the adapter sent it) and the
 * answer area.
 * @param {object} question
 * @param {{indexLabel?: string, headingLevel?: number, showStory?: boolean, showPrompt?: boolean,
 *          actions?: {submit?: Function, completeHop?: Function, requestPointing?: Function, settled?: Function}}} [options]
 * @returns {HTMLElement}
 */
export function createQuestionCard(
  question,
  { indexLabel = '', headingLevel = 2, showStory = true, showPrompt = true, actions = null } = {},
) {
  cardCount += 1
  const titleId = `question-${cardCount}-title`
  const status = STATUS[question.status] ?? STATUS.available

  const article = document.createElement('article')
  article.className = `question-card question-card--${question.status ?? 'available'}`
  article.dataset.questionId = question.id
  article.tabIndex = -1
  article.setAttribute('aria-labelledby', titleId)

  const head = document.createElement('header')
  head.className = 'question-card__head'
  if (indexLabel) {
    const index = document.createElement('p')
    index.className = 'question-card__index'
    index.textContent = indexLabel
    head.append(index)
  }
  const stamps = document.createElement('div')
  stamps.className = 'question-card__stamps'
  stamps.append(createBadge({ label: status.label, status: status.badge }))
  if (question.has_pointing_task) {
    if (question.pointing_status === 'approved') {
      stamps.append(
        createBadge({ label: `Pointing +${question.pointing_bonus ?? 0}`, status: 'bonus' }),
      )
    } else if (question.pointing_status === 'requested') {
      stamps.append(createBadge({ label: 'Pointing requested', status: 'pending' }))
    }
  }
  head.append(stamps)

  const title = document.createElement(headingLevel === 2 ? 'h2' : 'h3')
  title.id = titleId
  title.className = 'question-card__title'
  title.textContent = question.title ?? ''

  article.append(head, title)
  if (showStory) article.append(...createStoryPages(question.story_pages))
  article.append(...createMediaList(question.media))

  if (showPrompt && question.prompt_md) {
    const prompt = document.createElement('div')
    prompt.className = 'question-card__prompt prose'
    prompt.append(renderMarkdown(question.prompt_md))
    article.append(prompt)
  }

  const meta = document.createElement('div')
  meta.className = 'question-card__meta'
  meta.append(createAttemptMeter(question))
  const points = document.createElement('span')
  points.className = 'question-card__points'
  points.textContent = `${question.points ?? 0} pts`
  meta.append(points)
  article.append(meta)

  const feedback = createFeedbackRegion(question)
  article.append(feedback)

  if (question.review_note) {
    const note = document.createElement('div')
    note.className = 'review-note'
    const label = document.createElement('p')
    label.className = 'review-note__label'
    label.textContent = 'Organizer note'
    const copy = document.createElement('p')
    copy.className = 'review-note__copy'
    copy.textContent = question.review_note
    note.append(label, copy)
    article.append(note)
  }

  if (question.status === 'solved') {
    const summary = createSolutionSummary(question.solution_meta)
    if (summary) article.append(summary)
  }

  article.append(createAnswerArea(question, actions, feedback))
  return article
}

/* ------------------------------------------------------------------------- */
/* Section 1 - riddle carousel                                                */
/* ------------------------------------------------------------------------- */

function cardActions(actions, question) {
  return actions?.forQuestion ? actions.forQuestion(question) : null
}

function createCarouselView(content, { actions = null, viewState = null } = {}) {
  const questions = (content.questions ?? []).filter((question) => !question.parent_id)
  if (!questions.length) {
    return createEmptyState({
      title: 'No riddles yet',
      message: 'The organizers have not published this section. Check back soon.',
    })
  }

  let index = Math.min(Math.max(viewState?.carouselIndex ?? 0, 0), questions.length - 1)
  const wrapper = document.createElement('div')
  wrapper.className = 'carousel'

  const counter = document.createElement('p')
  counter.className = 'carousel__counter'
  counter.setAttribute('aria-live', 'polite')

  const slot = document.createElement('div')
  slot.className = 'carousel__slot'

  const controls = document.createElement('div')
  controls.className = 'carousel__controls'

  const previous = createButton({
    ariaLabel: 'Previous riddle',
    icon: 'arrow',
    variant: 'ghost',
    onClick: () => go(index - 1),
  })
  previous.classList.add('carousel__arrow', 'carousel__arrow--prev')

  const next = createButton({
    ariaLabel: 'Next riddle',
    icon: 'arrow',
    variant: 'ghost',
    onClick: () => go(index + 1),
  })
  next.classList.add('carousel__arrow', 'carousel__arrow--next')

  const dots = document.createElement('div')
  dots.className = 'carousel__dots'
  const dotButtons = questions.map((question, dotIndex) => {
    const dot = document.createElement('button')
    dot.type = 'button'
    dot.className = 'carousel__dot'
    dot.setAttribute('aria-label', `Riddle ${dotIndex + 1}: ${question.title ?? ''}`)
    dot.addEventListener('click', () => go(dotIndex))
    dots.append(dot)
    return dot
  })

  controls.append(previous, dots, next)

  function go(nextIndex) {
    if (nextIndex < 0 || nextIndex >= questions.length) return
    index = nextIndex
    if (viewState) viewState.carouselIndex = index
    render()
  }

  function render() {
    counter.textContent = `Riddle ${index + 1} of ${questions.length}`
    slot.replaceChildren(
      createQuestionCard(questions[index], {
        indexLabel: `Riddle ${pad(index + 1)} / ${pad(questions.length)}`,
        actions: cardActions(actions, questions[index]),
      }),
    )
    previous.disabled = index === 0
    next.disabled = index === questions.length - 1
    dotButtons.forEach((dot, dotIndex) => {
      const active = dotIndex === index
      dot.classList.toggle('carousel__dot--active', active)
      if (active) dot.setAttribute('aria-current', 'true')
      else dot.removeAttribute('aria-current')
    })
  }

  wrapper.append(counter, slot, controls)
  render()
  return wrapper
}

/* ------------------------------------------------------------------------- */
/* Section 2 - wiki hop viewer                                                */
/* ------------------------------------------------------------------------- */

function createBreadcrumb(questions) {
  const nav = document.createElement('nav')
  nav.className = 'breadcrumb'
  nav.setAttribute('aria-label', 'Breadcrumb')
  const list = document.createElement('ol')
  list.className = 'breadcrumb__list'
  questions.forEach((question, index) => {
    const item = document.createElement('li')
    item.className = 'breadcrumb__item'
    const number = document.createElement('span')
    number.className = 'breadcrumb__number'
    number.textContent = pad(index + 1)
    const label = document.createElement('span')
    label.className = 'visually-hidden'
    label.textContent = `: ${question.title ?? ''}`
    item.append(number, label)
    if (index === questions.length - 1) item.setAttribute('aria-current', 'page')
    list.append(item)
  })
  nav.append(list)
  return nav
}

function createHopHistory(questions) {
  const wrapper = document.createElement('div')
  wrapper.className = 'hop-history'
  questions.forEach((question, index) => {
    const details = document.createElement('details')
    details.className = 'hop-history__item'
    const summary = document.createElement('summary')
    summary.className = 'hop-history__summary'
    const label = document.createElement('span')
    label.textContent = `Hop ${pad(index + 1)} - ${question.title ?? ''}`
    summary.append(label, createBadge({ label: 'Solved', status: 'solved' }))
    const body = document.createElement('div')
    body.className = 'hop-history__body'
    body.append(...createStoryPages(question.story_pages))
    if (question.prompt_md) {
      const prompt = document.createElement('div')
      prompt.className = 'prose'
      prompt.append(renderMarkdown(question.prompt_md))
      body.append(prompt)
    }
    details.append(summary, body)
    wrapper.append(details)
  })
  return wrapper
}

function createHopsView(content, { actions = null } = {}) {
  const questions = content.questions ?? []
  if (!questions.length) {
    return createEmptyState({
      title: 'No hops yet',
      message: 'The organizers have not published this section. Check back soon.',
    })
  }

  const solved = questions.filter((question) => question.status === 'solved')
  const current = questions.find((question) => question.status !== 'solved') ?? null

  const wrapper = document.createElement('div')
  wrapper.className = 'hop-view'
  wrapper.append(createBreadcrumb([...solved, ...(current ? [current] : [])]))
  if (solved.length) wrapper.append(createHopHistory(solved))

  if (current) {
    wrapper.append(
      createQuestionCard(current, {
        indexLabel: `Hop ${pad(solved.length + 1)}`,
        actions: cardActions(actions, current),
      }),
    )
  } else {
    wrapper.append(
      createEmptyState({
        title: 'Section complete',
        message: 'Every hop is solved.',
        tone: 'solved',
        icon: 'check',
      }),
    )
  }
  return wrapper
}

/* ------------------------------------------------------------------------- */
/* Section 3 - constellation sequence                                        */
/* ------------------------------------------------------------------------- */

function createChapter(main, index, total) {
  const chapter = document.createElement('section')
  chapter.className = 'chapter'

  const eyebrow = document.createElement('p')
  eyebrow.className = 'chapter__eyebrow'
  eyebrow.textContent = `Constellation ${pad(index + 1)} / ${pad(total)}`

  const title = document.createElement('h2')
  title.className = 'chapter__title'
  title.textContent = main.title ?? ''

  chapter.append(eyebrow, title, ...createStoryPages(main.story_pages))

  if (main.prompt_md) {
    const prompt = document.createElement('div')
    prompt.className = 'chapter__prompt prose'
    prompt.append(renderMarkdown(main.prompt_md))
    chapter.append(prompt)
  }

  const meta = document.createElement('p')
  meta.className = 'chapter__meta'
  meta.textContent = `${main.children_solved ?? 0} of ${main.children_total ?? 0} stops solved`
  chapter.append(meta)

  if ((main.children_total ?? 0) > 0 && !main.answer_available) {
    const gate = document.createElement('p')
    gate.className = 'chapter__gate'
    gate.textContent = `The final answer unlocks when all ${main.children_total} stops are solved.`
    chapter.append(gate)
  }
  return chapter
}

function createStopList(children) {
  const wrapper = document.createElement('div')
  wrapper.className = 'stop-list'
  const label = document.createElement('p')
  label.className = 'stop-list__label'
  label.textContent = 'Solved stops'
  const list = document.createElement('ol')
  list.className = 'stop-list__items'
  for (const child of children) {
    const item = document.createElement('li')
    item.className = 'stop-list__item'
    const number = document.createElement('span')
    number.className = 'stop-list__number'
    number.textContent = pad(child.sort_order)
    const name = document.createElement('span')
    name.className = 'stop-list__name'
    name.textContent = child.title ?? ''
    item.append(number, name, createBadge({ label: 'Solved', status: 'solved' }))
    list.append(item)
  }
  wrapper.append(label, list)
  return wrapper
}

function createCompletedMains(mains) {
  const wrapper = document.createElement('div')
  wrapper.className = 'chapter-history'
  const label = document.createElement('p')
  label.className = 'chapter-history__label'
  label.textContent = 'Completed constellations'
  wrapper.append(label)

  for (const main of mains) {
    const details = document.createElement('details')
    details.className = 'chapter-history__item'
    const summary = document.createElement('summary')
    summary.className = 'chapter-history__summary'
    const name = document.createElement('span')
    name.textContent = main.title ?? ''
    summary.append(name, createBadge({ label: 'Solved', status: 'solved' }))
    const body = document.createElement('div')
    body.className = 'chapter-history__body'
    body.append(...createStoryPages(main.story_pages))
    const summaryMeta = createSolutionSummary(main.solution_meta)
    if (summaryMeta) body.append(summaryMeta)
    details.append(summary, body)
    wrapper.append(details)
  }
  return wrapper
}

function createSequenceView(content, { actions = null } = {}) {
  const questions = content.questions ?? []
  const mains = questions.filter((question) => !question.parent_id)
  if (!mains.length) {
    return createEmptyState({
      title: 'No constellations yet',
      message: 'The organizers have not published this section. Check back soon.',
    })
  }

  const wrapper = document.createElement('div')
  wrapper.className = 'sequence-view'

  const activeMain = mains.find((main) => main.status !== 'solved') ?? null
  const completedMains = mains.filter((main) => main.status === 'solved')

  if (!activeMain) {
    wrapper.append(
      createEmptyState({
        title: 'Section complete',
        message: 'Every constellation is named.',
        tone: 'solved',
        icon: 'check',
      }),
    )
    if (completedMains.length) wrapper.append(createCompletedMains(completedMains))
    return wrapper
  }

  wrapper.append(createChapter(activeMain, mains.indexOf(activeMain), mains.length))

  const children = questions.filter((question) => question.parent_id === activeMain.id)
  const solvedChildren = children.filter((child) => child.status === 'solved')
  if (solvedChildren.length) wrapper.append(createStopList(solvedChildren))

  const activeChild = children.find((child) => child.status !== 'solved') ?? null
  if (activeChild) {
    wrapper.append(
      createQuestionCard(activeChild, {
        indexLabel: `Stop ${pad(activeChild.sort_order)} / ${pad(activeMain.children_total ?? children.length)}`,
        actions: cardActions(actions, activeChild),
      }),
    )
  } else {
    // Every stop is solved: the main's own answer input is now available.
    wrapper.append(
      createQuestionCard(activeMain, {
        indexLabel: 'Final answer',
        showStory: false,
        showPrompt: false,
        actions: cardActions(actions, activeMain),
      }),
    )
  }

  if (completedMains.length) wrapper.append(createCompletedMains(completedMains))
  return wrapper
}

/* ------------------------------------------------------------------------- */
/* Screen                                                                    */
/* ------------------------------------------------------------------------- */

function createBackLink() {
  const back = document.createElement('a')
  back.className = 'section-page__back'
  back.href = '/'
  back.dataset.link = ''
  back.textContent = 'Menu'
  return back
}

function createCompletionPanel(teamState, sectionId) {
  const nextSection = (teamState?.sections ?? []).find(
    (section) => section.id !== sectionId && section.status === 'unlocked',
  )
  let message = 'The menu will show your next section.'
  if (teamState) {
    message = nextSection
      ? `${nextSection.title} is unlocked from the menu.`
      : 'Every section is complete.'
  }

  const link = document.createElement('a')
  link.className = 'btn btn--ghost'
  link.href = '/'
  link.dataset.link = ''
  link.textContent = 'Back to menu'

  return createEmptyState({
    title: 'Section complete',
    message,
    tone: 'solved',
    icon: 'check',
    action: link,
  })
}

/** The question the team is working on right now, for the progress strip. */
function activeQuestionId(content, kind, viewState) {
  const questions = content.questions ?? []
  if (kind === 'carousel') {
    const mains = questions.filter((question) => !question.parent_id)
    const index = Math.min(Math.max(viewState?.carouselIndex ?? 0, 0), mains.length - 1)
    return mains[index]?.id ?? null
  }
  if (kind === 'hops') {
    return questions.find((question) => question.status !== 'solved')?.id ?? null
  }
  const activeMain = questions.find(
    (question) => !question.parent_id && question.status !== 'solved',
  )
  if (!activeMain) return null
  const activeChild = questions.find(
    (question) => question.parent_id === activeMain.id && question.status !== 'solved',
  )
  return activeChild?.id ?? activeMain.id
}

function renderContent(root, session, content, context, options = {}) {
  const { viewState = null, actions = null, teamState = null } = options
  const isCurrent = context?.isCurrent ?? (() => true)
  const main = document.createElement('main')
  main.className = 'site-main'

  const page = document.createElement('div')
  page.className = 'page play-page'

  const head = document.createElement('header')
  head.className = 'section-page__head'
  const eyebrow = document.createElement('p')
  eyebrow.className = 'section-page__eyebrow'
  eyebrow.textContent = `Section ${pad(content.section?.sort_order ?? 1)}`
  const title = document.createElement('h1')
  title.className = 'section-page__title'
  title.textContent = content.section?.title ?? 'Section'
  head.append(eyebrow, title)

  const body = document.createElement('div')
  body.className = 'play-page__body'
  const kind = sectionKind(content)
  body.dataset.sectionKind = kind

  const strip = createProgressStrip(content.questions, {
    activeId: activeQuestionId(content, kind, viewState),
  })
  if (strip) body.append(strip)

  if (kind === 'carousel') body.append(createCarouselView(content, { actions, viewState }))
  else if (kind === 'sequence') body.append(createSequenceView(content, { actions }))
  else body.append(createHopsView(content, { actions }))

  if (isSectionComplete(content.questions)) {
    body.append(createCompletionPanel(teamState, content.section?.id))
  }

  page.append(createBackLink(), head, body)
  main.append(page)

  // The map icon appears only when a point is revealed (SPEC 5.1, T10).
  const map = content.map ?? null
  const mapPoints = Array.isArray(map?.points) ? map.points : []
  const mains = (content.questions ?? []).filter(
    (question) => !question.parent_id && (question.children_total ?? 0) > 0,
  )
  const mapComplete =
    mains.length > 0 && mains.every((mainQuestion) => mainQuestion.status === 'solved')

  const shell = createTeamShell(main, {
    teamName: session.user?.displayName || session.user?.username || 'Team',
    showMap: mapPoints.length > 0,
    onMap:
      mapPoints.length > 0
        ? () => {
            const overlay = createMapOverlay({
              map,
              complete: mapComplete,
              onClose: () => overlay.remove(),
            })
            shell.append(overlay)
            overlay.show()
          }
        : null,
    onLogout: () => {
      if (isCurrent()) endSession()
    },
  })
  root.replaceChildren(shell)
}

function focusAfterAction(root, questionId) {
  const card = root.querySelector(`[data-question-id="${questionId}"]`)
  const target =
    card?.querySelector('.question-card__feedback:not(:empty)') ??
    root.querySelector('.question-card .question-card__feedback:not(:empty)') ??
    card ??
    root.querySelector('.question-card')
  target?.focus?.()
}

/**
 * Route mount for `/section/:id/play`.
 * @param {HTMLElement} root
 * @param {{id: string}} params
 * @param {{isCurrent?: () => boolean}} [context]
 */
export function renderPlay(root, params, context = {}) {
  // An in-place re-render must not stack subscriptions on the same root.
  disposeCleanup(root)

  let disposed = false
  let unsubscribe = () => {}
  let refetchTimer = null

  function cleanup() {
    if (disposed) return
    disposed = true
    if (refetchTimer != null) {
      clearTimeout(refetchTimer)
      refetchTimer = null
    }
    unsubscribe()
  }

  withTeamSession(root, context, (session) => {
    if (disposed) return
    const isCurrent = context.isCurrent ?? (() => true)
    const teamName = session.user?.displayName || session.user?.username || 'Team'
    const viewState = { carouselIndex: 0 }
    let loadVersion = 0
    let content = null
    let loadedOnce = false
    let needsReconnectRefetch = false

    /** Coalesce a burst of realtime hints into one silent refetch. */
    function scheduleRefetch() {
      if (disposed || !isCurrent() || refetchTimer != null) return
      refetchTimer = setTimeout(() => {
        refetchTimer = null
        if (disposed || !isCurrent()) return
        load({ focus: captureFocus() })
      }, 50)
    }

    function handleRealtimeStatus(status) {
      if (disposed || !isCurrent()) return
      if (status === 'connected') {
        // Reconnected: rows may have changed while the channel was down.
        if (needsReconnectRefetch && loadedOnce) {
          needsReconnectRefetch = false
          scheduleRefetch()
        }
        return
      }

      // 'error' or 'unavailable': the stream is down; refetch when it may have
      // missed something and retry once the channel reconnects.
      needsReconnectRefetch = true
      if (!loadedOnce) return
      if (status === 'error') {
        createToast({ message: 'Live updates paused. Reconnecting...', tone: 'error' })
      }
      scheduleRefetch()
    }

    function questionCard(questionId) {
      return [...root.querySelectorAll('[data-question-id]')].find(
        (card) => card.dataset.questionId === questionId,
      )
    }

    /** Remember the focused card and any half-typed answer before a refetch. */
    function captureFocus() {
      const active = document.activeElement
      if (!active || !root.contains(active)) return null
      const card = active.closest?.('[data-question-id]')
      if (!card) return null
      const draft =
        active.tagName === 'INPUT'
          ? { value: active.value, start: active.selectionStart, end: active.selectionEnd }
          : null
      return { questionId: card.dataset.questionId, draft }
    }

    function restoreFocus(snapshot) {
      if (!snapshot) return
      const card = questionCard(snapshot.questionId)
      if (!card) return
      const input = card.querySelector('input:not([disabled])')
      if (snapshot.draft && input) {
        input.value = snapshot.draft.value
        input.focus()
        try {
          input.setSelectionRange(snapshot.draft.start, snapshot.draft.end)
        } catch {
          // Some input types do not support selection ranges.
        }
        return
      }
      const target = card.querySelector('.question-card__feedback:not(:empty)') ?? card
      target.focus?.()
    }

    const teamId = session.user?.id ?? null
    if (teamId && typeof realtime?.subscribeTeam === 'function') {
      unsubscribe =
        realtime.subscribeTeam(teamId, {
          onEvent: () => scheduleRefetch(),
          onStatus: handleRealtimeStatus,
        }) ?? (() => {})
    }

    function mount(node) {
      const main = document.createElement('main')
      main.className = 'site-main'
      const page = document.createElement('div')
      page.className = 'page play-page'
      page.append(createBackLink(), node)
      main.append(page)
      root.replaceChildren(
        createTeamShell(main, {
          teamName,
          onLogout: () => {
            if (isCurrent()) endSession()
          },
        }),
      )
      return page
    }

    const actions = {
      /** Handlers for one card: the RPC, then a refetch of the section. */
      forQuestion(question) {
        return {
          submit: (answer) => game.submitAnswer(question.id, answer),
          completeHop: () => game.completeStoryHop(question.id),
          requestPointing: () => game.requestPointing(question.id),
          settled: () => load({ focusQuestionId: question.id }),
        }
      },
    }

    async function load({ focusQuestionId = null, focus = null } = {}) {
      if (disposed) return
      const version = ++loadVersion
      const firstLoad = content === null
      if (firstLoad) {
        mount(createLoadingState({ title: 'Section', label: 'Loading section' }))
      }
      try {
        const next = await game.getSectionContent(params.id)
        if (version !== loadVersion || !isCurrent() || disposed) return
        loadedOnce = true
        if (next?.error === 'locked') {
          content = null
          mount(
            createLockedState({
              message: `${next.message ?? 'This section is locked.'} Solve the previous section to unlock it, or ask an organizer.`,
            }),
          )
          return
        }
        if (next?.error) {
          content = null
          mount(
            createEmptyState({
              title: 'Section not found',
              message: next.message ?? 'This section is not available.',
            }),
          )
          return
        }

        content = next
        // Section completion changes the menu/unlock state: refetch it so the
        // view can name the section that just unlocked.
        let teamState = null
        if (isSectionComplete(content.questions)) {
          teamState = await game.getTeamState().catch(() => null)
          if (version !== loadVersion || !isCurrent()) return
        }

        renderContent(root, session, content, context, { viewState, actions, teamState })
        if (focusQuestionId) focusAfterAction(root, focusQuestionId)
        else restoreFocus(focus)
      } catch {
        if (version !== loadVersion || !isCurrent() || disposed) return
        if (!firstLoad) {
          // Keep the last good card on screen; the action can be retried.
          createToast({
            message: 'Signal lost. Check your connection and retry.',
            tone: 'error',
          })
          return
        }
        mount(
          createErrorState({
            message: 'Could not load this section. Check your connection and retry.',
            onRetry: () => load(),
          }),
        )
      }
    }

    load()
  })

  registerCleanup(root, cleanup)
  return () => disposeCleanup(root)
}
