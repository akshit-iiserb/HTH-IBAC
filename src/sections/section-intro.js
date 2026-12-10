import { game } from '../lib/api/index.js'
import { createBadge } from '../components/index.js'
import { renderMarkdown } from '../lib/markdown.js'
import { createTeamShell, endSession, withTeamSession } from './team-session.js'
import {
  createEmptyState,
  createErrorState,
  createLoadingState,
  createLockedState,
} from './states.js'

/**
 * Section intro at `/section/:id` (SPEC.md 5.2): title, guidelines and a
 * Start button. It is a route, so it is shown every time a section is
 * opened; nothing about it is persisted.
 */

function createBackLink(label = 'Menu') {
  const back = document.createElement('a')
  back.className = 'section-page__back'
  back.href = '/'
  back.dataset.link = ''
  back.textContent = label
  return back
}

function createPageHead(section) {
  const head = document.createElement('header')
  head.className = 'section-page__head'

  const eyebrow = document.createElement('p')
  eyebrow.className = 'section-page__eyebrow'
  eyebrow.textContent = `Section ${String(section.sort_order ?? 1).padStart(2, '0')}`

  const row = document.createElement('div')
  row.className = 'section-page__title-row'
  const title = document.createElement('h1')
  title.className = 'section-page__title'
  title.textContent = section.title ?? 'Section'
  row.append(title, createBadge({ label: section.progression ?? 'open', status: 'open' }))
  head.append(eyebrow, row)
  return head
}

function renderIntro(root, session, content, context) {
  const isCurrent = context?.isCurrent ?? (() => true)
  const main = document.createElement('main')
  main.className = 'site-main'

  const page = document.createElement('div')
  page.className = 'page section-page'

  const section = content.section ?? {}
  page.append(createBackLink(), createPageHead(section))

  const guidelines = document.createElement('div')
  guidelines.className = 'section-intro__guidelines prose'
  guidelines.append(renderMarkdown(section.intro_md))

  const actions = document.createElement('div')
  actions.className = 'section-intro__actions'
  const start = document.createElement('a')
  start.className = 'btn btn--primary'
  start.href = `/section/${section.id}/play`
  start.dataset.link = ''
  start.textContent = 'Start'
  actions.append(start)

  page.append(guidelines, actions)
  main.append(page)
  root.replaceChildren(
    createTeamShell(main, {
      teamName: session.user?.displayName || session.user?.username || 'Team',
      onLogout: () => {
        if (isCurrent()) endSession()
      },
    }),
  )
}

/**
 * Route mount for `/section/:id`.
 * @param {HTMLElement} root
 * @param {{id: string}} params
 * @param {{isCurrent?: () => boolean}} [context]
 */
export function renderSectionIntro(root, params, context = {}) {
  withTeamSession(root, context, (session) => {
    const isCurrent = context.isCurrent ?? (() => true)
    let loadVersion = 0

    function shell() {
      const main = document.createElement('main')
      main.className = 'site-main'
      const page = document.createElement('div')
      page.className = 'page section-page'
      main.append(page)
      root.replaceChildren(
        createTeamShell(main, {
          teamName: session.user?.displayName || session.user?.username || 'Team',
          onLogout: () => {
            if (isCurrent()) endSession()
          },
        }),
      )
      return page
    }

    const page = shell()

    async function load() {
      const version = ++loadVersion
      page.replaceChildren(createLoadingState({ title: 'Section', label: 'Loading section' }))
      try {
        const content = await game.getSectionContent(params.id)
        if (version !== loadVersion || !isCurrent()) return
        if (content?.error === 'locked') {
          page.replaceChildren(
            createBackLink(),
            createLockedState({
              message: `${content.message ?? 'This section is locked.'} Solve the previous section to unlock it, or ask an organizer.`,
            }),
          )
          return
        }
        if (content?.error) {
          page.replaceChildren(
            createBackLink(),
            createEmptyState({
              title: 'Section not found',
              message: content.message ?? 'This section is not available.',
            }),
          )
          return
        }
        renderIntro(root, session, content, context)
      } catch {
        if (version !== loadVersion || !isCurrent()) return
        page.replaceChildren(
          createBackLink(),
          createErrorState({
            message: 'Could not load this section. Check your connection and retry.',
            onRetry: () => load(),
          }),
        )
      }
    }

    load()
  })
}
