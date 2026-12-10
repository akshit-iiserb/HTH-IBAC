/**
 * Contestant section intro + puzzle views (RF07 read-only stage, RF09 live).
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
 * RF09 interaction: every answer form (`form[data-answer-form]`) submits via
 * `game.submitAnswer`, Continue hops via `game.completeStoryHop` and the
 * solved-only pointing CTA via `game.requestPointing`. While a mutation is
 * in flight its controls are disabled with `aria-busy` (double submits are
 * also refused by a loader-level guard). The result is announced in the
 * `[data-live-region]` and mirrored as a visible per-card feedback line;
 * the section is then refetched and re-rendered from the fresh payload.
 * Focus choice after a refetch: if the same question still has an enabled
 * input (a wrong answer with attempts left) focus returns to that input;
 * otherwise focus moves to the heading of the newly active question, or of
 * the submitted question when nothing new became active (solved/pending/
 * failed in the carousel, a solved hop's summary, a chapter title).
 * Carousel index and solved-hop expansion survive refetches via `uiState`.
 * The map overlay (RF10) mounts once per section screen: every successful
 * load/refetch syncs it (`syncMap` below) and toggles the header map button
 * by `hasMapPoints(payload.map)`. RF12 realtime: the team channel
 * (`team:<session user id>`, resolved via the auth adapter — never the
 * URL) calls the `refetchSection` handle on the loader cleanup (below),
 * which preserves carousel/focus and syncs an open overlay via
 * `update()`; it no-ops while a mutation is in flight (the mutation's own
 * refetch covers that hint). While disconnected, a 30s interval + focus
 * fallback refetches silently instead.
 */
import { auth, game, realtime } from '../lib/api/index.js'
import { wireRealtimeRefetch } from '../lib/api/realtime.js'
import { renderMarkdown } from '../lib/markdown.js'
import { createBadge } from '../components/badge.js'
import { createButton, createIconButton } from '../components/button.js'
import { createIcon } from '../components/icon.js'
import { createInput } from '../components/input.js'
import { createSkeleton } from '../components/skeleton.js'
import { createSiteHeader } from '../components/site-header.js'
import { createMapOverlay } from '../components/map-overlay.js'
import { showToast } from '../components/toast.js'
import { hasMapPoints, normalizeMap } from '../lib/map.js'
import { startHeartbeat } from './heartbeat.js'
import { observeReveals } from './menu.js'

const SIGNAL_LOST = 'Signal lost. Check your connection and retry.'
const TERMINAL_STATUSES = new Set(['solved', 'failed', 'pending', 'locked'])

/** A question can be attempted only while available and answerable. */
function isAnswerable(question) {
  if (!question?.requires_answer) return false
  if (question.answer_available === false) return false
  return !TERMINAL_STATUSES.has(question.status ?? 'available')
}

function sentence(text) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return ''
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

/**
 * Map an answer-engine result (`{result, attempts_left, points_awarded,
 * message}`) to live-region copy. Solved carries the server message plus
 * points; pending uses the fixed organizer copy; wrong appends attempts
 * left when finite (the server message already says so at zero, so it is
 * not repeated); locked explains why from the server message.
 */
function feedbackForAnswer(result = {}) {
  const message = typeof result?.message === 'string' ? result.message.trim() : ''
  const attemptsLeft = result?.attempts_left
  switch (result?.result) {
    case 'solved': {
      const points = Number(result.points_awarded)
      const base = sentence(message || 'Solved')
      return Number.isFinite(points) && points > 0
        ? `${base} +${points} ${points === 1 ? 'point' : 'points'}.`
        : base
    }
    case 'pending':
      return 'An organizer is checking your answer.'
    case 'wrong': {
      const base = sentence(message || 'Not quite')
      if (attemptsLeft === 0) {
        return /no attempts left/i.test(base) ? base : `${base} No attempts left.`
      }
      if (typeof attemptsLeft === 'number' && attemptsLeft > 0) {
        return `${base} ${attemptsLeft} ${attemptsLeft === 1 ? 'attempt' : 'attempts'} left.`
      }
      return base
    }
    case 'locked':
      return sentence(message || 'This question is locked.')
    default:
      return sentence(message || 'This question is locked.')
  }
}

/** Pointing results pend on an organizer too, but say so in pointing copy. */
function feedbackForPointing(result = {}) {
  if (result?.result === 'pending') {
    const message = typeof result.message === 'string' ? result.message.trim() : ''
    return sentence(message || 'Pointing check requested.')
  }
  return feedbackForAnswer(result)
}

/** True when every visible main question in a payload is solved. */
function payloadSectionComplete(payload) {
  const questions = Array.isArray(payload?.questions) ? payload.questions : []
  const mains = questions.filter((q) => q && !q.parent_id)
  return mains.length > 0 && mains.every((q) => q.status === 'solved')
}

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
  const header = createSiteHeader({ teamName: '', action: logoutButton, showMap: false })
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

  // Map slot lives in the header (RF10): the header wrapper carries
  // `[data-map-slot]` and stays hidden until the loader reveals it for a
  // payload with points. The overlay element itself is appended to the
  // route root by the loader, outside the re-rendered content slot.
  const mapSlot = header.mapSlot ?? null

  return {
    header,
    main,
    content,
    mapSlot,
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
  let lastPayload = null
  let mutationBusy = false
  // UI state that must survive refetches: carousel position, which solved
  // hops the team expanded, and the last visible feedback per question.
  const uiState = {
    carouselIndex: null,
    openSolvedHops: new Set(),
    feedbackByQuestion: new Map(),
  }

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
  const stopHeartbeat = startHeartbeat()

  // RF10 map overlay: created once, appended to the route root (outside
  // the re-rendered slot so refetches never destroy it), and kept in sync
  // by `syncMap` on every successful load/refetch. Opening simply shows
  // it — the payload is already fresh; `update()` refreshes it in place
  // when a refetch lands while it is open (the RF12 path).
  const mapOverlay = createMapOverlay({ map: null, complete: false })
  root.append(mapOverlay)
  const openMap = () => {
    if (!disposed) mapOverlay.show()
  }
  // Always-visible map affordance (user-directed): the button shows even
  // before the first point is revealed; the overlay renders its empty state.
  try { shell.header.setMapVisible?.(true, openMap) } catch { /* header gone */ }
  function syncMap(payload) {
    const map = normalizeMap(payload?.map)
    const titles = {}
    for (const question of Array.isArray(payload?.questions) ? payload.questions : []) {
      if (question && !question.parent_id && question.id && question.title) {
        titles[String(question.id)] = String(question.title)
      }
    }
    mapOverlay.update({
      map,
      complete: payload ? payloadSectionComplete(payload) : false,
      titles,
    })
    try {
      shell.header.setMapVisible?.(true, openMap)
    } catch { /* header without the RF10 slot stays map-less */ }
    return map
  }

  const live = el('p', 'sr-only')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('data-live-region', '')
  content.append(live)

  const slot = el('div', 'section-view-slot')
  slot.setAttribute('data-view-slot', '')
  content.append(slot)

  function renderFromPayload(payload) {
    revealCleanup?.()
    revealCleanup = null
    slot.replaceChildren()
    renderPayload(slot, payload, live, actions, uiState)
    revealCleanup = observeReveals(slot, () => !disposed)
  }

  function questionSelector(questionId) {
    return `[data-question-id="${String(questionId).replace(/"/g, '')}"]`
  }

  function headingFor(questionId) {
    if (!questionId) return null
    const sel = questionSelector(questionId)
    return slot.querySelector(`[data-question-card]${sel} .section-question-card__title`)
      ?? slot.querySelector(`[data-active-question]${sel} .section-question-card__title`)
      ?? slot.querySelector(`[data-main-question]${sel} .section-chapter__title`)
      ?? slot.querySelector(`[data-solved-hop]${sel} summary`)
      ?? slot.querySelector(`${sel} h1, ${sel} h2, ${sel} h3`)
  }

  /**
   * Focus choice after a refetch (also the RF12 silent-refetch path):
   * same question still answerable -> its input; else the heading of the
   * newly active question; else the submitted question's heading/summary;
   * else the first enabled answer input now on screen.
   */
  function restoreFocus(questionId, mode = 'auto') {
    // While the map overlay is open the focus trap owns focus; a refetch
    // refreshes it via `syncMap` instead of stealing focus back to a card.
    if (mapOverlay.isOpen()) return
    if (disposed || !questionId) return
    const sel = questionSelector(questionId)
    const sameInput = mode === 'heading'
      ? null
      : slot.querySelector(`[data-answer-input]${sel}`)
    if (sameInput && !sameInput.disabled) {
      sameInput.focus()
      return
    }
    const activeCard = slot.querySelector('[data-active-question]')
    const activeId = activeCard?.getAttribute('data-question-id')
    if (activeId && activeId !== String(questionId)) {
      const activeHeading = headingFor(activeId)
      if (activeHeading) { activeHeading.focus(); return }
    }
    const heading = headingFor(questionId)
    if (heading) { heading.focus(); return }
    const firstEnabled = slot.querySelector('[data-answer-input]:not([disabled])')
    if (firstEnabled) firstEnabled.focus()
  }

  /** Drop stored feedback that no longer matches the fresh question status. */
  function pruneFeedback(payload) {
    const byId = new Map((payload?.questions ?? []).map((q) => [String(q.id), q]))
    for (const [questionId, entry] of [...uiState.feedbackByQuestion.entries()]) {
      const question = byId.get(questionId)
      if (!question) { uiState.feedbackByQuestion.delete(questionId); continue }
      if (entry.kind === 'pending' && question.status !== 'pending') {
        uiState.feedbackByQuestion.delete(questionId)
      } else if (entry.kind === 'solved' && question.status !== 'solved') {
        uiState.feedbackByQuestion.delete(questionId)
      } else if (entry.kind === 'wrong' && question.status !== 'available' && question.status !== 'failed') {
        uiState.feedbackByQuestion.delete(questionId)
      }
    }
  }

  /**
   * Silent refetch: reload section content and re-render in place (no
   * skeleton flash), preserving `uiState`. On transport failure the last
   * payload is re-rendered (controls restored) and the failure announced;
   * `false` is returned. When the refetch completes a section, team state
   * is refetched so menu totals/locks are fresh on navigation back.
   *
   * RF12 hook: realtime hints should call `refetchSection` (exposed on the
   * loader cleanup and on `slot`); it needs no arguments.
   */
  async function refetchSection({ announce = '', focusQuestionId = null, focusMode = 'auto' } = {}) {
    if (disposed) return false
    // External (RF12) refetches capture the focused question so the rebuilt
    // DOM can return focus to its input/heading instead of dropping it.
    if (!focusQuestionId) {
      try {
        const holder = document.activeElement?.closest?.('[data-question-id]')
        if (holder && slot.contains(holder)) {
          focusQuestionId = holder.getAttribute('data-question-id')
        }
      } catch { /* focus simply stays where the browser puts it */ }
    }
    const version = ++loadVersion
    const wasComplete = payloadSectionComplete(lastPayload)
    let payload
    try {
      payload = await game.getSectionContent(sectionId)
    } catch {
      if (disposed || version !== loadVersion) return false
      if (lastPayload?.section) renderFromPayload(lastPayload)
      live.textContent = announce ? `${announce} ${SIGNAL_LOST}` : SIGNAL_LOST
      restoreFocus(focusQuestionId, focusMode)
      return false
    }
    if (disposed || version !== loadVersion) return false

    if (payload?.error === 'locked') {
      lastPayload = null
      syncMap(null)
      panelState(slot, live, {
        kind: 'locked',
        heading: 'Locked',
        headingTag: 'h1',
        body: payload.message || 'This section is locked for your team.',
        note: 'Solve every question in the previous section to unlock.',
      })
      return false
    }
    if (payload?.error || !payload?.section) {
      lastPayload = null
      syncMap(null)
      panelState(slot, live, {
        kind: 'not_found',
        heading: 'Section not found',
        headingTag: 'h1',
        body: payload?.message || 'This section could not be found.',
      })
      return false
    }

    lastPayload = payload
    pruneFeedback(payload)
    syncMap(payload)
    renderFromPayload(payload)
    if (announce) live.textContent = announce
    restoreFocus(focusQuestionId, focusMode)

    if (!wasComplete && payloadSectionComplete(payload)) {
      try { await game.getTeamState() } catch { /* menu refetches on mount anyway */ }
      if (!disposed && announce) live.textContent = announce
    }
    return true
  }

  function setBusy(controls, busy, busyElement) {
    for (const control of controls) {
      try { control.disabled = busy } catch { /* detached control */ }
    }
    if (busyElement) {
      if (busy) busyElement.setAttribute('aria-busy', 'true')
      else busyElement.removeAttribute('aria-busy')
    }
  }

  async function runMutation({ questionId, call, feedback, controls, busyElement, storeFeedbackKind = null }) {
    if (disposed || mutationBusy) return
    mutationBusy = true
    setBusy(controls, true, busyElement)
    let result
    try {
      result = await call()
    } catch {
      mutationBusy = false
      setBusy(controls, false, busyElement)
      if (!disposed) {
        live.textContent = SIGNAL_LOST
        showToast(SIGNAL_LOST, { tone: 'error' })
      }
      return
    }
    if (disposed) { mutationBusy = false; return }
    const text = feedback(result)
    if (storeFeedbackKind && result?.result) {
      uiState.feedbackByQuestion.set(String(questionId), { kind: storeFeedbackKind(result), text })
    }
    await refetchSection({ announce: text, focusQuestionId: questionId })
    mutationBusy = false
  }

  const actions = {
    announce(message) {
      if (!disposed) live.textContent = message
    },
    submitAnswer(question, { value, form, field, button }) {
      const input = field?.input ?? form?.querySelector?.('[data-answer-input]')
      return runMutation({
        questionId: question.id,
        call: () => game.submitAnswer(question.id, String(value ?? '').trim()),
        feedback: feedbackForAnswer,
        controls: [input, button].filter(Boolean),
        busyElement: form,
        storeFeedbackKind: (result) => result.result,
      })
    },
    completeHop(question, { button }) {
      return runMutation({
        questionId: question.id,
        call: () => game.completeStoryHop(question.id),
        feedback: feedbackForAnswer,
        controls: [button].filter(Boolean),
        busyElement: button,
        storeFeedbackKind: (result) => result.result,
      })
    },
    requestPointing(question, { button }) {
      return runMutation({
        questionId: question.id,
        call: () => game.requestPointing(question.id),
        feedback: feedbackForPointing,
        controls: [button].filter(Boolean),
        busyElement: button,
      })
    },
  }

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
      syncMap(null)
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
      syncMap(null)
      panelState(slot, live, {
        kind: 'not_found',
        heading: 'Section not found',
        headingTag: 'h1',
        body: payload?.message || 'This section could not be found.',
      })
      return
    }

    lastPayload = payload
    syncMap(payload)
    renderFromPayload(payload)
  }

  void load()

  let disposeRealtime = null
  const cleanup = () => {
    disposed = true
    loadVersion += 1
    try { stopHeartbeat() } catch { /* already stopped */ }
    try { disposeRealtime?.() } catch { /* subscription already gone */ }
    disposeRealtime = null
    revealCleanup?.()
    revealCleanup = null
    try { mapOverlay.destroy() } catch { /* overlay already gone */ }
    shell.destroy()
  }
  // RF12: realtime hints call this silent refetch (no skeleton, keeps
  // carousel index / hop expansion / focus in `uiState`). Also on `slot`
  // for callers that only hold the section content element.
  cleanup.refetchSection = () => (mutationBusy || disposed ? Promise.resolve(false) : refetchSection())
  // RF12 wiring: subscribe to the team channel keyed by the session user
  // id from the auth adapter (never a URL parameter). Hints are debounced
  // by the wiring helper and land here, so a hint during a mutation is a
  // no-op — the mutation's own refetch covers it. While disconnected the
  // helper runs the 30s interval + focus fallback through the same path.
  try {
    Promise.resolve()
      .then(() => auth?.getSession?.())
      .then((session) => {
        if (disposed || disposeRealtime) return
        const teamId = session?.user?.id ? String(session.user.id) : null
        disposeRealtime = wireRealtimeRefetch({
          subscribe: (handlers) =>
            teamId && typeof realtime?.subscribeTeam === 'function'
              ? realtime.subscribeTeam(teamId, handlers)
              : null,
          refetch: () => cleanup.refetchSection(),
          fallbackWhileDisconnectedOnly: true,
        })
      })
      .catch(() => {
        if (!disposed && !disposeRealtime) {
          disposeRealtime = wireRealtimeRefetch({
            subscribe: null,
            refetch: () => cleanup.refetchSection(),
            fallbackWhileDisconnectedOnly: true,
          })
        }
      })
  } catch { /* realtime simply stays unwired; the initial load still runs */ }
  cleanup.refetch = cleanup.refetchSection
  cleanup.refresh = cleanup.refetchSection
  slot.refetchSection = cleanup.refetchSection
  content.refetchSection = cleanup.refetchSection
  // RF10/RF12 handles: the live overlay instance and its opener. RF12
  // realtime hints only need `refetchSection` — it syncs the open overlay
  // through `update()` and toggles the header icon from the fresh payload.
  cleanup.mapOverlay = mapOverlay
  cleanup.openMap = openMap
  cleanup.syncMap = syncMap
  slot.mapOverlay = mapOverlay
  content.mapOverlay = mapOverlay
  return cleanup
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

function storyPanel(page, headingTag = 'h3') {
  const panel = el('article', 'section-story')
  panel.setAttribute('data-story-page', '')
  if (page?.id) panel.setAttribute('data-story-id', String(page.id))
  if (page?.title) panel.append(el(headingTag, 'section-story__title', page.title))
  const prose = proseBlock('section-prose', page?.body_md)
  prose.setAttribute('data-story-body', '')
  panel.append(prose)
  if (Array.isArray(page?.media) && page.media.length) panel.append(mediaFigures(page.media))
  return panel
}

function storyPanels(question, headingTag = 'h3') {
  const wrap = el('div', 'section-story-list')
  for (const page of question?.story_pages ?? []) wrap.append(storyPanel(page, headingTag))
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

/** Visible mirror of the last result for this question (live region copy). */
function feedbackLine(question, uiState) {
  const entry = uiState?.feedbackByQuestion?.get(String(question?.id ?? ''))
  if (!entry?.text) return null
  const line = el('p', `section-answer-feedback section-answer-feedback--${entry.kind}`, entry.text)
  line.setAttribute('data-answer-feedback', '')
  line.setAttribute('data-question-id', String(question?.id ?? ''))
  line.setAttribute('data-feedback-kind', String(entry.kind))
  return line
}

/**
 * Answer / Continue controls (RF09). Forms submit through the loader
 * `actions` (busy guard, adapter call, refetch, feedback); a blank answer
 * is refused here so it can never consume an attempt. Inputs are disabled
 * while the question is pending review, solved, failed or locked.
 */
function answerControls(question, actions, uiState) {
  const wrap = el('div', 'section-answer')
  wrap.setAttribute('data-answer-controls', '')
  wrap.setAttribute('data-question-id', String(question?.id ?? ''))

  const feedback = feedbackLine(question, uiState)
  if (feedback) wrap.append(feedback)

  if (!question?.requires_answer) {
    const row = el('div', 'section-answer__row')
    const button = createButton({
      label: 'CONTINUE',
      variant: 'primary',
      disabled: !actions || TERMINAL_STATUSES.has(question?.status ?? 'available'),
      attrs: {
        'data-action': 'continue-hop',
        'data-question-id': String(question?.id ?? ''),
      },
      onClick: actions
        ? () => { void actions.completeHop(question, { button, wrap }) }
        : undefined,
    })
    row.append(button)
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

  const canAnswer = Boolean(actions) && isAnswerable(question)
  // The visible feedback line already carries this copy after a submit;
  // the hint only fills in for a card first rendered in that state.
  const hasFeedback = Boolean(uiState?.feedbackByQuestion?.has(String(question?.id ?? '')))
  const statusHint = hasFeedback
    ? ''
    : question.status === 'pending'
      ? 'An organizer is checking your answer.'
      : question.status === 'failed'
        ? 'No attempts left. Ask an organizer.'
        : ''

  const field = createInput({
    id: inputIdFor(question),
    label: 'Your answer',
    disabled: !canAnswer,
    placeholder: 'Type your answer',
    hint: statusHint,
    attrs: {
      'data-answer-input': '',
      'data-question-id': String(question?.id ?? ''),
    },
  })
  field.input?.addEventListener('input', () => { field.clearError?.() })

  const solveButton = createButton({
    label: 'SOLVE',
    variant: 'primary',
    type: 'submit',
    disabled: !canAnswer,
    attrs: {
      'data-action': 'solve-answer',
      'data-question-id': String(question?.id ?? ''),
    },
  })

  const form = el('form', 'section-answer__form')
  form.setAttribute('novalidate', '')
  form.setAttribute('data-answer-form', '')
  form.setAttribute('data-question-id', String(question?.id ?? ''))
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!actions) return
    const value = field.input?.value ?? ''
    if (!String(value).trim()) {
      field.setError?.('Enter an answer.')
      actions.announce?.('Enter an answer.')
      return
    }
    field.clearError?.()
    void actions.submitAnswer(question, { value, form, field, button: solveButton })
  })
  form.append(field)

  const row = el('div', 'section-answer__row')
  row.append(solveButton)
  form.append(row)
  wrap.append(form)
  return wrap
}

/**
 * Pointing line. The CTA exists only on a solved pointing question with
 * pointing_status "none" (payload gating from RF07); after a request the
 * refetched payload carries "requested"/"approved" read-only text instead.
 */
function pointingBlock(question, actions) {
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
    const button = createButton({
      label: 'Request pointing check',
      variant: 'secondary',
      disabled: !actions,
      attrs: {
        'data-action': 'request-pointing',
        'data-question-id': String(question?.id ?? ''),
      },
      onClick: actions
        ? () => { void actions.requestPointing(question, { button, wrap }) }
        : undefined,
    })
    wrap.append(button)
  }
  return wrap
}

function questionCard(question, { active = false, actions, uiState } = {}) {
  const card = el('article', 'hth-panel section-question-card reveal')
  card.setAttribute('data-question-card', '')
  card.setAttribute('data-question-id', String(question?.id ?? ''))
  card.setAttribute('data-status', String(question?.status ?? 'available'))
  if (active) card.setAttribute('data-active-question', '')

  const header = el('div', 'section-question-card__header')
  const titleBlock = el('div', 'section-question-card__titleblock')
  const title = el('h2', 'section-question-card__title', question?.title ?? 'Untitled question')
  // Programmatic focus target after a refetch (see restoreFocus in loader).
  title.setAttribute('tabindex', '-1')
  titleBlock.append(title)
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

  const pointing = pointingBlock(question, actions)
  if (pointing) card.append(pointing)

  card.append(answerControls(question, actions, uiState))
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

function renderCarousel(container, questions, actions, uiState) {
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

  // Preserve the carousel position across refetches (RF09); only the first
  // mount falls back to the first available/pending card.
  let index = uiState?.carouselIndex != null
    ? Math.min(Math.max(uiState.carouselIndex, 0), Math.max(questions.length - 1, 0))
    : questions.findIndex((q) => q.status === 'available' || q.status === 'pending')
  if (index < 0) index = 0

  function goTo(next) {
    if (!questions.length) return
    const clamped = Math.min(Math.max(next, 0), questions.length - 1)
    index = clamped
    if (uiState) uiState.carouselIndex = clamped
    const question = questions[index]
    cardSlot.replaceChildren(questionCard(question, { active: true, actions, uiState }))
    // Carousel swaps are user-initiated and already in view: the loader's
    // reveal observer only saw the mount-time card, so mark the swapped
    // card revealed or it would sit at opacity 0 (found via RF09 browser QA).
    cardSlot.firstElementChild?.classList.add('in')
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

function solvedHopDetails(question, actions, uiState) {
  const details = el('details', 'section-solved-hop reveal')
  details.setAttribute('data-solved-hop', '')
  details.setAttribute('data-question-id', String(question.id ?? ''))
  if (uiState?.openSolvedHops?.has(String(question.id ?? ''))) {
    details.setAttribute('open', '')
  }
  details.addEventListener('toggle', () => {
    if (!uiState?.openSolvedHops) return
    if (details.open) uiState.openSolvedHops.add(String(question.id ?? ''))
    else uiState.openSolvedHops.delete(String(question.id ?? ''))
  })

  const summary = el('summary', 'section-solved-hop__summary')
  const summaryTitle = el('span', 'section-solved-hop__title', question.title ?? 'Untitled hop')
  const chevron = el('span', 'section-solved-hop__chevron')
  chevron.setAttribute('aria-hidden', 'true')
  chevron.append(createIcon('chevron-down', { size: 18 }))
  summary.append(summaryTitle, statusBadge(question.status), chevron)
  details.append(summary)

  const body = el('div', 'section-solved-hop__body')
  if (Array.isArray(question.story_pages) && question.story_pages.length) {
    // No question-card <h2> precedes these inside the collapsed hop, so the
    // story titles take the h2 slot (avoids an h1 -> h3 heading skip).
    body.append(storyPanels(question, 'h2'))
  }
  if (Array.isArray(question.media) && question.media.length) {
    body.append(mediaFigures(question.media))
  }
  const prompt = proseBlock('section-prose', question.prompt_md)
  prompt.setAttribute('data-question-prompt', '')
  body.append(prompt)
  body.append(attemptsMeter(question))
  const hopFeedback = feedbackLine(question, uiState)
  if (hopFeedback) body.append(hopFeedback)
  const review = reviewNote(question)
  if (review) body.append(review)
  const solution = solutionBlock(question)
  if (solution) body.append(solution)
  const pointing = pointingBlock(question, actions)
  if (pointing) body.append(pointing)
  details.append(body)
  return details
}

function renderHopViewer(container, questions, actions, uiState) {
  const wrap = el('div', 'section-hop-viewer')
  wrap.setAttribute('data-hop-viewer', '')
  wrap.setAttribute('data-layout', 'hop')
  wrap.append(breadcrumbTrail(questions))

  const currentIndex = questions.findIndex((q) => q.status !== 'solved')
  const current = currentIndex >= 0 ? questions[currentIndex] : null

  questions.forEach((question) => {
    if (question.status === 'solved') wrap.append(solvedHopDetails(question, actions, uiState))
  })

  if (current) {
    wrap.append(questionCard(current, { active: true, actions, uiState }))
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

function renderSequenceView(container, questions, actions, uiState) {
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
    const chapterTitle = el('h2', 'section-chapter__title', main.title ?? 'Untitled question')
    chapterTitle.setAttribute('tabindex', '-1')
    titleBlock.append(eyebrow, chapterTitle)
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
      chapter.append(questionCard(activeChild, { active: true, actions, uiState }))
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
    mainAnswer.append(answerControls(main, actions, uiState))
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
  slot.append(actions)
}

function renderPlayPayload(slot, payload, live, actions, uiState) {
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
  if (layout === 'sequence') renderSequenceView(slot, questions, actions, uiState)
  else if (layout === 'hop') renderHopViewer(slot, questions, actions, uiState)
  else renderCarousel(slot, questions, actions, uiState)

  if (mains.length && mains.every((q) => q.status === 'solved')) {
    // The hop viewer already renders its own completion line; avoid a duplicate.
    if (!slot.querySelector('[data-section-completed]')) {
      const done = el('p', 'section-completed', 'Section completed.')
      done.setAttribute('data-section-completed', '')
      done.setAttribute('role', 'status')
      slot.append(done)
    }
    if (live) live.textContent = `${section.title ?? 'Section'} completed.`
  }
}

/* ------------------------------------------------------------------- routes */

export function renderSectionIntro(root, params) {
  return mountSectionData(root, params, (slot, payload) => renderIntroPayload(slot, payload))
}

export function renderSectionPlay(root, params) {
  return mountSectionData(
    root,
    params,
    (slot, payload, live, actions, uiState) => renderPlayPayload(slot, payload, live, actions, uiState),
  )
}
