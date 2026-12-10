import { createBadge } from '../components/badge.js'
import { createPanel } from '../components/panel.js'
import { createAdminPageHead } from './shell.js'

/**
 * Placeholder admin screen for routes whose real UI lands in a later ticket
 * (teams, content, feed, history). Keeps the shell and navigation usable.
 * @param {HTMLElement} region
 * @param {{title: string, copy: string}} options
 */
export function renderAdminPlaceholder(region, { title, copy }) {
  const head = createAdminPageHead({
    title,
    badge: createBadge({ label: 'Soon', status: 'locked' }),
  })

  const body = document.createElement('div')
  body.className = 'admin-placeholder'
  const line = document.createElement('p')
  line.className = 'admin-placeholder__copy'
  line.textContent = copy
  const back = document.createElement('a')
  back.className = 'admin-placeholder__back'
  back.href = '/admin'
  back.dataset.link = ''
  back.textContent = 'Back to overview'
  body.append(line, back)

  region.append(head, createPanel({ eyebrow: 'Status', title: 'Nothing here yet', children: [body] }))
}
