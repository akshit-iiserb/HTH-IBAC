/**
 * Contestant section intro + puzzle views (RF07, read-only stage).
 *
 * Both routes load through `game.getSectionContent(sectionId)` and render
 * entirely from that payload — titles, prompts, story pages, media and
 * progress all come from the adapter. The play layout is inferred from the
 * payload structure, never from slugs or fixed order:
 *
 *   - progression "open"                  -> riddle carousel (one card)
 *   - progression "sequential", no children -> hop viewer + breadcrumb
 *   - questions with children (any progression) -> chapter sequence view
 *
 * Answer / Continue / SOLVE / pointing controls are rendered DISABLED with
 * an "Answers open in the next stage." note. This ticket mutates nothing:
 * no handler here calls `game.submitAnswer`, `game.completeStoryHop` or
 * `game.requestPointing`. RF09 replaces the disabled controls (marked
 * `data-action="solve-answer"`, `data-action="continue-hop"` and
 * `data-action="request-pointing"`) with the real submission flows.
 * The map slot stays hidden for RF10; realtime refetch is RF12.
 */
import { auth, game } from '../lib/api/index.js'
import { renderMarkdown } from '../lib/markdown.js'
import { createBadge } from '../components/badge.js'
import { createButton, createIconButton } from '../components/button.js'
import { createIcon } from '../components/icon.js'
import { createInput } from '../components/input.js'
import { createSkeleton } from '../components/skeleton.js'
import { createSiteHeader } from '../components/site-header.js'
import { observeReveals } from './menu.js'

const NEXT_STAGE_NOTE = 'Answers open in the next stage.'

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.setAttribute('class', className)
  if (text != null) node.textContent = String(text)
  return node
}

function padNumeral(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '01'
  return String(Math.trunc(number)).padStart(2, '0')
}

function sectionIdOf(params) {
  return params?.id ?? params?.sectionId ?? ''
}

function navigateHome() {
  try {
    window.history.pushState({}, '', '/')
    const event = typeof PopStateEvent === 'function'
      ? new PopStateEvent('popstate')
      : new window.Event('popstate')
    window.dispatchEvent(event)
  } catch {
    window.location.href = '/'
  }
}

function statusBadge(status, labelOverride) {
  const labels = {
    available: 'Available',
    open: 'Open',
    unlocked: 'Unlocked',
    pending: 'Pending',
    solved: 'Solved',
    completed: 'Completed',
    failed: 'Failed',
    locked: 'Locked',
  }
  const label = labelOverride || labels[status] || (status ? String(status) : 'Open')
  const tone = status === 'solved' || status === 'completed'
    ? 'solved'
    : status === 'pending'
      ? 'pending'
      : status === 'failed' || status === 'error'
        ? 'failed'
        : status === 'locked'
          ? 'locked'
          : 'open'
  return createBadge({ status: tone, label, icon: tone === 'solved' ? 'check' : undefined })
}

function backToMenuLink(label = 'Back to menu') {
  const link = el('a', 'section-back-link', label)
  link.setAttribute('href', '/')
  link.setAttribute('data-link', '')
  const iconWrap = el('span', 'section-back-link__icon')
  iconWrap.setAttribute('aria-hidden', 'true')
  iconWrap.append(createIcon('chevron-left', { size: 16 }))
  link.prepend(iconWrap)
  return link
}

/* ------------------------------------------------------------------ shell */

function createSectionShell(root, { onLogout } = {}) {
  const skipLink = el('a', 'skip-link', 'Skip to content')
  skipLink.setAttribute('href', '#main')
  root.append(skipLink)

  const logoutButton = createButton({
    label: 'LOGOUT',
    variant: 'secondary',
    size: 'nav',
    className: 'site-header__action-btn',
    attrs: { 'data-action': 'logout' },
    onClick: () => { void onLogout?.() },
  })
  const header = createSiteHeader({ teamName: '', action: logoutButton })
  // Section pages have no hero to blend with: keep the header ground fully
  // opaque so scrolled content does not ghost through it.
  header.style.background = 'var(--bg)'
  root.append(header)

  // Best-effort team name in the header slot; content does not gate on it.
  try {
    Promise.resolve(auth?.getSession?.())
      .then((session) => {
        const user = session?.user
        const name = user?.displayName || user?.username || ''
        if (name && typeof header.setTeamName === 'function') header.setTeamName(name)
      })
      .catch(() => {})
  } catch { /* header simply stays nameless */ }

  const main = el('main', 'section-main')
  main.setAttribute('id', 'main')
  root.append(main)

  const wrap = el('div', 'wrap section-wrap')
  main.append(wrap)

  const content = el('div', 'section-content')
  content.setAttribute('data-section-content', '')
  wrap.append(content)

  // Map slot: stays hidden until RF10 mounts the overlay here.
  const mapSlot = el('div', 'section-map-slot')
  mapSlot.setAttribute('data-map-slot', '')
  mapSlot.setAttribute('hidden', '')
  mapSlot.setAttribute('aria-hidden', 'true')
  wrap.append(mapSlot)

  return {
    header,
    main,
    content,
    destroy() {
      try { header.destroy?.() } catch { /* already gone */ }
    },
  }
}

/* ------------------------------------------------------------- data loader */

function panelState(slot, live, { kind, heading, headingTag = 'h2', body, note, retry } = {}) {
  slot.replaceChildren()
  const panel = el('article', `hth-panel section-state section-state--${kind}`)
  panel.setAttribute('data-state', kind)
  const glyph = el('span', 'section-state__glyph')
  glyph.setAttribute('aria-hidden', 'true')
  glyph.append(createIcon(kind === 'locked' ? 'lock' : kind === 'error' ? 'info' : 'star', { size: 28 }))
  panel.append(glyph, el(headingTag, 'section-state__title', heading))
  if (body) panel.append(el('p', 'section-state__body', body))
  if (note) {
    const noteNode = el('p', 'section-state__note', note)
    noteNode.setAttribute('data-state-note', '')
    panel.append(noteNode)
  }
  const actions = el('div', 'section-state__actions')
  if (retry) {
    actions.append(createButton({
      label: 'Retry',
      variant: 'primary',
      attrs: { 'data-action': 'retry' },
      onClick: () => { void retry() },
    }))
  }
  actions.append(createButton({
    label: 'Back to menu',
    variant: 'secondary',
    href: '/',
    attrs: { 'data-link': '' },
  }))
  panel.append(actions)
  slot.append(panel)
  if (live) live.textContent = `${heading}${body ? `. ${body}` : ''}`
}

function mountSectionData(root, params, renderPayload) {
  const sectionId = sectionIdOf(params)
  let disposed = false
  let loggingOut = false
  let revealCleanup = null
  let loadVersion = 0

  async function handleLogout() {
    if (disposed || loggingOut) return
    loggingOut = true
    try {
      await auth?.logout?.()
    } catch { /* navigate home either way */ }
    if (!disposed) navigateHome()
  }

  const shell = createSectionShell(root, { onLogout: handleLogout })
  const { content } = shell

  const live = el('p', 'sr-only')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('data-live-region', '')
  content.append(live)

  const slot = el('div', 'section-view-slot')
  slot.setAttribute('data-view-slot', '')
  content.append(slot)

  async function load() {
    const version = ++loadVersion
    revealCleanup?.()
    revealCleanup = null
    slot.replaceChildren()
    const loading = el('div', 'section-loading')
    loading.setAttribute('data-loading', '')
    loading.setAttribute('aria-busy', 'true')
    const label = el('p', 'section-loading__label', 'Acquiring signal…')
    label.setAttribute('role', 'status')
    loading.append(label, createSkeleton({ lines: 3, count: 2, label: 'Loading section' }))
    slot.append(loading)
    live.textContent = 'Loading section…'

    let payload
    try {
      payload = await game.getSectionContent(sectionId)
    } catch {
      if (disposed || version !== loadVersion) return
      panelState(slot, live, {
        kind: 'error',
        heading: 'Signal lost',
        headingTag: 'h1',
        body: 'Signal lost. Check your connection and retry.',
        retry: load,
      })
      return
    }
    if (disposed || version !== loadVersion) return

    if (payload?.error === 'locked') {
      panelState(slot, live, {
        kind: 'locked',
        heading: 'Locked',
        headingTag: 'h1',
        body: payload.message || 'This section is locked for your team.',
        note: 'Solve every question in the previous section to unlock.',
      })
      return
    }
    if (payload?.error || !payload?.section) {
      panelState(slot, live, {
        kind: 'not_found',
        heading: 'Section not found',
        headingTag: 'h1',
        body: payload?.message || 'This section could not be found.',
      })
      return
    }

    slot.replaceChildren()
    renderPayload(slot, payload, live)
    revealCleanup = observeReveals(slot, () => !disposed)
  }

  void load()

  return () => {
    disposed = true
    loadVersion += 1
    revealCleanup?.()
    revealCleanup = null
    shell.destroy()
  }
}

/* ---------------------------------------------------------- shared pieces */

function mediaFigures(media) {
  const wrap = el('div', 'section-media-list')
  if (!Array.isArray(media)) return wrap
  for (const item of media) {
    if (!item?.url) continue
    const figure = el('figure', 'section-media')
    figure.setAttribute('data-media', '')
    const img = document.createElement('img')
    img.setAttribute('src', String(item.url))
    img.setAttribute('alt', item.alt != null ? String(item.alt) : '')
    img.setAttribute('loading', 'lazy')
    img.setAttribute('class', 'section-media__img')
    figure.append(img)
    wrap.append(figure)
  }
  return wrap
}

function proseBlock(className, markdown) {
  const node = el('div', className)
  node.append(renderMarkdown(markdown ?? ''))
  return node
}

function storyPanel(page) {
  const panel = el('article', 'section-story')
  panel.setAttribute('data-story-page', '')
  if (page?.id) panel.setAttribute('data-story-id', String(page.id))
  if (page?.title) panel.append(el('h3', 'section-story__title', page.title))
  const prose = proseBlock('section-prose', page?.body_md)
  prose.setAttribute('data-story-body', '')
  panel.append(prose)
  if (Array.isArray(page?.media) && page.media.length) panel.append(mediaFigures(page.media))
  return panel
}

function storyPanels(question) {
  const wrap = el('div', 'section-story-list')
  for (const page of question?.story_pages ?? []) wrap.append(storyPanel(page))
  return wrap
}

function attemptsMeter(question) {
  const wrap = el('div', 'section-attempts')
  wrap.setAttribute('data-attempts-meter', '')
  if (question?.max_attempts == null) {
    wrap.setAttribute('data-unlimited', 'true')
    wrap.setAttribute('role', 'img')
    wrap.setAttribute('aria-label', 'Unlimited attempts')
    const block = el('span', 'section-attempts__block section-attempts__block--unlimited', '∞')
    block.setAttribute('aria-hidden', 'true')
    wrap.append(block, el('span', 'section-attempts__text', 'Unlimited attempts'))
    return wrap
  }
  const max = Number(question.max_attempts) || 0
  const used = Number(question.attempts_used) || 0
  const left = Math.max(max - used, 0)
  wrap.setAttribute('role', 'img')
  wrap.setAttribute('aria-label', `${used} of ${max} attempts used`)
  const blocks = el('span', 'section-attempts__blocks')
  blocks.setAttribute('aria-hidden', 'true')
  const shown = Math.min(max, 12)
  for (let index = 0; index < shown; index += 1) {
    const block = el('span', `section-attempts__block${index < used ? ' is-used' : ''}`)
    blocks.append(block)
  }
  wrap.append(blocks)
  wrap.append(el(
    'span',
    'section-attempts__text',
    left > 0 ? `${left} ${left === 1 ? 'attempt' : 'attempts'} left` : 'No attempts left',
  ))
  return wrap
}

function reviewNote(question) {
  const note = typeof question?.review_note === 'string' ? question.review_note.trim() : ''
  if (!note) return null
  const wrap = el('div', 'section-review')
  wrap.setAttribute('data-review-note', '')
  wrap.append(el('p', 'section-review__label', 'Organizer note'))
  wrap.append(el('p', 'section-review__body', note))
  return wrap
}

function humanizeKey(key) {
  const cleaned = String(key).replace(/[_-]+/g, ' ').trim()
  return cleaned ? `${cleaned[0].toUpperCase()}${cleaned.slice(1)}` : cleaned
}

function valueText(value) {
  if (value == null) return ''
  if (typeof value === 'object') {
    try { return JSON.stringify(value) } catch { return String(value) }
  }
  return String(value)
}

/** Solution summary — rendered ONLY when the payload carries solution_meta. */
function solutionBlock(question) {
  const meta = question?.solution_meta
  if (!meta || typeof meta !== 'object') return null
  const entries = Object.entries(meta)
  if (!entries.length) return null
  const wrap = el('div', 'section-solution')
  wrap.setAttribute('data-solution-meta', '')
  wrap.append(el('p', 'section-solution__label', 'Solution'))
  const list = el('dl', 'section-solution__list')
  for (const [key, value] of entries) {
    list.append(el('dt', 'section-solution__term', humanizeKey(key)))
    list.append(el('dd', 'section-solution__value', valueText(value)))
  }
  wrap.append(list)
  return wrap
}

function inputIdFor(question) {
  return `answer-${String(question?.id ?? 'question').replace(/[^a-zA-Z0-9_-]/g, '-')}`
}

/**
 * Disabled answer/Continue controls (RF07 read-only stage).
 * RF09: wire the form submit to `game.submitAnswer(question.id, value)`,
 * the Continue button to `game.completeStoryHop(question.id)`, enable the
 * input/button per status, and drop the next-stage note.
 */
function answerControls(question) {
  const wrap = el('div', 'section-answer')
  wrap.setAttribute('data-answer-controls', '')
  wrap.setAttribute('data-question-id', String(question?.id ?? ''))

  if (!question?.requires_answer) {
    const note = el('p', 'section-next-stage', NEXT_STAGE_NOTE)
    note.setAttribute('data-next-stage-note', '')
    wrap.append(note)
    const row = el('div', 'section-answer__row')
    row.append(createButton({
      label: 'CONTINUE',
      variant: 'primary',
      disabled: true,
      attrs: {
        'data-action': 'continue-hop',
        'data-question-id': String(question?.id ?? ''),
        'data-next-stage-control': '',
      },
    }))
    wrap.append(row)
    return wrap
  }

  if (question?.answer_available === false) {
    const total = Number(question.children_total)
    const solved = Number(question.children_solved)
    const hasCounts = Number.isFinite(total) && Number.isFinite(solved) && total > 0
    const text = hasCounts && question?.parent_id == null && total > 0
      ? `${solved} of ${total} stops solved — solve every stop to unlock the main answer.`
      : 'Solve all sub-questions before the main answer unlocks.'
    const lockedLine = el('p', 'section-main-locked', text)
    lockedLine.setAttribute('data-main-answer-locked', '')
    wrap.append(lockedLine)
    return wrap
  }

  const note = el('p', 'section-next-stage', NEXT_STAGE_NOTE)
  note.setAttribute('data-next-stage-note', '')
  wrap.append(note)

  const form = el('form', 'section-answer__form')
  form.setAttribute('novalidate', '')
  form.setAttribute('data-answer-form', '')
  form.setAttribute('data-question-id', String(question?.id ?? ''))
  // RF09 replaces this inert guard with the real submission flow.
  form.addEventListener('submit', (event) => { event.preventDefault() })

  const field = createInput({
    id: inputIdFor(question),
    label: 'Your answer',
    disabled: true,
    placeholder: 'Answers open in the next stage',
    attrs: {
      'data-answer-input': '',
      'data-question-id': String(question?.id ?? ''),
      'data-next-stage-control': '',
    },
  })
  form.append(field)

  const row = el('div', 'section-answer__row')
  row.append(createButton({
    label: 'SOLVE',
    variant: 'primary',
    type: 'submit',
    disabled: true,
    attrs: {
      'data-action': 'solve-answer',
      'data-question-id': String(question?.id ?? ''),
      'data-next-stage-control': '',
    },
  }))
  form.append(row)
  wrap.append(form)
  return wrap
}

/**
 * Read-only pointing line. RF09: when a solved pointing question has
 * pointing_status "none", replace the disabled button with the real
 * `game.requestPointing(questionId)` action.
 */
function pointingBlock(question) {
  if (!question?.has_pointing_task || question.status !== 'solved') return null
  const wrap = el('div', 'section-pointing')
  const status = question.pointing_status ?? 'none'
  wrap.setAttribute('data-pointing-status', String(status))
  if (status === 'requested') {
    wrap.append(el('p', 'section-pointing__text', 'Pointing check requested.'))
  } else if (status === 'approved') {
    const bonus = Number(question.pointing_bonus)
    const suffix = Number.isFinite(bonus) && bonus > 0 ? ` +${bonus}` : ''
    wrap.append(el('p', 'section-pointing__text', `Pointing bonus approved.${suffix}`))
  } else if (status === 'rejected') {
    wrap.append(el('p', 'section-pointing__text', 'Pointing check rejected.'))
  } else {
    wrap.append(createButton({
      label: 'Request pointing check',
      variant: 'secondary',
      disabled: true,
      attrs: {
        'data-action': 'request-pointing',
        'data-question-id': String(question?.id ?? ''),
        'data-next-stage-control': '',
      },
    }))
  }
  return wrap
}

function questionCard(question, { active = false } = {}) {
  const card = el('article', 'hth-panel section-question-card reveal')
  card.setAttribute('data-question-card', '')
  card.setAttribute('data-question-id', String(question?.id ?? ''))
  card.setAttribute('data-status', String(question?.status ?? 'available'))
  if (active) card.setAttribute('data-active-question', '')

  const header = el('div', 'section-question-card__header')
  const titleBlock = el('div', 'section-question-card__titleblock')
  titleBlock.append(el('h2', 'section-question-card__title', question?.title ?? 'Untitled question'))
  header.append(titleBlock)
  header.append(statusBadge(question?.status))
  card.append(header)

  const meta = el('div', 'section-question-card__meta')
  if (typeof question?.points === 'number') {
    const points = el('span', 'section-question-card__points', `${question.points} pts`)
    points.setAttribute('data-points', '')
    meta.append(points)
  }
  meta.append(attemptsMeter(question))
  card.append(meta)

  if (Array.isArray(question?.story_pages) && question.story_pages.length) {
    card.append(storyPanels(question))
  }
  if (Array.isArray(question?.media) && question.media.length) {
    card.append(mediaFigures(question.media))
  }

  const prompt = proseBlock('section-prose section-question-card__prompt', question?.prompt_md)
  prompt.setAttribute('data-question-prompt', '')
  card.append(prompt)

  const review = reviewNote(question)
  if (review) card.append(review)

  const solution = solutionBlock(question)
  if (solution) card.append(solution)

  const pointing = pointingBlock(question)
  if (pointing) card.append(pointing)

  card.append(answerControls(question))
  return card
}

function progressStrip(mains) {
  if (!Array.isArray(mains) || !mains.length) return null
  const solved = mains.filter((q) => q.status === 'solved').length
  const wrap = el('div', 'section-progress-strip')
  wrap.setAttribute('data-progress-strip', '')

  const label = `${solved} of ${mains.length} solved`
  const blocks = el('div', 'section-progress__segments')
  blocks.setAttribute('role', 'img')
  blocks.setAttribute('aria-label', `Progress: ${label}`)
  for (const question of mains) {
    const segment = el('span', `section-progress__segment is-${question.status ?? 'available'}`)
    segment.setAttribute('data-progress-segment', '')
    segment.setAttribute('data-status', String(question.status ?? 'available'))
    segment.setAttribute('data-question-id', String(question.id ?? ''))
    segment.setAttribute('aria-hidden', 'true')
    blocks.append(segment)
  }
  wrap.append(blocks)

  const text = el('span', 'section-progress__text', label)
  text.setAttribute('aria-live', 'polite')
  text.setAttribute('data-progress-text', '')
  wrap.append(text)
  return wrap
}

/* ------------------------------------------------------------------ layouts */

/** Infer the play layout from payload structure (never slug/order). */
export function inferPlayLayout(payload) {
  const questions = Array.isArray(payload?.questions) ? payload.questions : []
  const mains = questions.filter((q) => !q.parent_id)
  const hasChildren = questions.some((q) => q.parent_id)
    || mains.some((q) => Number(q.children_total) > 0)
  if (hasChildren) return 'sequence'
  const progression = payload?.section?.progression
  if (progression === 'sequential') return 'hop'
  if (progression === 'open') return 'carousel'
  return 'carousel'
}

function renderCarousel(container, questions) {
  const wrap = el('div', 'section-carousel')
  wrap.setAttribute('data-carousel', '')
  wrap.setAttribute('data-layout', 'carousel')

  const live = el('p', 'sr-only')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('data-carousel-live', '')

  const cardSlot = el('div', 'section-carousel__card-slot')
  cardSlot.setAttribute('data-carousel-card-slot', '')

  const controls = el('div', 'section-carousel__controls')
  controls.setAttribute('data-carousel-controls', '')

  const prevButton = createIconButton({
    icon: 'chevron-left',
    ariaLabel: 'Previous question',
    className: 'section-carousel__btn',
    attrs: { 'data-carousel-prev': '' },
    onClick: () => goTo(index - 1),
  })
  const nextButton = createIconButton({
    icon: 'chevron-right',
    ariaLabel: 'Next question',
    className: 'section-carousel__btn',
    attrs: { 'data-carousel-next': '' },
    onClick: () => goTo(index + 1),
  })

  const dotsWrap = el('div', 'section-carousel__dots')
  dotsWrap.setAttribute('role', 'group')
  dotsWrap.setAttribute('aria-label', 'Choose question')
  const dots = questions.map((question, dotIndex) => {
    const dot = el('button', 'section-carousel__dot')
    dot.setAttribute('type', 'button')
    dot.setAttribute('data-carousel-dot', '')
    dot.setAttribute('data-index', String(dotIndex))
    dot.setAttribute(
      'aria-label',
      `Question ${dotIndex + 1}: ${question.title ?? 'Untitled'} (${question.status ?? 'available'})`,
    )
    const block = el('span', `section-carousel__dot-block${question.status === 'solved' ? ' is-solved' : ''}${question.status === 'failed' ? ' is-failed' : ''}`)
    block.setAttribute('aria-hidden', 'true')
    dot.append(block)
    dot.addEventListener('click', () => goTo(dotIndex))
    dotsWrap.append(dot)
    return dot
  })

  const counter = el('span', 'section-carousel__counter')
  counter.setAttribute('data-carousel-counter', '')
  counter.setAttribute('aria-hidden', 'true')

  controls.append(prevButton, dotsWrap, counter, nextButton)

  let index = questions.findIndex((q) => q.status === 'available' || q.status === 'pending')
  if (index < 0) index = 0

  function goTo(next) {
    if (!questions.length) return
    const clamped = Math.min(Math.max(next, 0), questions.length - 1)
    index = clamped
    const question = questions[index]
    cardSlot.replaceChildren(questionCard(question, { active: true }))
    dots.forEach((dot, dotIndex) => {
      const isActive = dotIndex === index
      dot.classList.toggle('is-active', isActive)
      if (isActive) dot.setAttribute('aria-current', 'true')
      else dot.removeAttribute('aria-current')
    })
    prevButton.disabled = index === 0
    nextButton.disabled = index === questions.length - 1
    counter.textContent = `${index + 1} / ${questions.length}`
    live.textContent = `Question ${index + 1} of ${questions.length}: ${question.title ?? ''}, ${question.status ?? 'available'}.`
  }

  wrap.append(live, cardSlot, controls)
  container.append(wrap)
  goTo(index)
  return wrap
}

function breadcrumbTrail(questions) {
  const nav = el('nav', 'section-breadcrumb')
  nav.setAttribute('aria-label', 'Breadcrumb')
  nav.setAttribute('data-breadcrumb', '')
  const list = el('ol', 'section-breadcrumb__list')
  questions.forEach((question, itemIndex) => {
    const item = el('li', 'section-breadcrumb__item')
    item.setAttribute('data-breadcrumb-item', '')
    item.setAttribute('data-question-id', String(question.id ?? ''))
    item.setAttribute('data-status', String(question.status ?? 'available'))
    if (itemIndex === questions.length - 1) item.setAttribute('aria-current', 'step')
    item.append(el('span', 'section-breadcrumb__label', question.title ?? 'Untitled hop'))
    if (itemIndex < questions.length - 1) {
      const separator = el('span', 'section-breadcrumb__separator', '/')
      separator.setAttribute('aria-hidden', 'true')
      item.append(separator)
    }
    list.append(item)
  })
  nav.append(list)
  return nav
}

function solvedHopDetails(question) {
  const details = el('details', 'section-solved-hop reveal')
  details.setAttribute('data-solved-hop', '')
  details.setAttribute('data-question-id', String(question.id ?? ''))

  const summary = el('summary', 'section-solved-hop__summary')
  const summaryTitle = el('span', 'section-solved-hop__title', question.title ?? 'Untitled hop')
  const chevron = el('span', 'section-solved-hop__chevron')
  chevron.setAttribute('aria-hidden', 'true')
  chevron.append(createIcon('chevron-down', { size: 18 }))
  summary.append(summaryTitle, statusBadge(question.status), chevron)
  details.append(summary)

  const body = el('div', 'section-solved-hop__body')
  if (Array.isArray(question.story_pages) && question.story_pages.length) {
    body.append(storyPanels(question))
  }
  if (Array.isArray(question.media) && question.media.length) {
    body.append(mediaFigures(question.media))
  }
  const prompt = proseBlock('section-prose', question.prompt_md)
  prompt.setAttribute('data-question-prompt', '')
  body.append(prompt)
  body.append(attemptsMeter(question))
  const review = reviewNote(question)
  if (review) body.append(review)
  const solution = solutionBlock(question)
  if (solution) body.append(solution)
  const pointing = pointingBlock(question)
  if (pointing) body.append(pointing)
  details.append(body)
  return details
}

function renderHopViewer(container, questions) {
  const wrap = el('div', 'section-hop-viewer')
  wrap.setAttribute('data-hop-viewer', '')
  wrap.setAttribute('data-layout', 'hop')
  wrap.append(breadcrumbTrail(questions))

  const currentIndex = questions.findIndex((q) => q.status !== 'solved')
  const current = currentIndex >= 0 ? questions[currentIndex] : null

  questions.forEach((question) => {
    if (question.status === 'solved') wrap.append(solvedHopDetails(question))
  })

  if (current) {
    wrap.append(questionCard(current, { active: true }))
    const hintText = current.status === 'failed'
      ? 'This hop is locked. Ask an organizer to reset it.'
      : current.requires_answer === false
        ? 'Continue when you are ready to move to the next hop.'
        : 'Solve this hop to reveal the next one.'
    const hint = el('p', 'section-next-hop', hintText)
    hint.setAttribute('data-next-hop-hint', '')
    wrap.append(hint)
  } else {
    const done = el('p', 'section-completed', 'Section completed.')
    done.setAttribute('data-section-completed', '')
    done.setAttribute('role', 'status')
    wrap.append(done)
  }

  container.append(wrap)
  return wrap
}

function renderSequenceView(container, questions) {
  const wrap = el('div', 'section-sequence')
  wrap.setAttribute('data-sequence-view', '')
  wrap.setAttribute('data-layout', 'sequence')

  const mains = questions.filter((q) => !q.parent_id)
  const childrenByParent = new Map()
  for (const question of questions) {
    if (!question.parent_id) continue
    if (!childrenByParent.has(question.parent_id)) childrenByParent.set(question.parent_id, [])
    childrenByParent.get(question.parent_id).push(question)
  }

  // Exactly one active sub-question card at a time, across the whole view:
  // the first unsolved child of the first main that still has one.
  let activeChild = null
  for (const main of mains) {
    if (main.status === 'solved') continue
    const candidate = (childrenByParent.get(main.id) ?? []).find((c) => c.status !== 'solved')
    if (candidate) {
      activeChild = candidate
      break
    }
  }

  mains.forEach((main, mainIndex) => {
    const chapter = el('section', 'section-chapter reveal')
    chapter.setAttribute('data-main-question', '')
    chapter.setAttribute('data-question-id', String(main.id ?? ''))

    const header = el('div', 'section-chapter__header')
    const titleBlock = el('div', 'section-chapter__titleblock')
    const eyebrow = el('p', 'section-chapter__eyebrow', `Chapter ${padNumeral(main.sort_order ?? mainIndex + 1)}`)
    titleBlock.append(eyebrow, el('h2', 'section-chapter__title', main.title ?? 'Untitled question'))
    header.append(titleBlock, statusBadge(main.status))
    chapter.append(header)

    const children = childrenByParent.get(main.id) ?? []
    const total = Number(main.children_total) || children.length
    const solvedCount = Number.isFinite(Number(main.children_solved)) && main.children_solved != null
      ? Number(main.children_solved)
      : children.filter((c) => c.status === 'solved').length
    if (total > 0) {
      const line = el('p', 'section-chapter__progress', `${solvedCount} of ${total} stops solved`)
      line.setAttribute('data-children-progress', '')
      chapter.append(line)
    }

    if (Array.isArray(main.story_pages) && main.story_pages.length) {
      chapter.append(storyPanels(main))
    }
    const prompt = proseBlock('section-prose section-chapter__prompt', main.prompt_md)
    prompt.setAttribute('data-question-prompt', '')
    chapter.append(prompt)
    if (Array.isArray(main.media) && main.media.length) {
      chapter.append(mediaFigures(main.media))
    }

    const solvedStops = children.filter((c) => c.status === 'solved')
    if (solvedStops.length) {
      const list = el('ul', 'section-stops')
      list.setAttribute('data-solved-stops', '')
      for (const stop of solvedStops) {
        const item = el('li', 'section-stops__item')
        item.setAttribute('data-stop-id', String(stop.id ?? ''))
        const iconWrap = el('span', 'section-stops__icon')
        iconWrap.setAttribute('aria-hidden', 'true')
        iconWrap.append(createIcon('check', { size: 14 }))
        item.append(iconWrap, el('span', 'section-stops__label', stop.title ?? 'Untitled stop'))
        list.append(item)
      }
      chapter.append(list)
    }

    if (activeChild && activeChild.parent_id === main.id) {
      chapter.append(questionCard(activeChild, { active: true }))
    } else {
      const candidate = children.find((c) => c.status !== 'solved')
      if (candidate) {
        const upNext = el('p', 'section-up-next', `Up next: ${candidate.title ?? 'Untitled stop'}`)
        upNext.setAttribute('data-up-next', '')
        upNext.setAttribute('data-question-id', String(candidate.id ?? ''))
        chapter.append(upNext)
      }
    }

    const solution = solutionBlock(main)
    if (solution) chapter.append(solution)

    const mainAnswer = el('div', 'section-main-answer')
    mainAnswer.setAttribute('data-main-answer', '')
    mainAnswer.setAttribute('data-question-id', String(main.id ?? ''))
    const review = reviewNote(main)
    if (review) mainAnswer.append(review)
    mainAnswer.append(answerControls(main))
    chapter.append(mainAnswer)

    wrap.append(chapter)
  })

  container.append(wrap)
  return wrap
}

/* ------------------------------------------------------------------- views */

function sectionHeaderBlock(payload, { showTitle = true } = {}) {
  const wrap = el('div', 'section-heading-block')
  const section = payload.section ?? {}
  const eyebrow = el('p', 'section-eyebrow', `Section ${padNumeral(section.sort_order)}`)
  wrap.append(eyebrow)
  if (showTitle) wrap.append(el('h1', 'section-title', section.title ?? 'Section'))
  return wrap
}

function renderIntroPayload(slot, payload) {
  const section = payload.section ?? {}
  const questions = Array.isArray(payload.questions) ? payload.questions : []
  const mains = questions.filter((q) => !q.parent_id)
  const solvedMains = mains.filter((q) => q.status === 'solved').length

  const back = el('div', 'section-back-row')
  back.append(backToMenuLink())
  slot.append(back, sectionHeaderBlock(payload))

  if (mains.length) {
    const meta = el('div', 'section-intro-meta')
    const allSolved = solvedMains === mains.length
    meta.append(statusBadge(allSolved ? 'completed' : 'unlocked'))
    const hint = el(
      'span',
      'section-intro-meta__hint',
      `${solvedMains} of ${mains.length} main questions solved`,
    )
    hint.setAttribute('data-section-progress-hint', '')
    meta.append(hint)
    slot.append(meta)
  }

  const guidelines = el('article', 'hth-panel section-guidelines reveal')
  guidelines.setAttribute('data-intro-guidelines', '')
  guidelines.setAttribute('aria-labelledby', 'section-guidelines-title')
  const guidelinesTitle = el('h2', 'section-guidelines__title', 'Guidelines')
  guidelinesTitle.setAttribute('id', 'section-guidelines-title')
  guidelines.append(guidelinesTitle)
  const introText = typeof section.intro_md === 'string' ? section.intro_md.trim() : ''
  if (introText) {
    const prose = proseBlock('section-prose section-guidelines__prose', section.intro_md)
    prose.setAttribute('data-guidelines-prose', '')
    guidelines.append(prose)
  } else {
    guidelines.append(el('p', 'section-guidelines__empty', 'No guidelines yet.'))
  }
  slot.append(guidelines)

  const actions = el('div', 'section-intro-actions')
  actions.setAttribute('data-intro-actions', '')
  actions.append(createButton({
    label: 'Start',
    variant: 'primary',
    href: `/section/${encodeURIComponent(section.id ?? '')}/play`,
    attrs: { 'data-link': '', 'data-action': 'start-section' },
  }))
  actions.append(createButton({
    label: 'Back to menu',
    variant: 'secondary',
    href: '/',
    attrs: { 'data-link': '' },
  }))
  slot.append(actions)
}

function renderPlayPayload(slot, payload, live) {
  const questions = Array.isArray(payload.questions) ? payload.questions : []
  const section = payload.section ?? {}

  const back = el('div', 'section-back-row')
  back.append(backToMenuLink())
  slot.append(back, sectionHeaderBlock(payload))

  if (!questions.length) {
    panelState(slot, live, {
      kind: 'empty',
      heading: 'Nothing here yet',
      body: 'No questions are available in this section yet.',
    })
    // panelState replaced the slot (wiped the heading above); restore the
    // section title as the screen h1 ahead of the empty panel.
    slot.prepend(sectionHeaderBlock(payload))
    return
  }

  const mains = questions.filter((q) => !q.parent_id)
  const strip = progressStrip(mains)
  if (strip) slot.append(strip)

  const layout = inferPlayLayout(payload)
  if (layout === 'sequence') renderSequenceView(slot, questions)
  else if (layout === 'hop') renderHopViewer(slot, questions)
  else renderCarousel(slot, questions)

  if (mains.length && mains.every((q) => q.status === 'solved')) {
    const done = el('p', 'section-completed', 'Section completed.')
    done.setAttribute('data-section-completed', '')
    done.setAttribute('role', 'status')
    slot.append(done)
    if (live) live.textContent = `${section.title ?? 'Section'} completed.`
  }
}

/* ------------------------------------------------------------------- routes */

export function renderSectionIntro(root, params) {
  return mountSectionData(root, params, (slot, payload) => renderIntroPayload(slot, payload))
}

export function renderSectionPlay(root, params) {
  return mountSectionData(root, params, (slot, payload, live) => renderPlayPayload(slot, payload, live))
}
