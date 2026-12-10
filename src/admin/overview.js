import { createBadge } from '../components/badge.js'
import { createButton } from '../components/button.js'
import { createPanel } from '../components/panel.js'
import { createSkeleton } from '../components/skeleton.js'
import { admin } from '../lib/api/index.js'
import { createAdminPageHead } from './shell.js'

/**
 * Admin overview (SPEC.md 7): live counts from `admin_overview_view`.
 *
 * T12 (realtime) is not built yet, so this screen keeps itself fresh with a
 * refetch on window focus and a modest interval, both cleaned up when the
 * router leaves the screen. The marked hook below is where the realtime
 * subscription will replace them.
 */

const REFRESH_MS = 30_000

const STATS = [
  { key: 'team_count', label: 'Registered teams', note: 'Active team accounts' },
  { key: 'total_solves', label: 'Total solves', note: 'Across every section' },
  { key: 'pending_count', label: 'Pending verifications', note: 'Answers and pointing checks' },
  { key: 'active_teams', label: 'Active teams', note: 'Seen in the last 5 minutes' },
]

function formatCount(value) {
  return String(Number(value ?? 0)).padStart(2, '0')
}

function timeLabel(date = new Date()) {
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
}

function createStat({ key, label, note }, value, { link = false } = {}) {
  const card = document.createElement('article')
  card.className = 'overview-stat'
  card.dataset.stat = key
  if (key === 'pending_count' && Number(value) > 0) card.classList.add('overview-stat--attention')

  const labelEl = document.createElement('h2')
  labelEl.className = 'overview-stat__label'
  labelEl.textContent = label

  const valueEl = document.createElement('p')
  valueEl.className = 'overview-stat__value'
  valueEl.dataset.value = ''
  valueEl.textContent = formatCount(value)

  const noteEl = document.createElement('p')
  noteEl.className = 'overview-stat__note'
  noteEl.textContent = note

  card.append(labelEl, valueEl, noteEl)

  if (link && key === 'pending_count' && Number(value) > 0) {
    const anchor = document.createElement('a')
    anchor.className = 'overview-stat__link'
    anchor.href = '/admin/feed'
    anchor.dataset.link = ''
    anchor.textContent = 'Open feed'
    card.append(anchor)
  }

  return card
}

/**
 * @param {HTMLElement} region the shell's main content area
 * @param {{session?: object}} [options]
 * @returns {() => void} cleanup for timers and listeners
 */
export function renderAdminOverview(region, { session } = {}) {
  let disposed = false
  let version = 0
  let latest = null

  const head = createAdminPageHead({
    title: 'Overview',
    badge: createBadge({ label: 'Live', status: 'pending' }),
    copy: 'The pulse of the hunt: who is playing, what is solved and what is waiting for a human.',
  })

  const toolbar = document.createElement('div')
  toolbar.className = 'overview-toolbar'
  const status = document.createElement('p')
  status.className = 'overview-toolbar__meta'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('aria-atomic', 'true')
  status.textContent = 'Acquiring signal'
  const refresh = createButton({
    label: 'Refresh',
    variant: 'ghost',
    onClick: () => load(),
  })
  refresh.classList.add('overview-toolbar__refresh')
  toolbar.append(status, refresh)

  const grid = document.createElement('section')
  grid.className = 'overview-grid'
  grid.setAttribute('aria-label', 'Live counts')

  const footer = document.createElement('p')
  footer.className = 'overview-footer'
  footer.textContent = session?.user?.displayName
    ? `Signed in as ${session.user.displayName}. The session persists across reloads.`
    : 'The session persists across reloads.'

  const pulse = document.createElement('div')
  pulse.className = 'overview'
  pulse.append(toolbar, grid, footer)
  region.append(head, pulse)

  function setStatus(message, tone = 'info') {
    status.textContent = message
    if (tone === 'error') status.dataset.tone = 'error'
    else delete status.dataset.tone
  }

  function renderLoading() {
    grid.replaceChildren(
      createPanel({
        eyebrow: 'Loading',
        title: 'Acquiring signal',
        children: [
          createSkeleton({ variant: 'block', label: 'Loading overview counts' }),
          createSkeleton({ lines: 2, label: 'Loading overview counts' }),
        ],
      }),
    )
  }

  function renderError() {
    const retry = createButton({ label: 'Retry', variant: 'ghost', onClick: () => load() })
    grid.replaceChildren(
      createPanel({
        eyebrow: 'Error',
        title: 'Signal lost',
        variant: 'error',
        children: ['Could not load the overview. Check your connection and retry.'],
        actions: [retry],
      }),
    )
  }

  function renderStats(data) {
    const cards = STATS.map((stat) => createStat(stat, data[stat.key], { link: true }))
    if (Number(data.team_count) === 0) {
      const empty = document.createElement('p')
      empty.className = 'overview-empty'
      empty.textContent =
        'No teams have registered yet. Counts will fill in as teams join the hunt.'
      grid.replaceChildren(...cards, empty)
      return
    }
    grid.replaceChildren(...cards)
  }

  async function load({ announce = true } = {}) {
    if (disposed) return
    const run = ++version
    refresh.disabled = true
    if (!latest) {
      renderLoading()
      setStatus('Acquiring signal')
    }

    try {
      const data = await admin.getOverview()
      if (disposed || run !== version) return
      latest = data
      renderStats(data)
      if (announce) setStatus(`Updated ${timeLabel()}`)
      else setStatus(`Last checked ${timeLabel()}`)
    } catch {
      if (disposed || run !== version) return
      if (latest) setStatus('Refresh failed. Showing the last reading.', 'error')
      else {
        setStatus('Signal lost', 'error')
        renderError()
      }
    } finally {
      if (!disposed && run === version) refresh.disabled = false
    }
  }

  // T12 hook: replace this focus/interval pair with a realtime subscription
  //   const off = realtime.subscribeAdmin('admin:overview', () => load({ announce: false }))
  // and keep the interval as the refetch fallback while the socket is down.
  const onFocus = () => load({ announce: false })
  window.addEventListener('focus', onFocus)
  const interval = window.setInterval(() => load({ announce: false }), REFRESH_MS)

  load()

  return () => {
    disposed = true
    version += 1
    window.removeEventListener('focus', onFocus)
    window.clearInterval(interval)
  }
}
