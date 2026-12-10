import { game, realtime } from '../lib/api/index.js'
import {
  createBadge,
  createIcon,
  createMapOverlay,
  createToast,
} from '../components/index.js'
import { disposeCleanup, registerCleanup } from '../lib/lifecycle.js'
import { mergeMapPayloads } from '../lib/map.js'
import { createTeamShell } from './team-session.js'
import { createEmptyState, createErrorState, createLoadingState } from './states.js'

/**
 * Signed-in menu (DESIGN.md 4.2): three section cards in order, each with a
 * pixel numeral, serif title and mono status stamp. Locked cards are dimmed
 * and are not links; they explain the unlock rule instead.
 */

const SECTION_STATUS = {
  locked: { label: 'Locked', badge: 'locked' },
  unlocked: { label: 'Unlocked', badge: 'open' },
  completed: { label: 'Completed', badge: 'solved' },
}

function createSectionCard(section, index, sections) {
  const status = SECTION_STATUS[section.status] ?? SECTION_STATUS.locked
  const locked = section.status === 'locked'
  const card = document.createElement(locked ? 'div' : 'a')
  card.className = `section-card section-card--${section.status ?? 'locked'}`
  card.dataset.sectionId = section.id
  card.dataset.status = section.status ?? 'locked'

  if (!locked) {
    card.href = `/section/${section.id}`
    card.dataset.link = ''
  }

  const numeral = document.createElement('span')
  numeral.className = 'section-card__numeral'
  numeral.setAttribute('aria-hidden', 'true')
  numeral.textContent = String(index + 1).padStart(2, '0')

  const body = document.createElement('div')
  body.className = 'section-card__body'
  const title = document.createElement('h2')
  title.className = 'section-card__title'
  const hidden = document.createElement('span')
  hidden.className = 'visually-hidden'
  hidden.textContent = `Section ${index + 1}: `
  title.append(hidden, document.createTextNode(section.title ?? ''))
  body.append(title)

  if (locked) {
    const previous = index > 0 ? sections[index - 1] : null
    const note = document.createElement('span')
    note.className = 'section-card__note'
    note.textContent = previous
      ? `Solve every question in ${previous.title} to unlock.`
      : 'Ask an organizer to unlock this section.'
    body.append(note)
  }

  const aside = document.createElement('div')
  aside.className = 'section-card__aside'
  aside.append(createBadge({ label: status.label, status: status.badge }))
  if (!locked) {
    const arrow = document.createElement('span')
    arrow.className = 'section-card__arrow'
    arrow.append(createIcon('arrow'))
    aside.append(arrow)
  }

  card.append(numeral, body, aside)
  return card
}

/**
 * @param {HTMLElement} root
 * @param {{user: {username?: string|null, displayName?: string|null}}} session
 * @param {{onLogout?: (() => void)|null}} [options]
 */
export function renderMenu(root, session, { onLogout = null } = {}) {
  // An in-place re-render (logout, auth change) must not stack subscriptions.
  disposeCleanup(root)

  const user = session?.user ?? {}
  const displayName = user.displayName || user.username || 'Team'

  const main = document.createElement('main')
  main.className = 'site-main'

  const menu = document.createElement('section')
  menu.className = 'menu page'
  menu.setAttribute('aria-labelledby', 'menu-title')

  const eyebrow = document.createElement('p')
  eyebrow.className = 'menu__eyebrow'
  eyebrow.textContent = 'IBAC - 2027'

  const title = document.createElement('h1')
  title.className = 'menu__title'
  title.id = 'menu-title'
  title.textContent = 'Menu'

  const lead = document.createElement('p')
  lead.className = 'menu__lead'
  lead.textContent = `Signed in as ${displayName}.`

  const content = document.createElement('div')
  content.className = 'menu__content'

  const identity = document.createElement('p')
  identity.className = 'menu__identity'
  identity.textContent = user.username ? `@${user.username}` : ''

  menu.append(eyebrow, title, lead, content, identity)
  main.append(menu)

  let loadVersion = 0
  let teamState = null
  let loadedOnce = false
  let refetchTimer = null
  let needsReconnectRefetch = false
  let disposed = false
  let unsubscribe = () => {}

  /** Coalesce a burst of realtime hints into one silent refetch. */
  function scheduleRefetch() {
    if (disposed || refetchTimer != null) return
    refetchTimer = setTimeout(() => {
      refetchTimer = null
      load({ silent: true })
    }, 50)
  }

  function handleRealtimeStatus(status) {
    if (disposed) return
    if (status === 'connected') {
      // A reconnect is a hint that rows changed while we were offline.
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

  const teamId = user.id ?? null
  if (teamId && typeof realtime?.subscribeTeam === 'function') {
    unsubscribe =
      realtime.subscribeTeam(teamId, {
        onEvent: () => scheduleRefetch(),
        onStatus: handleRealtimeStatus,
      }) ?? (() => {})
  }

  function cleanup() {
    if (disposed) return
    disposed = true
    if (refetchTimer != null) {
      clearTimeout(refetchTimer)
      refetchTimer = null
    }
    unsubscribe()
  }

  /** Remember where focus was so a refetch does not drop the keyboard user. */
  function captureFocus() {
    const active = document.activeElement
    if (!active || !root.contains(active)) return null
    const sectionId = active.closest?.('[data-section-id]')?.dataset.sectionId
    if (sectionId) return { sectionId }
    if (active.classList?.contains('site-header__map')) return { selector: '.site-header__map' }
    return null
  }

  function restoreFocus(snapshot) {
    if (!snapshot) return
    let target = null
    if (snapshot.sectionId) {
      target = [...root.querySelectorAll('[data-section-id]')].find(
        (card) => card.dataset.sectionId === snapshot.sectionId,
      )
      // A locked card is a div: make it focusable only while restoring focus.
      if (target && !target.hasAttribute('href')) target.tabIndex = -1
    } else if (snapshot.selector) {
      target = root.querySelector(snapshot.selector)
    }
    target?.focus?.()
  }

  function mountShell({ showMap = false } = {}) {
    root.replaceChildren(
      createTeamShell(main, {
        teamName: displayName,
        onLogout: onLogout ?? undefined,
        showMap,
        onMap: showMap ? openMap : null,
      }),
    )
  }

  /**
   * The menu does not know which section owns the map (only S3 stops have
   * coordinates), so it reads every unlocked section and merges the payloads.
   */
  let openingMap = false
  function openMap() {
    if (openingMap) return
    const sections = (teamState?.sections ?? []).filter(
      (section) => section.status !== 'locked',
    )
    if (!sections.length) return
    openingMap = true
    Promise.all(
      sections.map(async (section) => ({
        section,
        content: await game.getSectionContent(section.id),
      })),
    )
      .then((pairs) => {
        const map = mergeMapPayloads(pairs.map((pair) => pair.content?.map))
        const withPoints = pairs.filter(
          (pair) => (pair.content?.map?.points ?? []).length > 0,
        )
        const complete =
          withPoints.length > 0 &&
          withPoints.every((pair) => pair.section.status === 'completed')
        const overlay = createMapOverlay({ map, complete, onClose: () => overlay.remove() })
        root.append(overlay)
        overlay.show()
      })
      .catch(() => {
        createToast({
          message: 'Signal lost. Check your connection and retry.',
          tone: 'error',
        })
      })
      .finally(() => {
        openingMap = false
      })
  }

  mountShell()

  function renderSections(state) {
    teamState = state
    const sections = Array.isArray(state?.sections) ? state.sections : []
    if (!sections.length) {
      content.replaceChildren(
        createEmptyState({
          title: 'No sections yet',
          message: 'The organizers have not published any sections. Check back soon.',
        }),
      )
      mountShell()
      return
    }

    const fragment = document.createDocumentFragment()
    const totals = document.createElement('p')
    totals.className = 'menu__totals'
    totals.textContent = `${state.totals?.solved_count ?? 0} solved - ${state.totals?.points ?? 0} points`
    fragment.append(totals)

    const list = document.createElement('div')
    list.className = 'menu__sections'
    sections.forEach((section, index) => {
      list.append(createSectionCard(section, index, sections))
    })
    fragment.append(list)
    content.replaceChildren(fragment)

    // The map icon appears in the header only when a point is revealed.
    mountShell({ showMap: Boolean(state.map?.available) })
  }

  async function load({ silent = false } = {}) {
    const version = ++loadVersion
    if (!silent) {
      content.replaceChildren(createLoadingState({ title: 'The hunt', label: 'Loading sections' }))
    }
    const focus = silent ? captureFocus() : null
    try {
      const state = await game.getTeamState()
      if (version !== loadVersion || disposed) return
      loadedOnce = true
      renderSections(state)
      restoreFocus(focus)
    } catch {
      if (version !== loadVersion || disposed) return
      if (silent) {
        createToast({ message: 'Signal lost. Check your connection and retry.', tone: 'error' })
        return
      }
      content.replaceChildren(
        createErrorState({
          message: 'Could not load your sections. Check your connection and retry.',
          onRetry: () => load(),
        }),
      )
    }
  }

  registerCleanup(root, cleanup)
  load()
  return () => disposeCleanup(root)
}
