import { createBadge } from '../components/badge.js'
import { createButton } from '../components/button.js'
import { createDialog } from '../components/dialog.js'
import { createIcon } from '../components/icon.js'
import { createInput } from '../components/input.js'
import { createPanel } from '../components/panel.js'
import { createSkeleton } from '../components/skeleton.js'
import { createTable } from '../components/table.js'
import { createToast } from '../components/toast.js'
import { admin } from '../lib/api/index.js'
import { createAdminPageHead } from './shell.js'

/**
 * Verification feed (SPEC.md 7, DESIGN.md 5-6): pending answer and pointing
 * submissions from `pending_submissions_view`, reviewed with a confirmation
 * and a required rejection note.
 *
 * T12 (realtime) is not built yet, so the screen refreshes on window focus and
 * on a modest interval, both cleaned up when the router leaves. The marked
 * hook below is where the realtime subscription will replace them.
 */

const REFRESH_MS = 30_000

const KIND_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'answer', label: 'Answers' },
  { id: 'pointing', label: 'Pointing' },
]

function clockLabel(date = new Date()) {
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
}

function relativeTime(iso) {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return 'Unknown'
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000))
  if (seconds < 60) return 'Just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return `${Math.round(hours / 24)} d ago`
}

function kindBadge(kind) {
  return kind === 'pointing'
    ? createBadge({ label: 'Pointing', status: 'bonus' })
    : createBadge({ label: 'Answer', status: 'pending' })
}

function createNoteField() {
  const wrapper = document.createElement('div')
  wrapper.className = 'field'

  const id = 'feed-reject-note'
  const label = document.createElement('label')
  label.className = 'field__label'
  label.htmlFor = id
  label.textContent = 'Note to the team (required)'

  const textarea = document.createElement('textarea')
  textarea.className = 'field__input feed-note'
  textarea.id = id
  textarea.name = 'note'
  textarea.rows = 4
  textarea.required = true
  textarea.placeholder = 'What should the team change or check?'

  const hint = document.createElement('p')
  hint.className = 'field__hint'
  hint.textContent = 'The team sees this note on the question.'

  wrapper.append(label, textarea, hint)
  wrapper.textarea = textarea
  return wrapper
}

function createSummary(submission) {
  const pairs = [
    ['Team', submission.display_name],
    ['Question', submission.question_title],
    ['Kind', submission.kind === 'pointing' ? 'Pointing check' : 'Answer'],
  ]
  if (submission.kind === 'answer') {
    pairs.push(['Answer', submission.answer_text || '(blank)'])
  }

  const list = document.createElement('dl')
  list.className = 'feed-dialog__summary'
  for (const [term, value] of pairs) {
    const dt = document.createElement('dt')
    dt.textContent = term
    const dd = document.createElement('dd')
    dd.textContent = value
    list.append(dt, dd)
  }
  return list
}

/**
 * @param {HTMLElement} region the shell's main content area
 * @returns {() => void} cleanup for timers and listeners
 */
export function renderAdminFeed(region) {
  let disposed = false
  let version = 0
  let latest = null
  let items = []
  let kind = 'all'
  let search = ''
  let activeLayer = null
  const busy = new Set()

  const head = createAdminPageHead({
    title: 'Feed',
    badge: createBadge({ label: 'Live', status: 'pending' }),
    copy: 'Pending answers and pointing checks, oldest first. Approve what is right; reject with a note the team can act on.',
  })

  const toolbar = document.createElement('div')
  toolbar.className = 'feed-toolbar'

  const statusRow = document.createElement('div')
  statusRow.className = 'feed-toolbar__row'
  const status = document.createElement('p')
  status.className = 'feed-toolbar__meta'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('aria-atomic', 'true')
  status.textContent = 'Acquiring signal'
  const refresh = createButton({
    label: 'Refresh',
    variant: 'ghost',
    onClick: () => load(),
  })
  refresh.classList.add('feed-toolbar__refresh')
  statusRow.append(status, refresh)

  const filterRow = document.createElement('div')
  filterRow.className = 'feed-toolbar__row feed-toolbar__row--filters'

  const filters = document.createElement('div')
  filters.className = 'feed-filters'
  filters.setAttribute('role', 'group')
  filters.setAttribute('aria-label', 'Filter submissions')
  const filterButtons = KIND_FILTERS.map((option) => {
    const button = createButton({
      label: option.label,
      variant: 'ghost',
      onClick: () => {
        kind = option.id
        syncFilters()
        renderList()
      },
    })
    button.classList.add('feed-filter')
    button.dataset.filter = option.id
    button.setAttribute('aria-pressed', option.id === kind ? 'true' : 'false')
    filters.append(button)
    return button
  })

  const searchField = createInput({
    label: 'Search',
    placeholder: 'Team or question',
    onInput: (event) => {
      search = event.target.value.trim().toLowerCase()
      renderList()
    },
  })
  searchField.classList.add('feed-search')

  filterRow.append(filters, searchField)
  toolbar.append(statusRow, filterRow)

  const listRegion = document.createElement('div')
  listRegion.className = 'feed-list'

  const root = document.createElement('div')
  root.className = 'feed'
  root.append(toolbar, listRegion)
  region.append(head, root)

  function syncFilters() {
    for (const button of filterButtons) {
      button.setAttribute('aria-pressed', button.dataset.filter === kind ? 'true' : 'false')
    }
  }

  function setStatus(message, tone = 'info') {
    status.textContent = message
    if (tone === 'error') status.dataset.tone = 'error'
    else delete status.dataset.tone
  }

  function matches(submission) {
    if (kind !== 'all' && submission.kind !== kind) return false
    if (!search) return true
    return `${submission.display_name} ${submission.question_title}`
      .toLowerCase()
      .includes(search)
  }

  function setRowBusy(submissionId, isBusy) {
    const row = listRegion.querySelector(`[data-submission="${submissionId}"]`)
    if (!row) return
    for (const button of row.querySelectorAll('button')) button.disabled = isBusy
  }

  function createRowActions(submission) {
    const wrap = document.createElement('div')
    wrap.className = 'feed-actions'
    wrap.dataset.submission = submission.submission_id

    const approve = createButton({
      label: 'Approve',
      onClick: () => openReview(submission, 'approved'),
    })
    approve.dataset.action = 'approve'
    const reject = createButton({
      label: 'Reject',
      variant: 'destructive',
      onClick: () => openReview(submission, 'rejected'),
    })
    reject.dataset.action = 'reject'
    if (busy.has(submission.submission_id)) {
      approve.disabled = true
      reject.disabled = true
    }
    wrap.append(approve, reject)
    return wrap
  }

  function createTableFor(rows) {
    return createTable({
      caption: 'Pending submissions',
      columns: [
        { key: 'display_name', label: 'Team' },
        { key: 'question_title', label: 'Question' },
        { key: 'kind', label: 'Kind', render: (row) => kindBadge(row.kind) },
        {
          key: 'answer_text',
          label: 'Answer',
          render: (row) =>
            row.kind === 'pointing' ? 'Pointing check' : row.answer_text || '(blank)',
        },
        { key: 'created_at', label: 'Waiting', render: (row) => relativeTime(row.created_at) },
        { key: 'actions', label: 'Actions', render: (row) => createRowActions(row) },
      ],
      rows,
    })
  }

  function createEmptyState() {
    const empty = document.createElement('div')
    empty.className = 'feed-empty'
    empty.dataset.state = 'empty'

    const glyph = document.createElement('span')
    glyph.className = 'feed-empty__glyph'
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('check'))

    const line = document.createElement('p')
    line.className = 'feed-empty__line'
    line.textContent = 'All clear. No submissions waiting.'

    const note = document.createElement('p')
    note.className = 'feed-empty__note'
    note.textContent = 'New answers and pointing checks appear here automatically.'

    empty.append(glyph, line, note)
    return empty
  }

  function createFilterEmpty() {
    const empty = document.createElement('div')
    empty.className = 'feed-empty'
    empty.dataset.state = 'filtered-empty'

    const line = document.createElement('p')
    line.className = 'feed-empty__line'
    line.textContent = 'No submissions match this filter.'

    const clear = createButton({
      label: 'Clear filters',
      variant: 'ghost',
      onClick: () => {
        kind = 'all'
        search = ''
        searchField.input.value = ''
        syncFilters()
        renderList()
      },
    })

    empty.append(line, clear)
    return empty
  }

  function renderList() {
    if (!latest) return
    if (items.length === 0) {
      listRegion.replaceChildren(createEmptyState())
      return
    }
    const visible = items.filter(matches)
    if (visible.length === 0) {
      listRegion.replaceChildren(createFilterEmpty())
      return
    }
    listRegion.replaceChildren(createTableFor(visible))
  }

  function renderLoading() {
    listRegion.replaceChildren(
      createPanel({
        eyebrow: 'Loading',
        title: 'Acquiring signal',
        children: [
          createSkeleton({ variant: 'block', label: 'Loading pending submissions' }),
          createSkeleton({ lines: 4, label: 'Loading pending submissions' }),
        ],
      }),
    )
  }

  function renderError() {
    const retry = createButton({ label: 'Retry', variant: 'ghost', onClick: () => load() })
    listRegion.replaceChildren(
      createPanel({
        eyebrow: 'Error',
        title: 'Signal lost',
        variant: 'error',
        children: ['Could not load the verification feed. Check your connection and retry.'],
        actions: [retry],
      }),
    )
  }

  async function load({ announce = true } = {}) {
    if (disposed) return
    // Do not pull the row out from under an open review dialog.
    if (activeLayer) return
    const run = ++version
    refresh.disabled = true
    listRegion.setAttribute('aria-busy', 'true')
    if (!latest) {
      renderLoading()
      setStatus('Acquiring signal')
    }

    try {
      const data = await admin.listPendingSubmissions()
      if (disposed || run !== version) return
      latest = data
      items = data
      renderList()
      const count = `${items.length} pending`
      setStatus(announce ? `${count} - updated ${clockLabel()}` : count)
    } catch {
      if (disposed || run !== version) return
      if (latest) {
        setStatus('Refresh failed. Showing the last reading.', 'error')
      } else {
        setStatus('Signal lost', 'error')
        renderError()
      }
    } finally {
      if (!disposed && run === version) {
        refresh.disabled = false
        listRegion.setAttribute('aria-busy', 'false')
      }
    }
  }

  function openReview(submission, decision) {
    if (disposed || activeLayer) return
    const approving = decision === 'approved'
    const noteField = approving ? null : createNoteField()

    const feedback = document.createElement('p')
    feedback.className = 'feed-dialog__status'
    feedback.setAttribute('role', 'alert')
    feedback.hidden = true

    const consequence = approving
      ? submission.kind === 'pointing'
        ? 'The pointing bonus is awarded once and the request leaves the feed.'
        : 'The question is marked solved, points are awarded and the team sees the result.'
      : submission.kind === 'pointing'
        ? 'Pointing is marked rejected. The team can request another check.'
        : 'The team sees your note. With attempts left they can try again; otherwise the question is marked failed.'

    const cancel = createButton({ label: 'Cancel', variant: 'ghost', onClick: () => layer.hide() })
    const confirm = createButton({
      label: approving ? 'Approve' : 'Reject',
      variant: approving ? 'primary' : 'destructive',
      onClick: () => submitReview(),
    })
    confirm.dataset.action = 'confirm'

    const layer = createDialog({
      title: approving ? 'Approve submission?' : 'Reject submission?',
      description: consequence,
      children: [createSummary(submission), noteField, feedback].filter(Boolean),
      actions: [cancel, confirm],
      onClose: () => {
        activeLayer = null
        layer.remove()
      },
    })
    activeLayer = layer
    root.append(layer)
    layer.show()

    async function submitReview() {
      if (busy.has(submission.submission_id)) return

      let note = null
      if (!approving) {
        note = noteField.textarea.value.trim()
        if (!note) {
          noteField.classList.add('field--error')
          noteField.textarea.setAttribute('aria-invalid', 'true')
          feedback.hidden = false
          feedback.textContent = 'Add a note before rejecting. The team sees it.'
          noteField.textarea.focus()
          return
        }
      }

      busy.add(submission.submission_id)
      confirm.disabled = true
      cancel.disabled = true
      feedback.hidden = true
      setRowBusy(submission.submission_id, true)

      try {
        const result = await admin.reviewSubmission(submission.submission_id, {
          decision,
          note,
        })
        if (disposed) return
        layer.hide()
        createToast({
          message:
            result?.message ?? (approving ? 'Submission approved.' : 'Submission rejected.'),
        })
        await load({ announce: true })
      } catch {
        if (disposed) return
        feedback.hidden = false
        feedback.textContent =
          'Could not review this submission. Refresh the feed and try again.'
        confirm.disabled = false
        cancel.disabled = false
      } finally {
        busy.delete(submission.submission_id)
        if (!disposed) setRowBusy(submission.submission_id, false)
      }
    }
  }

  // T12 hook: replace this focus/interval pair with a realtime subscription
  //   const off = realtime.subscribeAdmin('admin:feed', () => load({ announce: false }))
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
    activeLayer?.hide()
  }
}
