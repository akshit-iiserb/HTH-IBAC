/**
 * Hunt menu (RF07): the signed-in `/` body inside the RF05 shell.
 *
 * Renders the sections returned by `game.getTeamState()` in payload order:
 * a figure numeral, the section title from the adapter, a mono status badge
 * (locked / unlocked / completed, icon + text) and, when the payload carries
 * per-section progress, a solved/points hint. Unlocked and completed cards
 * link to the section intro; locked cards are dimmed articles (never links)
 * that name the previous section in their unlock explanation. A totals line
 * (solves / points) renders when the payload provides totals.
 *
 * Loading (skeleton), empty and error (+retry) states are all rendered here.
 * RF12 realtime: the signed-in team channel (`team:<id>`, id from the
 * session — threaded by the home gate, never from the URL) triggers a
 * debounced `refetchMenuSilent()`; events are hints only. While the
 * channel is not connected a 30s interval + focus fallback refetches
 * silently instead. The subscription is torn down in the cleanup below.
 *
 * Map (RF10): the menu does not own a header, so the host (home shell)
 * passes `onMapAvailableChange({available, teamState, openMap})`. The menu
 * calls it after every load with `available` from `teamState.map`, and the
 * host toggles its header map button with the supplied `openMap` handler.
 * Opening fetches `getSectionContent` for every unlocked section and
 * merges the payloads (`mergeMapPayloads`, the pre-redo T10 approach);
 * a silent refetch refreshes an already-open overlay via `update()`.
 */
import { auth, game, realtime } from '../lib/api/index.js'
import { wireRealtimeRefetch } from '../lib/api/realtime.js'
import { createBadge } from '../components/badge.js'
import { createButton } from '../components/button.js'
import { createIcon } from '../components/icon.js'
import { createMapOverlay } from '../components/map-overlay.js'
import { createSkeleton } from '../components/skeleton.js'
import { showToast } from '../components/toast.js'
import { hasMapPoints, mergeMapPayloads, normalizeMap } from '../lib/map.js'

function padNumeral(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '00'
  return String(Math.trunc(number)).padStart(2, '0')
}

function sectionNumeral(section, index) {
  return padNumeral(section?.sort_order ?? index + 1)
}

/** Icon + text badge for a menu section status, from the payload alone. */
export function menuStatusBadge(status) {
  if (status === 'locked') return createBadge({ status: 'locked', label: 'Locked' })
  if (status === 'completed') {
    return createBadge({ status: 'solved', label: 'Completed', icon: 'check' })
  }
  if (status === 'unlocked') return createBadge({ status: 'open', label: 'Unlocked' })
  const label = status ? `${String(status)[0].toUpperCase()}${String(status).slice(1)}` : 'Open'
  return createBadge({ status: 'open', label })
}

function firstNumber(...values) {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return null
}

/**
 * Optional per-section progress hint. The current adapter only carries
 * hunt-wide totals, so this renders nothing unless a payload adds
 * per-section solved/points fields.
 */
function progressHint(section) {
  const progress = section?.progress && typeof section.progress === 'object' ? section.progress : {}
  const solved = firstNumber(
    section?.solved_count, section?.solved, progress.solved_count, progress.solved,
  )
  const total = firstNumber(
    section?.total_count, section?.total, section?.main_total, progress.total_count, progress.total,
  )
  const points = firstNumber(
    section?.points_awarded, section?.points, progress.points_awarded, progress.points,
  )
  const parts = []
  if (solved != null && total != null) parts.push(`${solved} of ${total} solved`)
  else if (solved != null) parts.push(`${solved} solved`)
  if (points != null) parts.push(`${points} pts`)
  return parts.join(' · ')
}

function totalsLine(totals) {
  if (!totals || typeof totals !== 'object') return ''
  const parts = []
  if (typeof totals.solved_count === 'number') {
    parts.push(`${totals.solved_count} ${totals.solved_count === 1 ? 'solve' : 'solves'}`)
  }
  if (typeof totals.points === 'number') parts.push(`${totals.points} points`)
  return parts.join(' · ')
}

/** Observe `.reveal` elements inside a container; adds `.in` as they enter. */
export function observeReveals(container, isCurrent = () => true) {
  const elements = [...container.querySelectorAll('.reveal:not(.in)')]
  if (!elements.length) return () => {}
  if (typeof IntersectionObserver === 'undefined') {
    for (const element of elements) element.classList.add('in')
    return () => {}
  }
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('in')
        observer.unobserve(entry.target)
      }
    }
  }, { threshold: 0.08 })
  for (const element of elements) {
    if (isCurrent()) observer.observe(element)
    else element.classList.add('in')
  }
  return () => observer.disconnect()
}

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.setAttribute('class', className)
  if (text != null) node.textContent = String(text)
  return node
}

function buildSectionCard(section, index, previous) {
  const locked = section?.status === 'locked'
  const numeral = sectionNumeral(section, index)

  const body = el('div', 'hunt-menu__body')
  const title = el('h2', 'hunt-menu__title', section?.title ?? 'Untitled section')
  body.append(title)

  const meta = el('div', 'hunt-menu__meta')
  meta.append(menuStatusBadge(section?.status))
  body.append(meta)

  const hint = progressHint(section)
  if (hint) body.append(el('p', 'hunt-menu__hint', hint))

  if (locked) {
    const explanation = el(
      'p',
      'hunt-menu__locked-note',
      previous?.title
        ? `Solve every question in ${previous.title} to unlock this section.`
        : 'Solve every question in the previous section to unlock this section.',
    )
    explanation.setAttribute('data-unlock-explanation', '')
    body.append(explanation)
  }

  const numeralNode = el('p', 'hunt-menu__numeral', numeral)
  numeralNode.setAttribute('aria-hidden', 'true')

  const figure = el('div', 'hunt-menu__figure')
  figure.append(numeralNode)
  const numeralSr = el('span', 'sr-only', `Section ${numeral}: `)
  figure.prepend(numeralSr)

  let card
  if (locked || !section?.id) {
    card = el('article', 'hunt-menu__card hunt-menu__card--locked reveal')
    card.setAttribute('data-section-card', '')
    card.setAttribute('data-section-id', section?.id ?? '')
    card.setAttribute('data-section-status', 'locked')
    card.append(figure, body)
    return card
  }

  card = el('a', 'hunt-menu__card hunt-menu__card--link reveal')
  card.setAttribute('href', `/section/${encodeURIComponent(section.id)}`)
  card.setAttribute('data-link', '')
  card.setAttribute('data-section-card', '')
  card.setAttribute('data-section-id', section.id)
  card.setAttribute('data-section-status', String(section.status ?? 'unlocked'))
  card.setAttribute(
    'aria-label',
    `${section.title ?? 'Section'} — ${section.status === 'completed' ? 'completed' : 'unlocked'}`,
  )
  card.append(figure, body)
  const arrowWrap = el('span', 'hunt-menu__arrow')
  arrowWrap.setAttribute('aria-hidden', 'true')
  arrowWrap.append(createIcon('arrow-right', { className: 'hunt-menu__arrow-icon' }))
  card.append(arrowWrap)
  return card
}

export function renderMenu(
  container,
  { onMapAvailableChange = null, onMapStateChange = null, teamId = null } = {},
) {
  const notifyMapState = onMapAvailableChange ?? onMapStateChange
  let disposed = false
  let revealCleanup = null
  let loadVersion = 0
  let lastTeamState = null
  let mapOverlay = null
  let openingMap = false
  const isCurrent = () => !disposed

  const live = el('p', 'sr-only')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('data-menu-live', '')

  const slot = el('div', 'hunt-menu')
  slot.setAttribute('data-hunt-menu', '')
  slot.append(live)

  function setLive(message) {
    live.textContent = message || ''
  }

  /* ---------------------------------------------------------- map (RF10) */

  function payloadSectionComplete(payload) {
    const questions = Array.isArray(payload?.questions) ? payload.questions : []
    const mains = questions.filter((q) => q && !q.parent_id)
    return mains.length > 0 && mains.every((q) => q.status === 'solved')
  }

  function ensureMapOverlay() {
    if (!mapOverlay) {
      mapOverlay = createMapOverlay({ map: null, complete: false })
      container.append(mapOverlay)
    }
    return mapOverlay
  }

  function notifyMapAvailable() {
    if (!notifyMapState) return
    try {
      notifyMapState({
        available: hasMapPoints(lastTeamState?.map),
        teamState: lastTeamState,
        openMap,
      })
    } catch { /* a host without a map slot must not break the menu */ }
  }

  async function fetchMergedMap() {
    const sections = (Array.isArray(lastTeamState?.sections) ? lastTeamState.sections : [])
      .filter((section) => section?.id && section.status !== 'locked')
    if (!sections.length) return { map: normalizeMap(null), complete: false, titles: {} }

    const pairs = await Promise.all(sections.map(async (section) => {
      try {
        return { section, content: await game.getSectionContent(section.id) }
      } catch {
        return { section, content: null }
      }
    }))
    if (pairs.every((pair) => !pair.content)) {
      throw new Error('Signal lost. Check your connection and retry.')
    }

    const titles = {}
    for (const pair of pairs) {
      for (const question of Array.isArray(pair.content?.questions) ? pair.content.questions : []) {
        if (question && !question.parent_id && question.id && question.title) {
          titles[String(question.id)] = String(question.title)
        }
      }
    }
    const map = mergeMapPayloads(pairs.map((pair) => pair.content?.map))
    const withPoints = pairs.filter((pair) => Array.isArray(pair.content?.map?.points) && pair.content.map.points.length > 0)
    const complete = withPoints.length > 0
      && withPoints.every((pair) => pair.section.status === 'completed' || payloadSectionComplete(pair.content))
    return { map, complete, titles }
  }

  async function openMap() {
    if (disposed || openingMap) return
    openingMap = true
    try {
      const { map, complete, titles } = await fetchMergedMap()
      if (disposed) return
      const overlay = ensureMapOverlay()
      overlay.update({ map, complete, titles })
      overlay.show()
    } catch {
      if (!disposed) {
        setLive('Signal lost. Check your connection and retry.')
        showToast('Signal lost. Check your connection and retry.', { tone: 'error' })
      }
    } finally {
      openingMap = false
    }
  }

  /** RF12 path: a silent refetch refreshes an open overlay, if any. */
  async function refreshOpenMap() {
    if (disposed || openingMap || !mapOverlay?.isOpen()) return
    openingMap = true
    try {
      const { map, complete, titles } = await fetchMergedMap()
      if (!disposed && mapOverlay?.isOpen()) mapOverlay.update({ map, complete, titles })
    } catch { /* keep the last good overlay content */ } finally {
      openingMap = false
    }
  }

  function renderSkeleton() {
    revealCleanup?.()
    revealCleanup = null
    slot.replaceChildren(live)
    const wrap = el('div', 'hunt-menu__loading')
    wrap.setAttribute('data-menu-loading', '')
    wrap.setAttribute('aria-busy', 'true')
    const label = el('p', 'hunt-menu__loading-label', 'Acquiring signal…')
    label.setAttribute('role', 'status')
    wrap.append(label, createSkeleton({ lines: 3, count: 3, label: 'Loading sections' }))
    slot.append(wrap)
    setLive('Loading sections…')
  }

  function renderState(kind, headingText, bodyText, { retry = false } = {}) {
    revealCleanup?.()
    revealCleanup = null
    slot.replaceChildren(live)
    const panel = el('article', 'hth-panel hunt-menu__state')
    panel.setAttribute('class', `hth-panel hunt-menu__state hunt-menu__state--${kind}`)
    panel.setAttribute('data-menu-state', kind)
    const glyph = el('span', 'hunt-menu__state-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon(kind === 'error' ? 'info' : kind === 'locked' ? 'lock' : 'star'))
    panel.append(glyph, el('h2', 'hunt-menu__state-title', headingText))
    if (bodyText) panel.append(el('p', 'hunt-menu__state-body', bodyText))
    if (retry) {
      const row = el('div', 'hunt-menu__state-actions')
      row.append(createButton({
        label: 'Retry',
        variant: 'primary',
        attrs: { 'data-action': 'retry-menu' },
        onClick: () => { void load() },
      }))
      panel.append(row)
    }
    slot.append(panel)
    setLive(`${headingText}${bodyText ? `. ${bodyText}` : ''}`)
  }

  function renderPayload(payload) {
    revealCleanup?.()
    revealCleanup = null
    slot.replaceChildren(live)
    lastTeamState = payload
    notifyMapAvailable()

    const sections = Array.isArray(payload?.sections) ? payload.sections : []
    if (!sections.length) {
      renderState('empty', 'Nothing here yet', 'Your sections will appear here once the hunt opens.')
      return
    }

    const totals = totalsLine(payload?.totals)
    if (totals) {
      const line = el('p', 'hunt-menu__totals', totals)
      line.setAttribute('data-menu-totals', '')
      slot.append(line)
    }

    const list = el('div', 'hunt-menu__list')
    list.setAttribute('data-section-list', '')
    sections.forEach((section, index) => {
      list.append(buildSectionCard(section, index, sections[index - 1] ?? null))
    })
    slot.append(list)
    setLive(`Hunt menu loaded. ${totals || ''}`.trim())
    revealCleanup = observeReveals(slot, isCurrent)
  }

  async function load({ silent = false } = {}) {
    const version = ++loadVersion
    if (!silent) renderSkeleton()
    let payload
    try {
      payload = await game.getTeamState()
    } catch {
      if (disposed || version !== loadVersion) return
      if (silent) return
      renderState('error', 'Signal lost', 'Signal lost. Check your connection and retry.', { retry: true })
      return
    }
    if (disposed || version !== loadVersion) return
    renderPayload(payload)
    if (silent) void refreshOpenMap()
  }

  /*
   * RF12 realtime: hints call this to refetch the menu silently — no
   * skeleton flash, failures keep the current cards. The team id comes
   * from the session (the `teamId` option threaded by the home gate, or
   * resolved here via the auth adapter when a host does not pass one);
   * it is never taken from the URL. `wireRealtimeRefetch` debounces
   * bursts and runs the 30s interval + focus fallback only while the
   * channel is disconnected. The cleanup below tears it down.
   */
  function refetchMenuSilent() {
    return load({ silent: true })
  }
  slot.refetchMenuSilent = refetchMenuSilent
  container.refetchMenuSilent = refetchMenuSilent
  slot.openMap = openMap
  container.openMap = openMap

  let disposeRealtime = null
  function startRealtime(resolvedTeamId) {
    if (disposed || disposeRealtime) return
    disposeRealtime = wireRealtimeRefetch({
      // Access `realtime` inside the closure: the wiring helper catches a
      // missing/throwing adapter and degrades to fallback-only, so a
      // partial facade can never break the mount.
      subscribe: (handlers) =>
        resolvedTeamId && typeof realtime?.subscribeTeam === 'function'
          ? realtime.subscribeTeam(resolvedTeamId, handlers)
          : null,
      refetch: () => refetchMenuSilent(),
      fallbackWhileDisconnectedOnly: true,
    })
  }
  if (teamId) {
    startRealtime(String(teamId))
  } else {
    let sessionPromise = null
    try {
      sessionPromise = Promise.resolve(auth?.getSession?.())
    } catch {
      sessionPromise = null
    }
    if (sessionPromise) {
      sessionPromise
        .then((session) => {
          if (!disposed) startRealtime(session?.user?.id ? String(session.user.id) : null)
        })
        .catch(() => {
          if (!disposed) startRealtime(null)
        })
    } else if (!disposed) {
      startRealtime(null)
    }
  }

  container.replaceChildren(slot)
  void load()

  const cleanup = () => {
    disposed = true
    loadVersion += 1
    try { disposeRealtime?.() } catch { /* subscription already gone */ }
    disposeRealtime = null
    revealCleanup?.()
    revealCleanup = null
    if (notifyMapState) {
      try { notifyMapState({ available: false, teamState: lastTeamState, openMap: null }) } catch { /* host gone */ }
    }
    try { mapOverlay?.destroy() } catch { /* overlay already gone */ }
    mapOverlay = null
  }
  cleanup.openMap = openMap
  cleanup.refetchMenuSilent = refetchMenuSilent
  return cleanup
}
