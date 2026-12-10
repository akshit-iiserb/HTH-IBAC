/**
 * Content editor: sections and questions (T19, SPEC.md 7, ACCEPTANCE 4),
 * plus per-question T20 panels for story pages, accepted answers and
 * media (opened from each question row; accepted-answer alias text is
 * rendered in this admin screen only, never in contestant code paths).
 *
 * The sections table (title, slug, progression, question counts, active
 * state) sits above the selected section's question tree: mains in order,
 * S3 sub-questions nested under their parent. Every mutation goes through
 * the admin content adapter (`admin.listSections` / `createQuestion` /
 * `moveQuestion` … in `src/lib/api/index.js`) and the screen refetches, so
 * what is shown is what the store now holds — in mock mode that is the same
 * shared store the contestant screens read, in Supabase mode the tables
 * under admin RLS, with the T18 triggers enforcing activation rules.
 *
 * Creates default inactive (the T18 editor contract: draft, add children /
 * answers / bonus, then activate). Deactivation is the only removal path —
 * there is deliberately no hard-delete control. Where the screen can know a
 * blocker ahead of the server (active-child count for an S3 main, the
 * `has_accepted_answers` flag on list rows, a zero pointing bonus) it says
 * so inline before calling the adapter; server-side trigger errors that do
 * fire are mapped to readable copy by `contentErrorMessage` (never raw SQL).
 *
 * Load/mutation patterns copy RF15–RF17: silent/forced loads with a
 * last-good reading kept on screen, dual aria-live (visible status line +
 * screen-reader region), skeleton/empty/error states, up/down buttons for
 * ordering (keyboard operable, no drag), and busy-guarded dialogs whose
 * Escape/scrim close is blocked while a save is in flight.
 *
 * RF12 realtime: debounced `admin:overview` hints call
 * `refetchContentSilent()` on the mount container; the refetch re-reads
 * through the adapter (payloads are never rendered) and skips while a
 * dialog is open or a mutation is in flight. The 30s interval + focus
 * fallback always runs alongside realtime via the wiring helper.
 */
import { admin, realtime } from '../lib/api/index.js'
import { ADMIN_OVERVIEW_CHANNEL, wireRealtimeRefetch } from '../lib/api/realtime.js'
import { createBadge } from '../components/badge.js'
import { createButton } from '../components/button.js'
import { createDialog } from '../components/dialog.js'
import { createIcon } from '../components/icon.js'
import { createInput } from '../components/input.js'
import { createSkeleton } from '../components/skeleton.js'
import { createTable } from '../components/table.js'
import { showToast } from '../components/toast.js'

/** Fallback period; realtime (RF12) makes updates instant alongside it. */
export const CONTENT_REFRESH_MS = 30_000

/** Section slug the T18 trigger treats as the S3 section. */
export const CONTENT_S3_SLUG = 'the-constellation-chase'

let selectSequence = 0

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.setAttribute('class', className)
  if (text != null) node.textContent = String(text)
  return node
}

/* ------------------------------------------------------------------ */
/* Payload accessors (snake_case contract, camelCase tolerated)        */
/* ------------------------------------------------------------------ */

function sectionIdOf(row) {
  return String(row?.id ?? row?.section_id ?? row?.sectionId ?? '')
}

function questionIdOf(row) {
  return String(row?.id ?? row?.question_id ?? row?.questionId ?? '')
}

function parentIdOf(row) {
  const value = row?.parent_id ?? row?.parentId ?? null
  return value == null || value === '' ? null : String(value)
}

function isActiveOf(row) {
  return (row?.is_active ?? row?.isActive) !== false
}

function hasAcceptedAnswersOf(row) {
  return Boolean(row?.has_accepted_answers ?? row?.hasAcceptedAnswers ?? false)
}

function compareOrder(a, b) {
  const byOrder = Number(a?.sort_order ?? a?.sortOrder ?? 0) - Number(b?.sort_order ?? b?.sortOrder ?? 0)
  if (byOrder !== 0) return byOrder
  return questionIdOf(a).localeCompare(questionIdOf(b))
}

function countOf(value) {
  const number = Number(value ?? 0)
  return Number.isFinite(number) ? Math.max(0, Math.trunc(number)) : 0
}

/* ------------------------------------------------------------------ */
/* Client-known activation rules (mirrors the T18 triggers)            */
/* ------------------------------------------------------------------ */

/**
 * Blockers that stop a question becoming active, from data the screen
 * already has: the pointing bonus on the row/form, the
 * `has_accepted_answers` flag, and the active-child count among the loaded
 * questions. Returns `[{ field, message }]` (empty when activation is
 * allowed as far as the client can tell; the server still has the last word).
 *
 * @param {{question: object, section?: object|null, questions?: Array<object>}} args
 */
export function activationBlockers({ question, section = null, questions = [] } = {}) {
  const blockers = []
  if (!question) return blockers

  if (question.has_pointing_task && !(Number(question.pointing_bonus ?? 0) > 0)) {
    blockers.push({
      field: 'pointing_bonus',
      message: 'A pointing task needs a pointing bonus greater than 0 to activate.',
    })
  }

  const requiresAnswer = (question.requires_answer ?? question.requiresAnswer) !== false
  if (question.check_mode === 'auto' && requiresAnswer && !hasAcceptedAnswersOf(question)) {
    blockers.push({
      field: 'check_mode',
      message: 'An auto-checked question needs at least one accepted answer before it can be active.',
    })
  }

  const parentId = parentIdOf(question)
  const rows = Array.isArray(questions) ? questions : []
  if (!parentId) {
    const isS3Main =
      section?.slug === CONTENT_S3_SLUG || rows.some((row) => parentIdOf(row) === questionIdOf(question))
    if (isS3Main && questionIdOf(question)) {
      const activeChildren = rows.filter(
        (row) => parentIdOf(row) === questionIdOf(question) && isActiveOf(row),
      ).length
      if (activeChildren < 5 || activeChildren > 7) {
        blockers.push({
          field: 'is_active',
          message: `This S3 main question needs 5-7 active sub-questions to be active (has ${activeChildren}).`,
        })
      }
    } else if (isS3Main) {
      // A brand-new main in the S3 section has no loaded children yet.
      blockers.push({
        field: 'is_active',
        message: 'This S3 main question needs 5-7 active sub-questions to be active (has 0).',
      })
    }
  } else {
    // Activating a sub-question re-validates its (active) parent: an 8th
    // active child would break the parent's 5-7 rule.
    const parent = rows.find((row) => questionIdOf(row) === parentId)
    if (parent && isActiveOf(parent)) {
      const parentIsS3 =
        section?.slug === CONTENT_S3_SLUG || rows.some((row) => parentIdOf(row) === parentId)
      if (parentIsS3) {
        const activeSiblings = rows.filter(
          (row) => parentIdOf(row) === parentId && isActiveOf(row),
        ).length
        const alreadyCounted =
          questionIdOf(question) &&
          rows.some(
            (row) => questionIdOf(row) === questionIdOf(question) && isActiveOf(row),
          )
        const prospective = activeSiblings + (alreadyCounted ? 0 : 1)
        if (prospective > 7) {
          blockers.push({
            field: 'parent_id',
            message: 'Its main question already has 7 active sub-questions. Deactivate the main question before adding more.',
          })
        }
      }
    }
  }
  return blockers
}

/**
 * Blocker for deactivating one sub-question: dropping an active S3 main
 * below 5 active children is refused until the main is deactivated first
 * (the T18 parent re-check). Returns a message or null.
 */
export function deactivationBlocker({ question, questions = [] } = {}) {
  if (!question || !parentIdOf(question) || !isActiveOf(question)) return null
  const rows = Array.isArray(questions) ? questions : []
  const parent = rows.find((row) => questionIdOf(row) === parentIdOf(question))
  if (!parent || !isActiveOf(parent)) return null
  const activeChildren = rows.filter(
    (row) => parentIdOf(row) === questionIdOf(parent) && isActiveOf(row),
  ).length
  if (activeChildren - 1 < 5) {
    return `Deactivate “${String(parent.title ?? 'its main question')}” first, then deactivate this sub-question.`
  }
  return null
}

/**
 * Readable copy for a failed content mutation. Adapter errors already carry
 * clean messages (the Supabase adapter maps T18 trigger errors; the mock
 * raises the same wording), but anything that looks like raw backend text —
 * SQLSTATE phrases, constraint dumps, permission errors — is rewritten
 * here as a second line of defence so the screen never shows raw SQL.
 */
export function contentErrorMessage(error, fallback) {
  const raw = String(error?.message ?? '').trim()
  if (!raw) return fallback
  if (/last accepted answer|replacement accepted answer first/.test(raw)) {
    return 'Add a replacement accepted answer first, or deactivate this question before removing its last accepted answer.'
  }
  if (/media_alt_required/.test(raw) || (/alt text is required/i.test(raw))) {
    return 'Alt text is required. Describe the image for teams who cannot see it.'
  }
  if (/media_one_owner|exactly one owner/.test(raw)) {
    return 'Choose exactly one owner for this media: a question or a story page.'
  }
  if (/5-7 active sub-questions/.test(raw)) {
    const count = raw.match(/has (\d+)\)/)
    return count
      ? `This S3 main question needs 5-7 active sub-questions to be active (has ${count[1]}).`
      : 'This S3 main question needs 5-7 active sub-questions to be active.'
  }
  if (/no accepted answers|at least one accepted answer/.test(raw)) {
    return 'An auto-checked question needs at least one accepted answer before it can be active.'
  }
  if (/pointing task but|positive bonus is required/.test(raw)) {
    return 'A pointing task needs a pointing bonus greater than 0 to activate.'
  }
  if (/is a sub-question, not a main question/.test(raw)) {
    return 'A sub-question’s parent must be a main question in the same section.'
  }
  if (/permission denied|violates check constraint|violates foreign key|duplicate key|PGRST|HTTP \d|fetch failed|network/i.test(raw)) {
    return fallback
  }
  if (/questions:|sections:|accepted_answers:/.test(raw)) return fallback
  return raw
}

/* ------------------------------------------------------------------ */
/* Small form helpers                                                  */
/* ------------------------------------------------------------------ */

function createSelect({ label, name, options, value = '', dataAttr, hint = '' }) {
  selectSequence += 1
  const id = `admin-content-select-${selectSequence}`
  const wrap = el('div', 'admin-content__field')
  const labelEl = el('label', 'admin-content__field-label', label)
  labelEl.setAttribute('for', id)
  const select = el('select', 'admin-content__select')
  select.setAttribute('id', id)
  if (name) select.setAttribute('name', name)
  if (dataAttr) select.setAttribute(dataAttr, '')
  for (const [optionValue, optionLabel] of options) {
    const option = el('option', null, optionLabel)
    option.setAttribute('value', String(optionValue))
    select.append(option)
  }
  select.value = String(value ?? '')
  wrap.append(labelEl, select)
  if (hint) wrap.append(el('p', 'admin-content__field-hint', hint))
  return { wrap, select }
}

function createCheck({ label, checked = false, dataAttr, name }) {
  const labelEl = el('label', 'admin-content__check')
  const input = el('input', 'admin-content__check-input')
  input.setAttribute('type', 'checkbox')
  input.checked = Boolean(checked)
  if (name) input.setAttribute('name', name)
  if (dataAttr) input.setAttribute(dataAttr, '')
  labelEl.append(input, el('span', 'admin-content__check-label', label))
  return { labelEl, input }
}

/* ------------------------------------------------------------------ */
/* Screen                                                              */
/* ------------------------------------------------------------------ */

export function renderContent(container) {
  let disposed = false
  let loadVersion = 0
  let inFlight = null
  let hasLoaded = false
  let sections = []
  let questions = []
  let selectedSectionId = null
  let questionsLoaded = false
  let pendingSelectionId = null
  let focusQuestionsAfterLoad = false
  let dialog = null
  let dialogOpen = false
  let actionInFlight = false
  let busyBlockers = null
  let filePickerPending = false
  let filePickerTimer = null
  let activePreviewObjectUrl = null
  // T20 detail drawer (inline per-question panels): the open question plus
  // a small cache of its story pages / accepted answers / media lists, so
  // the tree and its panels re-render from one reading after a mutation.
  let detailQuestionId = null
  let detailFocusKind = null
  let storyMediaOpenId = null
  const detailCache = new Map()

  container.replaceChildren()

  const section = el('section', 'admin-content')
  section.setAttribute('data-admin-content', '')
  section.setAttribute('aria-busy', 'false')
  container.append(section)

  const live = el('p', 'sr-only')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('data-content-live', '')

  const head = el('div', 'admin-content__head')
  const headings = el('div', 'admin-content__headings')
  headings.append(el('p', 'admin-content__eyebrow', 'Control Room'))
  const heading = el('h1', 'admin-content__title', 'Content')
  heading.setAttribute('tabindex', '-1')
  headings.append(heading)
  headings.append(
    el(
      'p',
      'admin-content__lead',
      'Sections and questions, edited live. Open a question’s story pages, accepted answers and media from its row. New content starts inactive: add its sub-questions, accepted answers and bonuses, then activate it.',
    ),
  )
  head.append(headings)

  const refreshButton = createButton({
    label: 'Refresh',
    variant: 'secondary',
    attrs: { 'data-action': 'refresh-content' },
    onClick: () => { void load() },
  })
  const headActions = el('div', 'admin-content__actions')
  headActions.append(refreshButton)
  head.append(headActions)

  const status = el('p', 'admin-content__status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('data-content-status', '')
  status.hidden = true

  const body = el('div', 'admin-content__body')
  body.setAttribute('data-content-body', '')

  section.append(live, head, status, body)

  function clearFilePickerPending() {
    filePickerPending = false
    if (filePickerTimer != null) {
      clearTimeout(filePickerTimer)
      filePickerTimer = null
    }
  }

  function revokePreviewObjectUrl() {
    if (!activePreviewObjectUrl) return
    try { URL.revokeObjectURL(activePreviewObjectUrl) } catch { /* ignore */ }
    activePreviewObjectUrl = null
  }

  function hasDirtyInlineForm() {
    const forms = body.querySelectorAll('[data-media-add-form], [data-answer-add-form]')
    for (const form of forms) {
      for (const input of form.querySelectorAll('input, textarea')) {
        if (input.type === 'file') {
          if (input.files && input.files.length > 0) return true
        } else if (String(input.value ?? '').trim() !== '') {
          return true
        }
      }
    }
    return false
  }

  function onWindowFocus() {
    if (!filePickerPending || disposed) return
    if (filePickerTimer != null) clearTimeout(filePickerTimer)
    filePickerTimer = setTimeout(() => {
      filePickerPending = false
      filePickerTimer = null
    }, 500)
  }

  try { globalThis.window?.addEventListener?.('focus', onWindowFocus) } catch { /* no window */ }

  function setLive(message) {
    live.textContent = message || ''
  }

  function setStatus(message, { error = false } = {}) {
    status.textContent = message || ''
    status.hidden = !message
    status.classList.toggle('is-error', error)
  }

  function setBusyLoad(next) {
    refreshButton.disabled = next
    refreshButton.textContent = next ? 'Refreshing…' : 'Refresh'
    section.setAttribute('aria-busy', String(next))
  }

  function selectedSectionRow() {
    return sections.find((row) => sectionIdOf(row) === selectedSectionId) ?? null
  }

  function titleOf(row, fallback) {
    const title = String(row?.title ?? '').trim()
    return title || fallback
  }

  /* ------------------------- loaders / states ------------------------- */

  function renderLoading() {
    body.replaceChildren()
    const wrap = el('div', 'admin-content__loading')
    wrap.setAttribute('data-content-loading', '')
    wrap.setAttribute('aria-busy', 'true')
    const label = el('p', 'admin-content__loading-label', 'Acquiring signal…')
    label.setAttribute('role', 'status')
    wrap.append(
      label,
      createSkeleton({
        lines: 3,
        count: 3,
        label: 'Loading content',
        className: 'admin-content__skeleton',
      }),
    )
    body.append(wrap)
    setLive('Loading content…')
  }

  function renderError() {
    body.replaceChildren()
    const panel = el('article', 'hth-panel admin-content__error')
    panel.setAttribute('data-content-error', '')
    const glyph = el('span', 'admin-content__error-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('info'))
    panel.append(glyph, el('h2', 'admin-content__error-title', 'Signal lost'))
    panel.append(
      el('p', 'admin-content__error-body', 'Signal lost. Check your connection and retry.'),
    )
    const row = el('div', 'admin-content__error-actions')
    row.append(createButton({
      label: 'Retry',
      variant: 'primary',
      attrs: { 'data-action': 'retry-content' },
      onClick: () => { void load() },
    }))
    panel.append(row)
    body.append(panel)
    setStatus('Could not load the content. Check your connection and retry.', { error: true })
    setLive('Signal lost. Check your connection and retry.')
  }

  function renderSectionsEmpty() {
    body.replaceChildren()
    const panel = el('article', 'hth-panel admin-content__empty')
    panel.setAttribute('data-content-empty', '')
    const glyph = el('span', 'admin-content__empty-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('star'))
    panel.append(glyph)
    panel.append(el('p', 'admin-content__empty-message', 'No sections yet.'))
    panel.append(
      el(
        'p',
        'admin-content__empty-hint',
        'Create the first section, then add its questions. New sections start inactive.',
      ),
    )
    const row = el('div', 'admin-content__error-actions')
    row.append(createButton({
      label: 'New section',
      variant: 'primary',
      attrs: { 'data-action': 'create-section' },
      onClick: () => openSectionDialog(null),
    }))
    panel.append(row)
    body.append(panel)
  }

  /* ------------------------- sections panel ------------------------- */

  function sectionQuestionsLabel(row) {
    const total = countOf(row?.question_count)
    const active = countOf(row?.active_question_count)
    if (!total) return 'No questions'
    return `${total} question${total === 1 ? '' : 's'} · ${active} active`
  }

  function sectionActions(row, index) {
    const id = sectionIdOf(row)
    const title = titleOf(row, 'Untitled section')
    const active = isActiveOf(row)
    const selected = id === selectedSectionId
    const wrap = el('div', 'admin-content__row-actions')

    const view = createButton({
      label: selected ? 'Viewing' : 'Questions',
      variant: 'secondary',
      className: 'admin-content__view-section',
      ariaLabel: `View questions for ${title}`,
      attrs: {
        'data-action': 'select-section',
        'data-section-id': id,
        'aria-pressed': String(selected),
      },
      onClick: () => selectSection(id),
    })
    wrap.append(view)

    wrap.append(createButton({
      label: 'Edit',
      variant: 'secondary',
      className: 'admin-content__edit-section',
      ariaLabel: `Edit ${title}`,
      attrs: { 'data-action': 'edit-section', 'data-section-id': id },
      onClick: () => openSectionDialog(row),
    }))

    const up = createButton({
      label: 'Up',
      variant: 'secondary',
      className: 'admin-content__move',
      ariaLabel: `Move ${title} up`,
      attrs: { 'data-action': 'move-section', 'data-section-id': id, 'data-direction': 'up' },
      onClick: () => { void onMoveSection(row, 'up') },
    })
    if (index === 0) up.disabled = true
    const down = createButton({
      label: 'Down',
      variant: 'secondary',
      className: 'admin-content__move',
      ariaLabel: `Move ${title} down`,
      attrs: { 'data-action': 'move-section', 'data-section-id': id, 'data-direction': 'down' },
      onClick: () => { void onMoveSection(row, 'down') },
    })
    if (index === sections.length - 1) down.disabled = true
    wrap.append(up, down)

    wrap.append(createButton({
      label: active ? 'Deactivate' : 'Activate',
      variant: active ? 'destructive' : 'secondary',
      className: 'admin-content__toggle-active',
      ariaLabel: `${active ? 'Deactivate' : 'Activate'} ${title}`,
      attrs: {
        'data-action': 'toggle-section-active',
        'data-section-id': id,
        'data-active': String(active),
      },
      onClick: () => openToggleSectionDialog(row),
    }))
    return wrap
  }

  function renderSectionsPanel() {
    const panel = el('article', 'hth-panel admin-content__sections-panel')
    panel.setAttribute('data-content-sections-panel', '')
    const panelHead = el('div', 'admin-content__panel-head')
    const titles = el('div')
    titles.append(el('h2', 'admin-content__panel-title', 'Sections'))
    titles.append(
      el(
        'p',
        'admin-content__panel-note',
        `${sections.filter((row) => isActiveOf(row)).length} of ${sections.length} active · in order`,
      ),
    )
    panelHead.append(titles)
    panelHead.append(createButton({
      label: 'New section',
      variant: 'primary',
      attrs: { 'data-action': 'create-section' },
      onClick: () => openSectionDialog(null),
    }))
    panel.append(panelHead)

    panel.append(createTable({
      caption: 'Sections in order',
      className: 'admin-content__sections-table',
      columns: [
        {
          key: 'title',
          label: 'Section',
          render: (row) => {
            const cell = el('span', 'admin-content__section-cell')
            cell.append(el('span', 'admin-content__section-title', titleOf(row, 'Untitled section')))
            const slug = String(row?.slug ?? '').trim()
            if (slug) cell.append(el('span', 'admin-content__section-slug', slug))
            return cell
          },
        },
        {
          key: 'progression',
          label: 'Progression',
          render: (row) => {
            const cell = el('span', 'admin-content__progression')
            cell.textContent = String(row?.progression ?? 'sequential') === 'open' ? 'Open' : 'Sequential'
            return cell
          },
        },
        {
          key: 'question_count',
          label: 'Questions',
          render: (row) => {
            const cell = el('span', 'admin-content__question-count')
            cell.textContent = sectionQuestionsLabel(row)
            return cell
          },
        },
        {
          key: 'is_active',
          label: 'Status',
          render: (row) => {
            const wrap = el('span', 'admin-content__status-cell')
            wrap.setAttribute('data-section-active', String(isActiveOf(row)))
            wrap.append(
              isActiveOf(row)
                ? createBadge({ status: 'solved', label: 'Active' })
                : createBadge({ status: 'locked', label: 'Inactive' }),
            )
            return wrap
          },
        },
        {
          key: 'actions',
          label: 'Actions',
          render: (row) => sectionActions(row, sections.indexOf(row)),
        },
      ],
      rows: sections,
    }))
    return panel
  }

  /* ------------------------- questions panel ------------------------- */

  function childrenOf(parentId) {
    return questions
      .filter((row) => parentIdOf(row) === parentId)
      .sort(compareOrder)
  }

  function siblingsOf(row) {
    const parentId = parentIdOf(row)
    const ids = new Set(questions.map((item) => questionIdOf(item)))
    return questions
      .filter((item) => {
        const itemParent = parentIdOf(item)
        // Orphans (missing parent) render as mains, so they sort with mains.
        const effectiveParent = itemParent && ids.has(itemParent) ? itemParent : null
        return effectiveParent === parentId
      })
      .sort(compareOrder)
  }

  function questionMetaBits(row) {
    const bits = []
    bits.push(`${countOf(row?.points)} pts`)
    const maxAttempts = row?.max_attempts ?? row?.maxAttempts ?? null
    bits.push(maxAttempts == null || maxAttempts === '' ? 'No attempt limit' : `${maxAttempts} attempts`)
    bits.push(row?.check_mode === 'admin' ? 'Admin-checked' : 'Auto-checked')
    bits.push((row?.requires_answer ?? row?.requiresAnswer) === false ? 'Continue hop' : 'Answer required')
    if (row?.has_pointing_task) {
      bits.push(`Pointing bonus +${countOf(row?.pointing_bonus)}`)
    }
    const requiresAnswer = (row?.requires_answer ?? row?.requiresAnswer) !== false
    if (requiresAnswer) {
      bits.push(hasAcceptedAnswersOf(row) ? 'Has accepted answers' : 'No accepted answers yet')
    }
    const children = childrenOf(questionIdOf(row))
    if (!parentIdOf(row) && children.length) {
      const activeChildren = children.filter((child) => isActiveOf(child)).length
      bits.push(`${activeChildren}/${children.length} active sub-questions`)
    }
    if (parentIdOf(row) && row?.map_x != null && row?.map_y != null) {
      const label = String(row?.map_label ?? '').trim()
      bits.push(label ? `Map ${row.map_x}, ${row.map_y} · ${label}` : `Map ${row.map_x}, ${row.map_y}`)
    }
    return bits.join(' · ')
  }

  function renderQuestionNode(row) {
    const id = questionIdOf(row)
    const title = titleOf(row, 'Untitled question')
    const parentId = parentIdOf(row)
    const active = isActiveOf(row)
    const siblings = siblingsOf(row)
    const index = siblings.findIndex((item) => questionIdOf(item) === id)

    const item = el('li', `admin-content__question-item${parentId ? ' is-sub' : ''}`)
    item.setAttribute('data-question-id', id)
    if (parentId) item.setAttribute('data-parent-id', parentId)
    item.setAttribute('data-question-active', String(active))

    const card = el('div', 'admin-content__question-card')
    const top = el('div', 'admin-content__question-top')
    const titleWrap = el('span', 'admin-content__question-title-wrap')
    titleWrap.append(el('span', 'admin-content__question-title', title))
    if (parentId) {
      titleWrap.append(el('span', 'admin-content__question-kind', 'Sub-question'))
    }
    top.append(titleWrap)
    const badges = el('span', 'admin-content__question-badges')
    badges.append(
      active
        ? createBadge({ status: 'solved', label: 'Active' })
        : createBadge({ status: 'locked', label: 'Inactive' }),
    )
    top.append(badges)
    card.append(top)

    const meta = el('p', 'admin-content__question-meta', questionMetaBits(row))
    meta.setAttribute('data-question-meta', '')
    card.append(meta)

    const prompt = String(row?.prompt_md ?? row?.promptMd ?? '').trim()
    if (prompt) {
      const promptEl = el('p', 'admin-content__question-prompt', prompt)
      promptEl.setAttribute('data-question-prompt', '')
      card.append(promptEl)
    }

    const actions = el('div', 'admin-content__row-actions')
    actions.append(createButton({
      label: 'Edit',
      variant: 'secondary',
      ariaLabel: `Edit ${title}`,
      attrs: { 'data-action': 'edit-question', 'data-question-id': id },
      onClick: () => openQuestionDialog({ question: row }),
    }))
    const up = createButton({
      label: 'Up',
      variant: 'secondary',
      className: 'admin-content__move',
      ariaLabel: `Move ${title} up`,
      attrs: { 'data-action': 'move-question', 'data-question-id': id, 'data-direction': 'up' },
      onClick: () => { void onMoveQuestion(row, 'up') },
    })
    if (index === 0) up.disabled = true
    const down = createButton({
      label: 'Down',
      variant: 'secondary',
      className: 'admin-content__move',
      ariaLabel: `Move ${title} down`,
      attrs: { 'data-action': 'move-question', 'data-question-id': id, 'data-direction': 'down' },
      onClick: () => { void onMoveQuestion(row, 'down') },
    })
    if (index === siblings.length - 1) down.disabled = true
    actions.append(up, down)
    if (!parentId) {
      actions.append(createButton({
        label: 'Add sub-question',
        variant: 'secondary',
        ariaLabel: `Add a sub-question under ${title}`,
        attrs: {
          'data-action': 'create-sub-question',
          'data-question-id': id,
          'data-parent-id': id,
        },
        onClick: () => openQuestionDialog({ parentId: id }),
      }))
    }
    actions.append(createButton({
      label: active ? 'Deactivate' : 'Activate',
      variant: active ? 'destructive' : 'secondary',
      className: 'admin-content__toggle-active',
      ariaLabel: `${active ? 'Deactivate' : 'Activate'} ${title}`,
      attrs: {
        'data-action': 'toggle-question-active',
        'data-question-id': id,
        'data-active': String(active),
      },
      onClick: () => onToggleQuestion(row),
    }))
    // T20: per-question detail panels (story pages / answers / media).
    const detailOpen = detailQuestionId === id
    for (const [kind, label] of [
      ['story', 'Story pages'],
      ['answers', 'Accepted answers'],
      ['media', 'Media'],
    ]) {
      const isCurrent = detailOpen && detailFocusKind === kind
      actions.append(createButton({
        label,
        variant: isCurrent ? 'primary' : 'secondary',
        className: 'admin-content__open-detail',
        ariaLabel: `${label} for ${title}`,
        attrs: {
          'data-action': 'open-detail',
          'data-question-id': id,
          'data-detail-kind': kind,
          'aria-expanded': String(isCurrent),
        },
        onClick: () => openDetail(id, kind),
      }))
    }
    card.append(actions)
    if (detailOpen) card.append(renderDetailPanel(row))
    item.append(card)

    const children = childrenOf(id)
    if (children.length) {
      const list = el('ul', 'admin-content__question-children')
      list.setAttribute('data-question-children', '')
      list.setAttribute('data-parent-id', id)
      for (const child of children) list.append(renderQuestionNode(child))
      item.append(list)
    }
    return item
  }

  function renderQuestionsPanel() {
    const selected = selectedSectionRow()
    const panel = el('article', 'hth-panel admin-content__questions-panel')
    panel.setAttribute('data-content-questions-panel', '')
    if (selectedSectionId) panel.setAttribute('data-section-id', selectedSectionId)

    const panelHead = el('div', 'admin-content__panel-head')
    const titles = el('div')
    const panelTitle = el(
      'h2',
      'admin-content__panel-title',
      selected ? `Questions — ${titleOf(selected, 'Untitled section')}` : 'Questions',
    )
    panelTitle.setAttribute('tabindex', '-1')
    panelTitle.setAttribute('data-content-questions-title', '')
    titles.append(panelTitle)
    if (selected) {
      const activeCount = questions.filter((row) => isActiveOf(row)).length
      const meta = el(
        'p',
        'admin-content__panel-note',
        `${String(selected.slug ?? '')} · ${String(selected.progression ?? 'sequential') === 'open' ? 'Open' : 'Sequential'} · ${questions.length} question${questions.length === 1 ? '' : 's'} (${activeCount} active)`,
      )
      meta.setAttribute('data-content-questions-meta', '')
      titles.append(meta)
    }
    panelHead.append(titles)
    if (selected) {
      panelHead.append(createButton({
        label: 'New question',
        variant: 'primary',
        attrs: { 'data-action': 'create-question', 'data-section-id': selectedSectionId },
        onClick: () => openQuestionDialog({}),
      }))
    }
    panel.append(panelHead)

    if (!selected) {
      panel.append(el('p', 'admin-content__panel-empty', 'Select a section to see its questions.'))
      return panel
    }

    if (!questionsLoaded) {
      const wrap = el('div', 'admin-content__questions-loading')
      wrap.setAttribute('data-content-questions-loading', '')
      wrap.setAttribute('aria-busy', 'true')
      wrap.append(
        el('p', 'admin-content__loading-label', 'Acquiring signal…'),
        createSkeleton({
          lines: 2,
          count: 3,
          label: 'Loading questions',
          className: 'admin-content__skeleton',
        }),
      )
      panel.append(wrap)
      return panel
    }

    if (questions.length === 0) {
      const empty = el('div', 'admin-content__questions-empty')
      empty.setAttribute('data-content-questions-empty', '')
      empty.append(el('p', 'admin-content__empty-message', 'No questions yet in this section.'))
      empty.append(
        el(
          'p',
          'admin-content__empty-hint',
          'Add a main question to get started. It starts inactive, ready for its sub-questions and answers.',
        ),
      )
      panel.append(empty)
      return panel
    }

    const ids = new Set(questions.map((row) => questionIdOf(row)))
    const mains = questions
      .filter((row) => {
        const parentId = parentIdOf(row)
        return !parentId || !ids.has(parentId)
      })
      .sort(compareOrder)
    const tree = el('ul', 'admin-content__question-tree')
    tree.setAttribute('data-question-tree', '')
    for (const main of mains) tree.append(renderQuestionNode(main))
    panel.append(tree)
    return panel
  }

  /* ------------------------------------------------------------------ */
  /* T20 detail panels: story pages, accepted answers, media           */
  /* ------------------------------------------------------------------ */

  function storyIdOf(row) {
    return String(row?.id ?? row?.story_page_id ?? row?.storyPageId ?? '')
  }

  function mediaIdOf(row) {
    return String(row?.id ?? row?.media_id ?? '')
  }

  function answerIdOf(row) {
    return String(row?.id ?? row?.accepted_answer_id ?? '')
  }

  function answerTextOf(row) {
    if (typeof row === 'string') return row
    return String(row?.answer ?? row?.alias ?? row?.text ?? '')
  }

  function detailEntryFor(questionId) {
    const key = String(questionId ?? '')
    if (!detailCache.has(key)) {
      detailCache.set(key, {
        storyPages: { status: 'idle', rows: [] },
        answers: { status: 'idle', rows: [] },
        media: { status: 'idle', rows: [] },
        storyMedia: {},
      })
    }
    return detailCache.get(key)
  }

  function storyMediaSlotFor(entry, storyPageId) {
    const key = String(storyPageId ?? '')
    if (!entry.storyMedia[key]) entry.storyMedia[key] = { status: 'idle', rows: [] }
    return entry.storyMedia[key]
  }

  function focusDetailHeading(kind) {
    if (!kind || !detailQuestionId) return
    const selector = `[data-detail-panel][data-question-id="${String(detailQuestionId).replace(/"/g, '')}"] [data-detail-kind="${kind}"] [data-detail-heading]`
    try { section.querySelector(selector)?.focus() } catch { /* detached control */ }
  }

  async function fetchDetailKind(questionId, kind) {
    const entry = detailEntryFor(questionId)
    const isStoryMedia = kind.startsWith('storyMedia:')
    const slot = isStoryMedia
      ? storyMediaSlotFor(entry, kind.slice('storyMedia:'.length))
      : entry[kind]
    if (!slot) return
    slot.status = 'loading'
    try {
      let rows
      if (kind === 'storyPages') rows = await admin.listStoryPages(questionId)
      else if (kind === 'answers') rows = await admin.listAcceptedAnswers(questionId)
      else if (kind === 'media') rows = await admin.listMedia({ questionId })
      else if (isStoryMedia) {
        rows = await admin.listMedia({ storyPageId: kind.slice('storyMedia:'.length) })
      }
      slot.rows = Array.isArray(rows) ? rows : []
      slot.status = 'ready'
      slot.error = null
    } catch (error) {
      slot.status = 'error'
      slot.error = error
    }
  }

  async function ensureDetailLoaded(questionId) {
    const entry = detailEntryFor(questionId)
    const kinds = ['storyPages', 'answers', 'media'].filter(
      (kind) => entry[kind].status === 'idle',
    )
    if (kinds.length) {
      await Promise.all(kinds.map((kind) => fetchDetailKind(questionId, kind)))
    }
  }

  function openDetail(questionId, kind) {
    if (disposed || actionInFlight || dialogOpen) return
    if (detailQuestionId === questionId && detailFocusKind === kind) {
      detailQuestionId = null
      detailFocusKind = null
      storyMediaOpenId = null
      renderPayload()
      return
    }
    detailQuestionId = questionId
    detailFocusKind = kind || null
    storyMediaOpenId = null
    renderPayload()
    void (async () => {
      await ensureDetailLoaded(questionId)
      if (disposed || detailQuestionId !== questionId) return
      renderPayload()
      focusDetailHeading(kind)
    })()
  }

  /** Refetch detail kinds, then the tree; the success copy wins the status line. */
  async function afterDetailMutation(questionId, kinds, message) {
    await Promise.all(kinds.map((kind) => fetchDetailKind(questionId, kind)))
    await load({ silent: true, force: true })
    if (disposed) return
    setStatus(message)
    setLive(message)
    showToast(message)
  }

  function detailLoading(kind) {
    const wrap = el('div', 'admin-content__detail-loading')
    wrap.setAttribute('data-detail-loading', '')
    wrap.setAttribute('data-kind', kind)
    wrap.setAttribute('aria-busy', 'true')
    wrap.append(
      el('p', 'admin-content__loading-label', 'Acquiring signal…'),
      createSkeleton({ lines: 2, count: 2, label: 'Loading details', className: 'admin-content__skeleton' }),
    )
    return wrap
  }

  function detailError(kind, storyPageId = null) {
    const wrap = el('div', 'admin-content__detail-error')
    wrap.setAttribute('data-detail-error', '')
    wrap.setAttribute('data-kind', kind)
    wrap.append(el('p', 'admin-content__panel-empty', 'Could not load these details. Check your connection and retry.'))
    const row = el('div', 'admin-content__error-actions')
    row.append(createButton({
      label: 'Retry',
      variant: 'secondary',
      attrs: {
        'data-action': 'retry-detail',
        'data-question-id': String(detailQuestionId ?? ''),
        'data-detail-kind': kind,
        ...(storyPageId ? { 'data-story-page-id': String(storyPageId) } : {}),
      },
      onClick: () => { void onRetryDetail(kind, storyPageId) },
    }))
    wrap.append(row)
    return wrap
  }

  async function onRetryDetail(kind, storyPageId = null) {
    if (disposed || actionInFlight || dialogOpen || !detailQuestionId) return
    const questionId = detailQuestionId
    const cacheKind = kind === 'media-for-story' && storyPageId
      ? `storyMedia:${storyPageId}`
      : kind === 'story' ? 'storyPages' : kind
    renderPayload()
    await fetchDetailKind(questionId, cacheKind)
    if (disposed || detailQuestionId !== questionId) return
    renderPayload()
    focusDetailHeading(kind)
  }

  function detailSection(kind, title) {
    const wrap = el('section', 'admin-content__detail-section')
    wrap.setAttribute('data-detail-kind', kind)
    const heading = el('h3', 'admin-content__detail-heading', title)
    heading.setAttribute('tabindex', '-1')
    heading.setAttribute('data-detail-heading', '')
    wrap.append(heading)
    return wrap
  }

  function renderStorySection(row) {
    const questionId = questionIdOf(row)
    const entry = detailEntryFor(questionId)
    const slot = entry.storyPages
    const wrap = detailSection('story', 'Story pages')
    const rows = Array.isArray(slot.rows) ? slot.rows : []

    const head = el('div', 'admin-content__detail-head')
    head.append(el('p', 'admin-content__detail-count', `${rows.length} ${rows.length === 1 ? 'page' : 'pages'}`))
    head.append(createButton({
      label: 'New story page',
      variant: 'primary',
      attrs: { 'data-action': 'create-story-page', 'data-question-id': questionId },
      onClick: () => openStoryPageDialog({ question: row }),
    }))
    wrap.append(head)

    if (slot.status === 'idle' || (slot.status === 'loading' && rows.length === 0)) {
      wrap.append(detailLoading('story'))
      return wrap
    }
    if (slot.status === 'error' && rows.length === 0) {
      wrap.append(detailError('story'))
      return wrap
    }
    if (rows.length === 0) {
      const empty = el('p', 'admin-content__panel-empty', 'No story pages yet. Add the first page teams will read with this question.')
      empty.setAttribute('data-detail-empty', '')
      empty.setAttribute('data-kind', 'story')
      wrap.append(empty)
      return wrap
    }

    const list = el('ul', 'admin-content__story-list')
    list.setAttribute('data-story-list', '')
    rows.forEach((page, index) => {
      const pageId = storyIdOf(page)
      const pageTitle = String(page?.title ?? '').trim() || 'Untitled story page'
      const item = el('li', 'admin-content__story-item')
      item.setAttribute('data-story-page-id', pageId)
      item.append(el('p', 'admin-content__story-title', pageTitle))
      const body = String(page?.body_md ?? page?.bodyMd ?? '').trim()
      if (body) {
        item.append(el('p', 'admin-content__story-body', body.length > 180 ? `${body.slice(0, 180)}…` : body))
      }
      const actions = el('div', 'admin-content__row-actions')
      actions.append(createButton({
        label: 'Edit',
        variant: 'secondary',
        ariaLabel: `Edit story page ${pageTitle}`,
        attrs: { 'data-action': 'edit-story-page', 'data-question-id': questionId, 'data-story-page-id': pageId },
        onClick: () => openStoryPageDialog({ question: row, page }),
      }))
      const up = createButton({
        label: 'Up',
        variant: 'secondary',
        ariaLabel: `Move ${pageTitle} up`,
        attrs: { 'data-action': 'move-story-page', 'data-question-id': questionId, 'data-story-page-id': pageId, 'data-direction': 'up' },
        onClick: () => { void onMoveStoryPage(page, questionId, 'up') },
      })
      if (index === 0) up.disabled = true
      const down = createButton({
        label: 'Down',
        variant: 'secondary',
        ariaLabel: `Move ${pageTitle} down`,
        attrs: { 'data-action': 'move-story-page', 'data-question-id': questionId, 'data-story-page-id': pageId, 'data-direction': 'down' },
        onClick: () => { void onMoveStoryPage(page, questionId, 'down') },
      })
      if (index === rows.length - 1) down.disabled = true
      const mediaOpen = storyMediaOpenId === pageId
      actions.append(up, down, createButton({
        label: 'Media',
        variant: mediaOpen ? 'primary' : 'secondary',
        ariaLabel: `Media for story page ${pageTitle}`,
        attrs: {
          'data-action': 'toggle-story-media',
          'data-question-id': questionId,
          'data-story-page-id': pageId,
          'aria-expanded': String(mediaOpen),
        },
        onClick: () => toggleStoryMedia(questionId, pageId),
      }), createButton({
        label: 'Delete',
        variant: 'destructive',
        ariaLabel: `Delete story page ${pageTitle}`,
        attrs: { 'data-action': 'delete-story-page', 'data-question-id': questionId, 'data-story-page-id': pageId },
        onClick: () => openDeleteStoryPageDialog(page, questionId),
      }))
      item.append(actions)
      if (mediaOpen) item.append(renderStoryMediaSection(row, page))
      list.append(item)
    })
    wrap.append(list)
    return wrap
  }

  function renderAnswersSection(row) {
    const questionId = questionIdOf(row)
    const questionTitle = titleOf(row, 'Untitled question')
    const entry = detailEntryFor(questionId)
    const slot = entry.answers
    const wrap = detailSection('answers', 'Accepted answers')
    const rows = Array.isArray(slot.rows) ? slot.rows : []

    const head = el('div', 'admin-content__detail-head')
    head.append(el('p', 'admin-content__detail-count', `${rows.length} accepted`))
    wrap.append(head)

    const requiresAnswer = (row?.requires_answer ?? row?.requiresAnswer) !== false
    const isAuto = row?.check_mode === 'auto'
    const hint = el('p', 'admin-content__activation-hint')
    hint.setAttribute('data-answers-hint', '')
    if (isAuto && requiresAnswer && rows.length === 0) {
      hint.textContent = 'Auto-check needs at least one accepted answer before this question can be active.'
    } else if (isAuto && requiresAnswer && rows.length === 1 && isActiveOf(row)) {
      hint.textContent = 'Active and auto-checked: add a replacement before removing its last accepted answer.'
    } else if (isAuto && requiresAnswer) {
      hint.textContent = 'Auto-checked: at least one accepted answer is required while this question is active.'
    } else if (!requiresAnswer) {
      hint.textContent = 'This hop needs no answer, so no accepted answer is required.'
    } else {
      hint.textContent = 'Admin-checked: accepted answers are kept here, but activation does not require one.'
    }
    wrap.append(hint)

    if (slot.status === 'idle' || (slot.status === 'loading' && rows.length === 0)) {
      wrap.append(detailLoading('answers'))
      return wrap
    }
    if (slot.status === 'error' && rows.length === 0) {
      wrap.append(detailError('answers'))
      return wrap
    }

    if (rows.length === 0) {
      const empty = el('p', 'admin-content__panel-empty', 'No accepted answers yet.')
      empty.setAttribute('data-detail-empty', '')
      empty.setAttribute('data-kind', 'answers')
      wrap.append(empty)
    } else {
      const list = el('ul', 'admin-content__answers-list')
      list.setAttribute('data-answers-list', '')
      for (const answer of rows) {
        const answerId = answerIdOf(answer)
        const alias = answerTextOf(answer)
        const item = el('li', 'admin-content__answer-item')
        item.setAttribute('data-answer-id', answerId)
        const chip = el('span', 'admin-content__answer-chip')
        chip.setAttribute('data-answer-alias', '')
        chip.textContent = alias
        item.append(chip, createButton({
          label: 'Remove',
          variant: 'destructive',
          ariaLabel: `Remove accepted answer ${alias}`,
          attrs: {
            'data-action': 'delete-accepted-answer',
            'data-question-id': questionId,
            'data-answer-id': answerId,
          },
          onClick: () => openDeleteAnswerDialog(answer, row),
        }))
        list.append(item)
      }
      wrap.append(list)
    }

    const aliasField = createInput({
      label: 'Accepted answer',
      name: 'acceptedAnswer',
      type: 'text',
      placeholder: 'An alias teams may type',
      hint: 'Exact alias after normalization — add variants as separate answers.',
      attrs: { 'data-answer-alias-input': '' },
    })
    const formError = el('p', 'admin-content__dialog-error')
    formError.setAttribute('role', 'alert')
    formError.setAttribute('data-answer-error', '')
    formError.hidden = true
    const form = el('form', 'admin-content__detail-form')
    form.setAttribute('novalidate', '')
    form.setAttribute('data-answer-add-form', '')
    form.setAttribute('data-question-id', questionId)
    const addButton = createButton({
      label: 'Add answer',
      variant: 'primary',
      type: 'submit',
      attrs: { 'data-action': 'add-accepted-answer', 'data-question-id': questionId },
    })
    const formActions = el('div', 'admin-content__dialog-actions')
    formActions.append(addButton)
    form.append(aliasField, formError, formActions)
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      void onAddAcceptedAnswer(row, { field: aliasField, formError, addButton })
    })
    wrap.append(form)
    return wrap
  }

  function renderMediaRows(rows, { questionId, ownerKind, ownerId }) {
    const list = el('ul', 'admin-content__media-list')
    list.setAttribute('data-media-list', '')
    list.setAttribute('data-owner-kind', ownerKind)
    list.setAttribute('data-owner-id', String(ownerId ?? ''))
    rows.forEach((media, index) => {
      const mediaId = mediaIdOf(media)
      const alt = String(media?.alt ?? '')
      const url = String(media?.url ?? '')
      const item = el('li', 'admin-content__media-item')
      item.setAttribute('data-media-id', mediaId)
      const figure = el('figure', 'admin-content__media-figure')
      if (url) {
        const img = document.createElement('img')
        img.setAttribute('class', 'admin-content__media-thumb')
        img.setAttribute('data-media-thumb', '')
        img.setAttribute('src', url)
        img.setAttribute('alt', alt)
        img.setAttribute('loading', 'lazy')
        figure.append(img)
      }
      const altText = el('figcaption', 'admin-content__media-alt', alt)
      altText.setAttribute('data-media-alt-text', '')
      figure.append(altText)
      item.append(figure)
      const urlLine = el('p', 'admin-content__media-url', url.startsWith('data:') ? 'Uploaded file' : url)
      urlLine.setAttribute('data-media-url-text', '')
      item.append(urlLine)
      const actions = el('div', 'admin-content__row-actions')
      const up = createButton({
        label: 'Up',
        variant: 'secondary',
        ariaLabel: `Move media “${alt}” up`,
        attrs: { 'data-action': 'move-media', 'data-question-id': questionId, 'data-media-id': mediaId, 'data-owner-kind': ownerKind, 'data-owner-id': String(ownerId ?? ''), 'data-direction': 'up' },
        onClick: () => { void onMoveMedia(media, questionId, ownerKind, ownerId, 'up') },
      })
      if (index === 0) up.disabled = true
      const down = createButton({
        label: 'Down',
        variant: 'secondary',
        ariaLabel: `Move media “${alt}” down`,
        attrs: { 'data-action': 'move-media', 'data-question-id': questionId, 'data-media-id': mediaId, 'data-owner-kind': ownerKind, 'data-owner-id': String(ownerId ?? ''), 'data-direction': 'down' },
        onClick: () => { void onMoveMedia(media, questionId, ownerKind, ownerId, 'down') },
      })
      if (index === rows.length - 1) down.disabled = true
      actions.append(up, down, createButton({
        label: 'Remove',
        variant: 'destructive',
        ariaLabel: `Remove media “${alt}”`,
        attrs: { 'data-action': 'delete-media', 'data-question-id': questionId, 'data-media-id': mediaId, 'data-owner-kind': ownerKind, 'data-owner-id': String(ownerId ?? '') },
        onClick: () => openDeleteMediaDialog(media, questionId, ownerKind, ownerId),
      }))
      item.append(actions)
      list.append(item)
    })
    return list
  }

  function renderMediaForm({ questionId, ownerKind, ownerId }) {
    const fileField = createInput({
      label: 'Image file',
      name: 'mediaFile',
      type: 'file',
      hint: 'Uploads land in storage and preview here.',
      attrs: { 'data-media-file': '', accept: 'image/*' },
    })
    const altField = createInput({
      label: 'Alt text (required)',
      name: 'mediaAlt',
      type: 'text',
      required: true,
      placeholder: 'Describe the image…',
      hint: 'Required. Describe the image for teams who cannot see it.',
      attrs: { 'data-media-alt': '' },
    })
    const urlField = createInput({
      label: 'Image URL',
      name: 'mediaUrl',
      type: 'text',
      placeholder: 'https://…',
      hint: 'Use this instead of a file when the image already lives online.',
      attrs: { 'data-media-url': '' },
    })
    const preview = document.createElement('img')
    preview.setAttribute('class', 'admin-content__media-preview')
    preview.setAttribute('data-media-preview', '')
    preview.setAttribute('alt', '')
    preview.hidden = true

    fileField.input.addEventListener('click', () => {
      clearFilePickerPending()
      filePickerPending = true
    })
    fileField.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        clearFilePickerPending()
        filePickerPending = true
      }
    })
    fileField.input.addEventListener('cancel', () => {
      clearFilePickerPending()
    })

    fileField.input.addEventListener('change', () => {
      clearFilePickerPending()
      fileField.clearError()
      urlField.clearError()
      formError.hidden = true
      formError.textContent = ''
      const file = fileField.input.files?.[0] ?? null
      revokePreviewObjectUrl()
      if (!file) {
        preview.hidden = true
        preview.removeAttribute('src')
        return
      }
      try {
        if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          activePreviewObjectUrl = URL.createObjectURL(file)
          preview.setAttribute('src', activePreviewObjectUrl)
          preview.hidden = false
          return
        }
      } catch { /* fall through to FileReader */ }
      try {
        const reader = new FileReader()
        reader.onload = () => {
          preview.setAttribute('src', String(reader.result ?? ''))
          preview.hidden = false
        }
        reader.readAsDataURL(file)
      } catch { /* no preview available; the submit path still works */ }
    })

    const formError = el('p', 'admin-content__dialog-error')
    formError.setAttribute('role', 'alert')
    formError.setAttribute('data-media-error', '')
    formError.hidden = true

    const addButton = createButton({
      label: 'Add media',
      variant: 'primary',
      type: 'submit',
      attrs: {
        'data-action': 'add-media',
        'data-owner-kind': ownerKind,
        'data-owner-id': String(ownerId ?? ''),
        'data-question-id': String(questionId ?? ''),
      },
    })
    const form = el('form', 'admin-content__detail-form')
    form.setAttribute('novalidate', '')
    form.setAttribute('data-media-add-form', '')
    form.setAttribute('data-owner-kind', ownerKind)
    form.setAttribute('data-owner-id', String(ownerId ?? ''))
    if (ownerKind === 'question') form.setAttribute('data-question-id', String(ownerId ?? ''))
    else form.setAttribute('data-story-page-id', String(ownerId ?? ''))
    const formActions = el('div', 'admin-content__dialog-actions')
    formActions.append(addButton)
    form.append(fileField, altField, urlField, preview, formError, formActions)
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      void onAddMedia({
        questionId,
        ownerKind,
        ownerId,
        form,
        fileField,
        altField,
        urlField,
        formError,
        addButton,
      })
    })
    return form
  }

  function renderMediaSection({ questionId, ownerKind, ownerId, slot, heading = 'Media', kind = 'media' }) {
    const wrap = detailSection(kind, heading)
    const rows = Array.isArray(slot.rows) ? slot.rows : []
    const head = el('div', 'admin-content__detail-head')
    head.append(el('p', 'admin-content__detail-count', `${rows.length} ${rows.length === 1 ? 'image' : 'images'}`))
    wrap.append(head)

    if (slot.status === 'idle' || (slot.status === 'loading' && rows.length === 0)) {
      wrap.append(detailLoading(kind))
      return wrap
    }
    if (slot.status === 'error' && rows.length === 0) {
      wrap.append(detailError(kind, ownerKind === 'story_page' ? ownerId : null))
      return wrap
    }
    if (rows.length === 0) {
      const empty = el('p', 'admin-content__panel-empty', 'No media yet. Upload an image or add one by URL.')
      empty.setAttribute('data-detail-empty', '')
      empty.setAttribute('data-kind', kind)
      wrap.append(empty)
    } else {
      wrap.append(renderMediaRows(rows, { questionId, ownerKind, ownerId }))
    }
    wrap.append(renderMediaForm({ questionId, ownerKind, ownerId }))
    return wrap
  }

  function renderStoryMediaSection(questionRow, page) {
    const questionId = questionIdOf(questionRow)
    const entry = detailEntryFor(questionId)
    const slot = storyMediaSlotFor(entry, storyIdOf(page))
    return renderMediaSection({
      questionId,
      ownerKind: 'story_page',
      ownerId: storyIdOf(page),
      slot,
      heading: 'Media for this story page',
      kind: 'media-for-story',
    })
  }

  function renderDetailPanel(row) {
    const questionId = questionIdOf(row)
    const entry = detailEntryFor(questionId)
    const panel = el('div', 'admin-content__detail')
    panel.setAttribute('data-detail-panel', '')
    panel.setAttribute('data-question-id', questionId)
    panel.append(renderStorySection(row))
    panel.append(renderAnswersSection(row))
    panel.append(renderMediaSection({
      questionId,
      ownerKind: 'question',
      ownerId: questionId,
      slot: entry.media,
    }))
    return panel
  }

  function toggleStoryMedia(questionId, storyPageId) {
    if (disposed || actionInFlight || dialogOpen) return
    if (storyMediaOpenId === storyPageId) {
      storyMediaOpenId = null
      renderPayload()
      return
    }
    storyMediaOpenId = storyPageId
    renderPayload()
    void (async () => {
      const entry = detailEntryFor(questionId)
      const slot = storyMediaSlotFor(entry, storyPageId)
      if (slot.status === 'idle') {
        await fetchDetailKind(questionId, `storyMedia:${storyPageId}`)
        if (disposed || storyMediaOpenId !== storyPageId) return
        renderPayload()
      }
    })()
  }

  async function onAddAcceptedAnswer(questionRow, { field, formError, addButton }) {
    if (disposed || actionInFlight || dialogOpen) return
    const questionId = questionIdOf(questionRow)
    field.clearError()
    formError.hidden = true
    formError.textContent = ''
    const alias = field.input.value.trim()
    if (!alias) {
      field.setError('Give the accepted answer text.')
      setLive('Give the accepted answer text.')
      try { field.input.focus() } catch { /* detached control */ }
      return
    }
    actionInFlight = true
    field.input.disabled = true
    if (addButton) addButton.disabled = true
    try {
      await admin.addAcceptedAnswer(questionId, alias)
    } catch (error) {
      if (disposed) return
      actionInFlight = false
      field.input.disabled = false
      if (addButton) addButton.disabled = false
      const message = contentErrorMessage(error, 'Could not add this accepted answer. Check the details and try again.')
      formError.textContent = message
      formError.hidden = false
      setLive(message)
      return
    }
    actionInFlight = false
    if (disposed) return
    await afterDetailMutation(questionId, ['answers'], 'Accepted answer added.')
  }

  async function onAddMedia({ questionId, ownerKind, ownerId, form, fileField, altField, urlField, formError, addButton }) {
    if (disposed || actionInFlight || dialogOpen) return
    clearFilePickerPending()
    fileField.clearError()
    altField.clearError()
    urlField.clearError()
    formError.hidden = true
    formError.textContent = ''
    const alt = altField.input.value.trim()
    if (!alt) {
      const message = 'Alt text is required. Describe the image for teams who cannot see it.'
      altField.setError(message)
      setLive(message)
      try { altField.input.focus() } catch { /* detached control */ }
      return
    }
    const file = fileField.input.files?.[0] ?? null
    const url = urlField.input.value.trim()
    if (!file && !url) {
      urlField.setError('Enter an image URL, or choose a file to upload.')
      setLive('Enter an image URL, or choose a file to upload.')
      try { urlField.input.focus() } catch { /* detached control */ }
      return
    }
    actionInFlight = true
    for (const control of form.querySelectorAll('input, button')) control.disabled = true
    if (addButton) addButton.textContent = file ? 'Uploading…' : 'Adding…'
    try {
      if (file) {
        await admin.uploadMedia({ ownerKind, ownerId, file, alt })
      } else if (ownerKind === 'question') {
        await admin.createMedia({ question_id: ownerId, url, alt })
      } else {
        await admin.createMedia({ story_page_id: ownerId, url, alt })
      }
      if (disposed) return
      revokePreviewObjectUrl()
      const kind = ownerKind === 'question' ? 'media' : `storyMedia:${ownerId}`
      await afterDetailMutation(questionId, [kind], 'Media added.')
    } catch (error) {
      if (disposed) return
      for (const control of form.querySelectorAll('input, button')) control.disabled = false
      if (addButton) addButton.textContent = 'Add media'
      const message = contentErrorMessage(error, 'Could not add this media. Check the details and try again.')
      formError.textContent = message
      formError.hidden = false
      if (error?.field === 'alt') altField.setError(message)
      else if (error?.field === 'url') urlField.setError(message)
      else if (error?.field === 'file') fileField.setError(message)
      setLive(message)
    } finally {
      actionInFlight = false
    }
  }

  async function onMoveStoryPage(page, questionId, direction) {
    if (disposed || actionInFlight || dialogOpen) return
    actionInFlight = true
    section.setAttribute('aria-busy', 'true')
    try {
      await admin.moveStoryPage(storyIdOf(page), direction)
    } catch (error) {
      if (disposed) return
      actionInFlight = false
      section.setAttribute('aria-busy', 'false')
      const message = contentErrorMessage(error, 'Could not reorder this story page. Refresh the content and try again.')
      setStatus(message, { error: true })
      setLive(message)
      return
    }
    await afterDetailMutation(questionId, ['storyPages'], 'Story pages reordered.')
    actionInFlight = false
    section.setAttribute('aria-busy', 'false')
  }

  async function onMoveMedia(media, questionId, ownerKind, ownerId, direction) {
    if (disposed || actionInFlight || dialogOpen) return
    actionInFlight = true
    section.setAttribute('aria-busy', 'true')
    try {
      await admin.moveMedia(mediaIdOf(media), direction)
    } catch (error) {
      if (disposed) return
      actionInFlight = false
      section.setAttribute('aria-busy', 'false')
      const message = contentErrorMessage(error, 'Could not reorder this media. Refresh the content and try again.')
      setStatus(message, { error: true })
      setLive(message)
      return
    }
    const kind = ownerKind === 'question' ? 'media' : `storyMedia:${ownerId}`
    await afterDetailMutation(questionId, [kind], 'Media reordered.')
    actionInFlight = false
    section.setAttribute('aria-busy', 'false')
  }

  function renderPayload() {
    body.replaceChildren()
    if (sections.length === 0) {
      renderSectionsEmpty()
      return
    }
    body.append(renderSectionsPanel(), renderQuestionsPanel())
    if (focusQuestionsAfterLoad) {
      focusQuestionsAfterLoad = false
      try {
        section.querySelector('[data-content-questions-title]')?.focus()
      } catch { /* detached control */ }
    }
  }

  /* ------------------------- loading ------------------------- */

  async function load({ silent = false, force = false } = {}) {
    if (disposed) return false
    if (inFlight && !force) return inFlight

    const version = ++loadVersion
    const requestedSelection = pendingSelectionId
    pendingSelectionId = null
    if (!silent && !hasLoaded) renderLoading()
    setBusyLoad(true)

    inFlight = (async () => {
      try {
        const payload = await admin.listSections()
        if (disposed || version !== loadVersion) return false
        const nextSections = Array.isArray(payload) ? payload : []
        const wanted = requestedSelection ?? selectedSectionId
        const nextSectionId =
          nextSections.find((row) => sectionIdOf(row) === wanted) != null
            ? wanted
            : nextSections[0]
              ? sectionIdOf(nextSections[0])
              : null
        let nextQuestions = []
        if (nextSectionId) {
          const questionPayload = await admin.listQuestions(nextSectionId)
          if (disposed || version !== loadVersion) return false
          nextQuestions = Array.isArray(questionPayload) ? questionPayload : []
        }
        if (
          silent &&
          !force &&
          (dialogOpen || actionInFlight || filePickerPending || hasDirtyInlineForm())
        ) {
          return false
        }
        sections = nextSections
        selectedSectionId = nextSectionId
        questions = nextQuestions
        questionsLoaded = true
        if (
          nextSectionId &&
          detailQuestionId &&
          !questions.some((row) => questionIdOf(row) === detailQuestionId)
        ) {
          detailQuestionId = null
          detailFocusKind = null
          storyMediaOpenId = null
        }
        hasLoaded = true
        renderPayload()
        const activeSections = sections.filter((row) => isActiveOf(row)).length
        setStatus(
          sections.length === 0
            ? 'Content updated. No sections yet.'
            : `Content updated. ${sections.length} sections, ${activeSections} active.`,
        )
        setLive(
          sections.length === 0
            ? 'Content updated. No sections yet.'
            : `Content updated. ${sections.length} sections, ${activeSections} active. `
              + `${questions.length} questions in the selected section.`,
        )
        return true
      } catch {
        if (disposed || version !== loadVersion) return false
        if (hasLoaded) {
          setStatus('Refresh failed. Showing the last reading.', { error: true })
          setLive('Refresh failed. Showing the last reading.')
        } else {
          renderError()
        }
        return false
      } finally {
        if (version === loadVersion) {
          inFlight = null
          setBusyLoad(false)
        }
      }
    })()
    return inFlight
  }

  function selectSection(sectionId) {
    if (disposed || dialogOpen || actionInFlight) return
    if (!sectionId || sectionId === selectedSectionId) return
    selectedSectionId = sectionId
    detailQuestionId = null
    detailFocusKind = null
    storyMediaOpenId = null
    questions = []
    questionsLoaded = false
    focusQuestionsAfterLoad = true
    renderPayload()
    void load({ silent: true, force: true })
  }

  /* ------------------------- dialog busy-guard ------------------------- */

  function removeBusyBlockers() {
    if (!busyBlockers) return
    document.removeEventListener('keydown', busyBlockers.onKeydown, true)
    busyBlockers.dialog.removeEventListener('click', busyBlockers.onClick, true)
    busyBlockers = null
  }

  function installBusyBlockers(currentDialog) {
    if (busyBlockers) return
    const onKeydown = (event) => {
      if (actionInFlight && event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    const onClick = (event) => {
      if (!actionInFlight) return
      event.preventDefault()
      event.stopPropagation()
    }
    document.addEventListener('keydown', onKeydown, true)
    currentDialog.addEventListener('click', onClick, true)
    busyBlockers = { dialog: currentDialog, onKeydown, onClick }
  }

  function setDialogControlsBusy(next) {
    const current = dialog
    if (!current) return
    const controls = current.panel.querySelectorAll('input, textarea, select, button')
    for (const control of controls) control.disabled = next
    try { current.panel.setAttribute('aria-busy', String(next)) } catch { /* detached panel */ }
    if (next) installBusyBlockers(current)
    else removeBusyBlockers()
  }

  function mountDialog(created) {
    created.setAttribute('data-content-dialog', '')
    dialog = created
    section.append(created)
    dialogOpen = true
    created.show()
    return created
  }

  function closeDialog() {
    const current = dialog
    dialog = null
    dialogOpen = false
    removeBusyBlockers()
    try { current?.hide() } catch { /* dialog already gone */ }
  }

  function slugifyTitle(title) {
    return String(title ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
  }

  /* ------------------------- section dialog ------------------------- */

  function openSectionDialog(existing) {
    if (disposed || actionInFlight || dialogOpen) return
    const isEdit = Boolean(existing)
    const row = existing ?? null

    const titleField = createInput({
      label: 'Title',
      name: 'sectionTitle',
      type: 'text',
      value: row?.title ?? '',
      required: true,
      placeholder: 'Section title',
      attrs: { 'data-content-section-title': '' },
    })
    const slugField = createInput({
      label: 'Slug',
      name: 'sectionSlug',
      type: 'text',
      value: row?.slug ?? '',
      required: true,
      hint: 'Lowercase letters, numbers and hyphens. Shown in addresses; keep it stable.',
      placeholder: 'section-slug',
      attrs: { 'data-content-section-slug': '' },
    })
    let slugDirty = isEdit
    slugField.input.addEventListener('input', () => { slugDirty = true })
    titleField.input.addEventListener('input', () => {
      titleField.clearError()
      if (!slugDirty) slugField.input.value = slugifyTitle(titleField.input.value)
    })

    const progression = createSelect({
      label: 'Progression',
      name: 'sectionProgression',
      value: row?.progression ?? 'sequential',
      dataAttr: 'data-content-section-progression',
      options: [
        ['sequential', 'Sequential'],
        ['open', 'Open'],
      ],
    })

    const introField = createInput({
      label: 'Intro (markdown)',
      name: 'sectionIntro',
      type: 'textarea',
      rows: 4,
      value: row?.intro_md ?? row?.introMd ?? '',
      placeholder: 'Shown to teams when they open this section…',
      attrs: { 'data-content-section-intro': '' },
    })

    const activeCheck = createCheck({
      label: 'Active',
      name: 'sectionActive',
      checked: row ? isActiveOf(row) : false,
      dataAttr: 'data-content-section-active',
    })

    const dialogError = el('p', 'admin-content__dialog-error')
    dialogError.setAttribute('role', 'alert')
    dialogError.setAttribute('data-content-dialog-error', '')
    dialogError.hidden = true

    const wrap = el('form', 'admin-content__form')
    wrap.setAttribute('novalidate', '')
    wrap.append(titleField, slugField, progression.wrap, introField, activeCheck.labelEl, dialogError)

    let saveButton = null
    let cancelButton = null

    function showDialogError(message, fieldKey) {
      dialogError.textContent = message
      dialogError.hidden = false
      setLive(message)
      const fieldMap = {
        title: titleField,
        slug: slugField,
      }
      if (fieldKey && fieldMap[fieldKey]) {
        fieldMap[fieldKey].setError(message)
        try { fieldMap[fieldKey].input.focus() } catch { /* detached control */ }
      }
    }

    async function save() {
      if (disposed || actionInFlight || !dialog) return
      titleField.clearError()
      slugField.clearError()
      dialogError.textContent = ''
      dialogError.hidden = true

      const title = titleField.input.value.trim()
      const slug = slugField.input.value.trim()
      if (!title) {
        titleField.setError('Give the section a title.')
        try { titleField.input.focus() } catch { /* detached control */ }
        return
      }
      if (!slug) {
        slugField.setError('Give the section a slug.')
        try { slugField.input.focus() } catch { /* detached control */ }
        return
      }
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
        slugField.setError('The slug may only contain lowercase letters, numbers and hyphens.')
        try { slugField.input.focus() } catch { /* detached control */ }
        return
      }

      const payload = {
        title,
        slug,
        progression: progression.select.value,
        intro_md: introField.input.value,
        is_active: activeCheck.input.checked,
      }

      actionInFlight = true
      setDialogControlsBusy(true)
      if (saveButton) saveButton.textContent = 'Saving…'
      let result
      try {
        result = isEdit
          ? await admin.updateSection(sectionIdOf(row), payload)
          : await admin.createSection(payload)
      } catch (error) {
        if (disposed) return
        actionInFlight = false
        setDialogControlsBusy(false)
        if (saveButton) saveButton.textContent = isEdit ? 'Save section' : 'Create section'
        showDialogError(
          contentErrorMessage(error, 'Could not save this section. Check the details and try again.'),
          error?.field,
        )
        return
      }
      if (disposed) return
      actionInFlight = false
      setDialogControlsBusy(false)
      if (!isEdit && result?.id) pendingSelectionId = String(result.id)
      closeDialog()
      await load({ silent: true, force: true })
      if (disposed) return
      const message = isEdit ? 'Section saved.' : 'Section created.'
      setStatus(message)
      setLive(message)
      showToast(message)
      try { heading.focus() } catch { /* detached control */ }
    }

    cancelButton = createButton({
      label: 'Cancel',
      variant: 'secondary',
      attrs: { 'data-action': 'cancel-section-dialog' },
      onClick: () => { if (!actionInFlight) closeDialog() },
    })
    saveButton = createButton({
      label: isEdit ? 'Save section' : 'Create section',
      variant: 'primary',
      className: 'admin-content__dialog-confirm',
      attrs: {
        'data-action': isEdit ? 'confirm-update-section' : 'confirm-create-section',
        'data-section-id': row ? sectionIdOf(row) : '',
      },
      onClick: () => { void save() },
    })
    const actions = el('div', 'admin-content__dialog-actions')
    actions.append(cancelButton, saveButton)
    wrap.append(actions)
    wrap.addEventListener('submit', (event) => {
      event.preventDefault()
      void save()
    })

    const created = createDialog({
      title: isEdit ? 'Edit section' : 'New section',
      children: wrap,
      className: 'admin-content-dialog-scrim',
      panelClassName: 'admin-content-dialog',
      onClose: () => {
        dialogOpen = false
        if (dialog === created) dialog = null
        removeBusyBlockers()
        // Drop the spent dialog node so closed dialogs do not accumulate
        // in the DOM over a long editing session.
        try { created.remove() } catch { /* dialog already gone */ }
      },
    })
    created.setAttribute(isEdit ? 'data-section-edit-dialog' : 'data-section-create-dialog', '')
    mountDialog(created)
    try { titleField.input.focus() } catch { /* detached control */ }
  }

  /* ------------------------- question dialog ------------------------- */

  function openQuestionDialog({ parentId = null, question = null } = {}) {
    if (disposed || actionInFlight || dialogOpen) return
    const isEdit = Boolean(question)
    const row = question ?? null
    const sectionRow = selectedSectionRow()
    if (!sectionRow) return

    const titleField = createInput({
      label: 'Title',
      name: 'questionTitle',
      type: 'text',
      value: row?.title ?? '',
      required: true,
      placeholder: 'Question title',
      attrs: { 'data-question-title': '' },
    })
    const promptField = createInput({
      label: 'Prompt (markdown)',
      name: 'questionPrompt',
      type: 'textarea',
      rows: 5,
      value: row?.prompt_md ?? row?.promptMd ?? '',
      required: true,
      placeholder: 'What the team reads…',
      attrs: { 'data-question-prompt': '' },
    })

    const initialParent = row ? (parentIdOf(row) ?? '') : (parentId ?? '')
    const parentOptions = [['', 'None — main question']]
    for (const main of questions.filter((item) => !parentIdOf(item)).sort(compareOrder)) {
      const mainId = questionIdOf(main)
      if (row && mainId === questionIdOf(row)) continue
      parentOptions.push([mainId, titleOf(main, 'Untitled question')])
    }
    const parentSelect = createSelect({
      label: 'Parent question',
      name: 'questionParent',
      value: initialParent,
      dataAttr: 'data-question-parent',
      hint: 'None for a main question. Sub-questions belong to a main question in this section.',
      options: parentOptions,
    })
    const parentError = el('p', 'admin-content__field-error')
    parentError.setAttribute('data-question-parent-error', '')
    parentError.hidden = true
    parentSelect.wrap.append(parentError)

    const pointsField = createInput({
      label: 'Points',
      name: 'questionPoints',
      type: 'number',
      value: row?.points != null ? String(row.points) : '0',
      hint: 'Awarded once, on solve.',
      attrs: { 'data-question-points': '', inputmode: 'numeric', min: '0', step: '1' },
    })
    const maxAttemptsField = createInput({
      label: 'Max attempts',
      name: 'questionMaxAttempts',
      type: 'number',
      value: row?.max_attempts != null ? String(row.max_attempts) : '',
      hint: 'Blank means unlimited attempts.',
      placeholder: 'Unlimited',
      attrs: { 'data-question-max-attempts': '', inputmode: 'numeric', min: '1', step: '1' },
    })

    const checkSelect = createSelect({
      label: 'Check mode',
      name: 'questionCheckMode',
      value: row?.check_mode ?? 'auto',
      dataAttr: 'data-question-check-mode',
      options: [
        ['auto', 'Auto — checked against accepted answers'],
        ['admin', 'Admin — organizer verifies'],
      ],
    })

    const requiresCheck = createCheck({
      label: 'Requires an answer',
      name: 'questionRequiresAnswer',
      checked: row ? (row.requires_answer ?? row.requiresAnswer) !== false : true,
      dataAttr: 'data-question-requires-answer',
    })
    const pointingCheck = createCheck({
      label: 'Has a pointing task',
      name: 'questionPointingTask',
      checked: Boolean(row?.has_pointing_task),
      dataAttr: 'data-question-pointing-task',
    })
    const pointingBonusField = createInput({
      label: 'Pointing bonus',
      name: 'questionPointingBonus',
      type: 'number',
      value: row?.pointing_bonus != null ? String(row.pointing_bonus) : '0',
      hint: 'Must be above 0 while the pointing task is on.',
      attrs: { 'data-question-pointing-bonus': '', inputmode: 'numeric', min: '0', step: '1' },
    })

    const meta = row?.solution_meta && typeof row.solution_meta === 'object' ? row.solution_meta : {}
    const metaTimeField = createInput({
      label: 'Solution time',
      name: 'questionMetaTime',
      type: 'text',
      value: meta.time != null ? String(meta.time) : '',
      attrs: { 'data-question-meta-time': '' },
    })
    const metaPlaceField = createInput({
      label: 'Solution place',
      name: 'questionMetaPlace',
      type: 'text',
      value: meta.place != null ? String(meta.place) : '',
      attrs: { 'data-question-meta-place': '' },
    })
    const metaObjectField = createInput({
      label: 'Solution object',
      name: 'questionMetaObject',
      type: 'text',
      value: meta.object != null ? String(meta.object) : '',
      attrs: { 'data-question-meta-object': '' },
    })
    const metaConstellationField = createInput({
      label: 'Solution constellation',
      name: 'questionMetaConstellation',
      type: 'text',
      value: meta.constellation != null ? String(meta.constellation) : '',
      attrs: { 'data-question-meta-constellation': '' },
    })

    const mapXField = createInput({
      label: 'Map X (0–100)',
      name: 'questionMapX',
      type: 'number',
      value: row?.map_x != null ? String(row.map_x) : '',
      hint: 'Sub-questions only: percent across the map image. Blank leaves it unset.',
      attrs: { 'data-question-map-x': '', inputmode: 'decimal', min: '0', max: '100', step: 'any' },
    })
    const mapYField = createInput({
      label: 'Map Y (0–100)',
      name: 'questionMapY',
      type: 'number',
      value: row?.map_y != null ? String(row.map_y) : '',
      attrs: { 'data-question-map-y': '', inputmode: 'decimal', min: '0', max: '100', step: 'any' },
    })
    const mapLabelField = createInput({
      label: 'Map label',
      name: 'questionMapLabel',
      type: 'text',
      value: row?.map_label ?? '',
      attrs: { 'data-question-map-label': '' },
    })

    const activeCheck = createCheck({
      label: 'Active',
      name: 'questionActive',
      checked: row ? isActiveOf(row) : false,
      dataAttr: 'data-question-active',
    })

    const activationHint = el('p', 'admin-content__activation-hint')
    activationHint.setAttribute('data-question-activation-hint', '')
    activationHint.hidden = true

    const activationError = el('p', 'admin-content__dialog-error')
    activationError.setAttribute('role', 'alert')
    activationError.setAttribute('data-question-activation-error', '')
    activationError.hidden = true

    const dialogError = el('p', 'admin-content__dialog-error')
    dialogError.setAttribute('role', 'alert')
    dialogError.setAttribute('data-content-dialog-error', '')
    dialogError.hidden = true

    function formCandidate() {
      return {
        id: row ? questionIdOf(row) : null,
        parent_id: parentSelect.select.value || null,
        check_mode: checkSelect.select.value,
        requires_answer: requiresCheck.input.checked,
        has_pointing_task: pointingCheck.input.checked,
        pointing_bonus: toIntOrNull(pointingBonusField.input.value) ?? 0,
        has_accepted_answers: row ? hasAcceptedAnswersOf(row) : false,
      }
    }

    function refreshActivationHint() {
      if (!activeCheck.input.checked) {
        activationHint.hidden = true
        activationHint.textContent = ''
        return
      }
      const blockers = activationBlockers({
        question: formCandidate(),
        section: sectionRow,
        questions,
      })
      if (!blockers.length) {
        activationHint.hidden = true
        activationHint.textContent = ''
        return
      }
      activationHint.textContent = `Cannot activate yet: ${blockers.map((b) => b.message).join(' ')}`
      activationHint.hidden = false
    }

    const wrap = el('form', 'admin-content__form')
    wrap.setAttribute('novalidate', '')
    wrap.append(
      titleField,
      promptField,
      parentSelect.wrap,
      pointsField,
      maxAttemptsField,
      checkSelect.wrap,
      requiresCheck.labelEl,
      pointingCheck.labelEl,
      pointingBonusField,
      el('p', 'admin-content__form-subtitle', 'Revealed when solved'),
      metaTimeField,
      metaPlaceField,
      metaObjectField,
      metaConstellationField,
      el('p', 'admin-content__form-subtitle', 'Map point'),
      mapXField,
      mapYField,
      mapLabelField,
      activeCheck.labelEl,
      activationHint,
      activationError,
      dialogError,
    )
    wrap.addEventListener('input', refreshActivationHint)
    wrap.addEventListener('change', refreshActivationHint)
    refreshActivationHint()

    let saveButton = null

    function showDialogError(message, fieldKey) {
      dialogError.textContent = message
      dialogError.hidden = false
      setLive(message)
      const fieldMap = {
        title: titleField,
        prompt_md: promptField,
        points: pointsField,
        max_attempts: maxAttemptsField,
        pointing_bonus: pointingBonusField,
        map_x: mapXField,
        map_y: mapYField,
        map_label: mapLabelField,
      }
      if (fieldKey && fieldMap[fieldKey]) {
        fieldMap[fieldKey].setError(message)
        try { fieldMap[fieldKey].input.focus() } catch { /* detached control */ }
      }
    }

    function parseWhole(value) {
      if (value.trim() === '') return null
      const number = Number(value)
      return Number.isFinite(number) && Number.isInteger(number) ? number : NaN
    }

    async function save() {
      if (disposed || actionInFlight || !dialog) return
      for (const field of [titleField, promptField, pointsField, maxAttemptsField, pointingBonusField, mapXField, mapYField]) {
        field.clearError()
      }
      parentError.hidden = true
      parentError.textContent = ''
      activationError.hidden = true
      activationError.textContent = ''
      dialogError.hidden = true
      dialogError.textContent = ''

      const title = titleField.input.value.trim()
      if (!title) {
        titleField.setError('Give the question a title.')
        try { titleField.input.focus() } catch { /* detached control */ }
        return
      }
      const prompt = promptField.input.value
      if (!prompt.trim()) {
        promptField.setError('Give the question a prompt.')
        try { promptField.input.focus() } catch { /* detached control */ }
        return
      }
      const points = parseWhole(pointsField.input.value)
      if (points == null || Number.isNaN(points) || points < 0) {
        pointsField.setError('Points must be a whole number of 0 or more.')
        try { pointsField.input.focus() } catch { /* detached control */ }
        return
      }
      const maxAttemptsRaw = maxAttemptsField.input.value.trim()
      const maxAttempts = maxAttemptsRaw === '' ? null : parseWhole(maxAttemptsRaw)
      if (maxAttemptsRaw !== '' && (maxAttempts == null || Number.isNaN(maxAttempts) || maxAttempts <= 0)) {
        maxAttemptsField.setError('Max attempts must be above 0, or blank for unlimited.')
        try { maxAttemptsField.input.focus() } catch { /* detached control */ }
        return
      }
      const bonusRaw = pointingBonusField.input.value.trim()
      const pointingBonus = bonusRaw === '' ? 0 : parseWhole(bonusRaw)
      if (bonusRaw !== '' && (pointingBonus == null || Number.isNaN(pointingBonus) || pointingBonus < 0)) {
        pointingBonusField.setError('The pointing bonus must be a whole number of 0 or more.')
        try { pointingBonusField.input.focus() } catch { /* detached control */ }
        return
      }
      const bonus = pointingBonus ?? 0

      const parseMap = (value) => {
        if (value.trim() === '') return null
        const number = Number(value)
        return Number.isFinite(number) ? number : NaN
      }
      const mapX = parseMap(mapXField.input.value)
      if (mapX != null && (Number.isNaN(mapX) || mapX < 0 || mapX > 100)) {
        mapXField.setError('Map X must be between 0 and 100.')
        try { mapXField.input.focus() } catch { /* detached control */ }
        return
      }
      const mapY = parseMap(mapYField.input.value)
      if (mapY != null && (Number.isNaN(mapY) || mapY < 0 || mapY > 100)) {
        mapYField.setError('Map Y must be between 0 and 100.')
        try { mapYField.input.focus() } catch { /* detached control */ }
        return
      }

      const parentId = parentSelect.select.value || null
      if (parentId) {
        const parent = questions.find((item) => questionIdOf(item) === parentId)
        if (!parent || parentIdOf(parent)) {
          parentError.textContent = 'A sub-question’s parent must be a main question in the same section.'
          parentError.hidden = false
          try { parentSelect.select.focus() } catch { /* detached control */ }
          return
        }
        if (row && childrenOf(questionIdOf(row)).length) {
          parentError.textContent = 'A question with sub-questions cannot become a sub-question itself.'
          parentError.hidden = false
          try { parentSelect.select.focus() } catch { /* detached control */ }
          return
        }
      }

      const solutionMeta = {}
      const metaEntries = [
        ['time', metaTimeField.input.value],
        ['place', metaPlaceField.input.value],
        ['object', metaObjectField.input.value],
        ['constellation', metaConstellationField.input.value],
      ]
      for (const [key, value] of metaEntries) {
        if (value.trim()) solutionMeta[key] = value.trim()
      }

      const sortOrder = row
        ? Number(row.sort_order ?? row.sortOrder ?? 0)
        : questions
            .filter((item) => parentIdOf(item) === parentId)
            .reduce((max, item) => Math.max(max, Number(item.sort_order ?? item.sortOrder ?? 0)), 0) + 1

      const payload = {
        section_id: selectedSectionId,
        parent_id: parentId,
        sort_order: sortOrder,
        title,
        prompt_md: promptField.input.value,
        points,
        max_attempts: maxAttempts,
        check_mode: checkSelect.select.value,
        requires_answer: requiresCheck.input.checked,
        has_pointing_task: pointingCheck.input.checked,
        pointing_bonus: bonus,
        solution_meta: Object.keys(solutionMeta).length ? solutionMeta : null,
        map_x: mapX,
        map_y: mapY,
        map_label: mapLabelField.input.value.trim() ? mapLabelField.input.value.trim() : null,
        is_active: activeCheck.input.checked,
      }

      if (payload.is_active) {
        const blockers = activationBlockers({
          question: { ...payload, id: row ? questionIdOf(row) : null, has_accepted_answers: row ? hasAcceptedAnswersOf(row) : false },
          section: sectionRow,
          questions,
        })
        if (blockers.length) {
          const message = blockers.map((blocker) => blocker.message).join(' ')
          activationError.textContent = `Cannot activate yet: ${message}`
          activationError.hidden = false
          refreshActivationHint()
          setLive(activationError.textContent)
          const firstField = blockers[0].field
          const focusTarget =
            firstField === 'pointing_bonus' ? pointingBonusField.input
            : firstField === 'parent_id' ? parentSelect.select
            : activeCheck.input
          try { focusTarget.focus() } catch { /* detached control */ }
          return
        }
      }

      actionInFlight = true
      setDialogControlsBusy(true)
      if (saveButton) saveButton.textContent = 'Saving…'
      try {
        if (isEdit) await admin.updateQuestion(questionIdOf(row), payload)
        else await admin.createQuestion(payload)
      } catch (error) {
        if (disposed) return
        actionInFlight = false
        setDialogControlsBusy(false)
        if (saveButton) saveButton.textContent = isEdit ? 'Save question' : 'Create question'
        showDialogError(
          contentErrorMessage(error, 'Could not save this question. Check the details and try again.'),
          error?.field,
        )
        return
      }
      if (disposed) return
      actionInFlight = false
      setDialogControlsBusy(false)
      closeDialog()
      await load({ silent: true, force: true })
      if (disposed) return
      const message = isEdit ? 'Question saved.' : 'Question created.'
      setStatus(message)
      setLive(message)
      showToast(message)
      try { heading.focus() } catch { /* detached control */ }
    }

    function toIntOrNull(value) {
      const parsed = parseWhole(String(value ?? ''))
      return parsed == null || Number.isNaN(parsed) ? null : parsed
    }

    const cancelButton = createButton({
      label: 'Cancel',
      variant: 'secondary',
      attrs: { 'data-action': 'cancel-question-dialog' },
      onClick: () => { if (!actionInFlight) closeDialog() },
    })
    saveButton = createButton({
      label: isEdit ? 'Save question' : 'Create question',
      variant: 'primary',
      className: 'admin-content__dialog-confirm',
      attrs: {
        'data-action': isEdit ? 'confirm-update-question' : 'confirm-create-question',
        'data-question-id': row ? questionIdOf(row) : '',
        'data-parent-id': parentId ?? '',
      },
      onClick: () => { void save() },
    })
    const actions = el('div', 'admin-content__dialog-actions')
    actions.append(cancelButton, saveButton)
    wrap.append(actions)
    wrap.addEventListener('submit', (event) => {
      event.preventDefault()
      void save()
    })

    const created = createDialog({
      title: isEdit ? 'Edit question' : parentId ? 'New sub-question' : 'New question',
      children: wrap,
      className: 'admin-content-dialog-scrim',
      panelClassName: 'admin-content-dialog',
      onClose: () => {
        dialogOpen = false
        if (dialog === created) dialog = null
        removeBusyBlockers()
        // Drop the spent dialog node so closed dialogs do not accumulate
        // in the DOM over a long editing session.
        try { created.remove() } catch { /* dialog already gone */ }
      },
    })
    created.setAttribute(isEdit ? 'data-question-edit-dialog' : 'data-question-create-dialog', '')
    mountDialog(created)
    try { titleField.input.focus() } catch { /* detached control */ }
  }

  /* ------------------------- story page dialog (T20) ------------------------- */

  function openStoryPageDialog({ question, page = null } = {}) {
    if (disposed || actionInFlight || dialogOpen || !question) return
    const isEdit = Boolean(page)
    const questionId = questionIdOf(question)

    const titleField = createInput({
      label: 'Title',
      name: 'storyTitle',
      type: 'text',
      value: page?.title ?? '',
      placeholder: 'Story page title',
      attrs: { 'data-story-title': '' },
    })
    const bodyField = createInput({
      label: 'Story text (markdown)',
      name: 'storyBody',
      type: 'textarea',
      rows: 6,
      value: page?.body_md ?? page?.bodyMd ?? '',
      required: true,
      placeholder: 'What the team reads…',
      attrs: { 'data-story-body': '' },
    })
    const dialogError = el('p', 'admin-content__dialog-error')
    dialogError.setAttribute('role', 'alert')
    dialogError.setAttribute('data-story-dialog-error', '')
    dialogError.setAttribute('data-content-dialog-error', '')
    dialogError.hidden = true

    const wrap = el('form', 'admin-content__form')
    wrap.setAttribute('novalidate', '')
    wrap.append(titleField, bodyField, dialogError)

    let saveButton = null

    function showDialogError(message, fieldKey) {
      dialogError.textContent = message
      dialogError.hidden = false
      setLive(message)
      if (fieldKey === 'body_md') {
        bodyField.setError(message)
        try { bodyField.input.focus() } catch { /* detached control */ }
      }
    }

    async function save() {
      if (disposed || actionInFlight || !dialog) return
      bodyField.clearError()
      dialogError.hidden = true
      dialogError.textContent = ''
      if (!bodyField.input.value.trim()) {
        bodyField.setError('Give the story page some text.')
        setLive('Give the story page some text.')
        try { bodyField.input.focus() } catch { /* detached control */ }
        return
      }
      const payload = {
        question_id: questionId,
        title: titleField.input.value.trim(),
        body_md: bodyField.input.value,
      }
      actionInFlight = true
      setDialogControlsBusy(true)
      if (saveButton) saveButton.textContent = 'Saving…'
      try {
        if (isEdit) await admin.updateStoryPage(storyIdOf(page), payload)
        else await admin.createStoryPage(payload)
      } catch (error) {
        if (disposed) return
        actionInFlight = false
        setDialogControlsBusy(false)
        if (saveButton) saveButton.textContent = isEdit ? 'Save story page' : 'Create story page'
        showDialogError(
          contentErrorMessage(error, 'Could not save this story page. Check the details and try again.'),
          error?.field,
        )
        return
      }
      if (disposed) return
      actionInFlight = false
      setDialogControlsBusy(false)
      closeDialog()
      await afterDetailMutation(
        questionId,
        ['storyPages'],
        isEdit ? 'Story page saved.' : 'Story page created.',
      )
      focusDetailHeading('story')
    }

    const cancelButton = createButton({
      label: 'Cancel',
      variant: 'secondary',
      attrs: { 'data-action': 'cancel-story-dialog' },
      onClick: () => { if (!actionInFlight) closeDialog() },
    })
    saveButton = createButton({
      label: isEdit ? 'Save story page' : 'Create story page',
      variant: 'primary',
      className: 'admin-content__dialog-confirm',
      attrs: {
        'data-action': isEdit ? 'confirm-update-story-page' : 'confirm-create-story-page',
        'data-question-id': questionId,
        'data-story-page-id': page ? storyIdOf(page) : '',
      },
      onClick: () => { void save() },
    })
    const actions = el('div', 'admin-content__dialog-actions')
    actions.append(cancelButton, saveButton)
    wrap.append(actions)
    wrap.addEventListener('submit', (event) => {
      event.preventDefault()
      void save()
    })

    const created = createDialog({
      title: isEdit ? 'Edit story page' : 'New story page',
      children: wrap,
      className: 'admin-content-dialog-scrim',
      panelClassName: 'admin-content-dialog',
      onClose: () => {
        dialogOpen = false
        if (dialog === created) dialog = null
        removeBusyBlockers()
        try { created.remove() } catch { /* dialog already gone */ }
      },
    })
    created.setAttribute(isEdit ? 'data-story-page-edit-dialog' : 'data-story-page-create-dialog', '')
    created.setAttribute('data-question-id', questionId)
    mountDialog(created)
    try { titleField.input.focus() } catch { /* detached control */ }
  }

  function openDeleteStoryPageDialog(page, questionId) {
    const pageTitle = String(page?.title ?? '').trim() || 'Untitled story page'
    const pageId = storyIdOf(page)
    openConfirmDialog({
      title: 'Delete this story page?',
      consequence: `Delete “${pageTitle}”? Its media will also be removed. This cannot be undone.`,
      confirmLabel: 'Delete story page',
      busyLabel: 'Deleting…',
      variant: 'destructive',
      errorFallback: 'Could not delete this story page. Refresh the content and try again.',
      dialogAttr: 'data-story-page-delete-dialog',
      actionKind: 'delete-story-page',
      onConfirm: async () => {
        await admin.deleteStoryPage(pageId)
        return 'Story page deleted.'
      },
      afterConfirm: async () => {
        if (storyMediaOpenId === pageId) storyMediaOpenId = null
        await fetchDetailKind(questionId, 'storyPages')
      },
    })
  }

  function openDeleteAnswerDialog(answer, questionRow) {
    const questionId = questionIdOf(questionRow)
    const alias = answerTextOf(answer)
    openConfirmDialog({
      title: 'Remove this accepted answer?',
      consequence: `Remove “${alias}” from “${titleOf(questionRow, 'Untitled question')}”? If this is its last accepted answer on an active auto-checked question, the removal will be refused until a replacement is added.`,
      confirmLabel: 'Remove answer',
      busyLabel: 'Removing…',
      variant: 'destructive',
      errorFallback: 'Could not remove this accepted answer. Refresh the content and try again.',
      dialogAttr: 'data-accepted-answer-delete-dialog',
      actionKind: 'delete-accepted-answer',
      onConfirm: async () => {
        await admin.deleteAcceptedAnswer(answerIdOf(answer))
        return 'Accepted answer removed.'
      },
      afterConfirm: async () => {
        await fetchDetailKind(questionId, 'answers')
      },
    })
  }

  function openDeleteMediaDialog(media, questionId, ownerKind, ownerId) {
    const alt = String(media?.alt ?? '')
    openConfirmDialog({
      title: 'Remove this media?',
      consequence: `Remove this media? Alt text: “${alt}”. It will disappear for teams right away.`,
      confirmLabel: 'Remove media',
      busyLabel: 'Removing…',
      variant: 'destructive',
      errorFallback: 'Could not remove this media. Refresh the content and try again.',
      dialogAttr: 'data-media-delete-dialog',
      actionKind: 'delete-media',
      onConfirm: async () => {
        await admin.deleteMedia(mediaIdOf(media))
        return 'Media removed.'
      },
      afterConfirm: async () => {
        const kind = ownerKind === 'question' ? 'media' : `storyMedia:${ownerId}`
        await fetchDetailKind(questionId, kind)
      },
    })
  }

  /* ------------------------- confirmation dialog ------------------------- */

  function openConfirmDialog({
    title,
    consequence,
    confirmLabel,
    busyLabel,
    variant = 'primary',
    errorFallback,
    dialogAttr,
    actionKind,
    onConfirm,
    afterConfirm = null,
  }) {
    if (disposed || actionInFlight || dialogOpen) return

    const wrap = el('div', 'admin-content-action')
    wrap.append(el('p', 'admin-content-action__consequence', consequence))
    const actionError = el('p', 'admin-content-action__error')
    actionError.setAttribute('role', 'alert')
    actionError.setAttribute('data-content-action-error', '')
    actionError.hidden = true
    wrap.append(actionError)

    let confirmButton = null

    async function confirmAction() {
      if (disposed || actionInFlight || !dialog) return
      actionInFlight = true
      actionError.hidden = true
      actionError.textContent = ''
      setDialogControlsBusy(true)
      if (confirmButton) confirmButton.textContent = busyLabel

      let message
      try {
        message = await onConfirm()
      } catch (error) {
        if (disposed) return
        actionInFlight = false
        setDialogControlsBusy(false)
        if (confirmButton) confirmButton.textContent = confirmLabel
        const text = contentErrorMessage(error, errorFallback)
        actionError.textContent = text
        actionError.hidden = false
        setLive(text)
        try { confirmButton.focus() } catch { /* detached control */ }
        return
      }
      if (disposed) return
      // T20 hooks refetch their detail kinds here (still busy-guarded)
      // so the tree reload below renders the fresh panel in one pass.
      if (afterConfirm) {
        try { await afterConfirm() } catch { /* detail fetch records its own error state */ }
      }
      if (disposed) return
      actionInFlight = false
      setDialogControlsBusy(false)
      closeDialog()
      await load({ silent: true, force: true })
      if (disposed) return
      const text = typeof message === 'string' && message ? message : 'Done.'
      setStatus(text)
      setLive(text)
      showToast(text)
      try { heading.focus() } catch { /* detached control */ }
    }

    const cancelButton = createButton({
      label: 'Cancel',
      variant: 'secondary',
      attrs: { 'data-action': 'cancel-content-action' },
      onClick: () => { if (!actionInFlight) closeDialog() },
    })
    confirmButton = createButton({
      label: confirmLabel,
      variant,
      className: 'admin-content-action__confirm',
      attrs: { 'data-action': 'confirm-content-action', 'data-content-action': actionKind },
      onClick: () => { void confirmAction() },
    })
    const actions = el('div', 'admin-content-action__actions')
    actions.append(cancelButton, confirmButton)
    wrap.append(actions)

    const created = createDialog({
      title,
      children: wrap,
      className: 'admin-content-dialog-scrim',
      panelClassName: 'admin-content-dialog',
      onClose: () => {
        dialogOpen = false
        if (dialog === created) dialog = null
        removeBusyBlockers()
        // Drop the spent dialog node so closed dialogs do not accumulate
        // in the DOM over a long editing session.
        try { created.remove() } catch { /* dialog already gone */ }
      },
    })
    created.setAttribute('data-content-action-dialog', '')
    created.setAttribute(dialogAttr, '')
    mountDialog(created)
    try { confirmButton.focus() } catch { /* detached control */ }
  }

  function openToggleSectionDialog(row) {
    const active = isActiveOf(row)
    const title = titleOf(row, 'Untitled section')
    openConfirmDialog({
      title: active ? 'Deactivate this section?' : 'Activate this section?',
      consequence: active
        ? `Deactivate “${title}”? Teams will no longer see this section. Progress and points already earned are kept — nothing is deleted.`
        : `Activate “${title}”? Teams that have unlocked it can open it immediately.`,
      confirmLabel: active ? 'Deactivate section' : 'Activate section',
      busyLabel: active ? 'Deactivating…' : 'Activating…',
      variant: active ? 'destructive' : 'primary',
      errorFallback: 'Could not change this section. Refresh the content and try again.',
      dialogAttr: active ? 'data-section-deactivate-dialog' : 'data-section-activate-dialog',
      actionKind: active ? 'deactivate-section' : 'activate-section',
      onConfirm: async () => {
        if (active) await admin.deleteSection(sectionIdOf(row))
        else await admin.updateSection(sectionIdOf(row), { is_active: true })
        return active ? 'Section deactivated.' : 'Section activated.'
      },
    })
  }

  function onToggleQuestion(row) {
    if (disposed || actionInFlight || dialogOpen) return
    const active = isActiveOf(row)
    const title = titleOf(row, 'Untitled question')
    if (!active) {
      const blockers = activationBlockers({
        question: row,
        section: selectedSectionRow(),
        questions,
      })
      if (blockers.length) {
        const message = `Cannot activate “${title}”: ${blockers.map((b) => b.message).join(' ')}`
        setStatus(message, { error: true })
        setLive(message)
        return
      }
    } else {
      const blocker = deactivationBlocker({ question: row, questions })
      if (blocker) {
        const message = `Cannot deactivate “${title}”: ${blocker}`
        setStatus(message, { error: true })
        setLive(message)
        return
      }
    }
    openConfirmDialog({
      title: active ? 'Deactivate this question?' : 'Activate this question?',
      consequence: active
        ? `Deactivate “${title}”? Teams will no longer see it${parentIdOf(row) ? '' : ' (and its sub-questions)'}. Progress already earned is kept — nothing is deleted.`
        : `Activate “${title}”? It becomes available to teams that can reach it.`,
      confirmLabel: active ? 'Deactivate question' : 'Activate question',
      busyLabel: active ? 'Deactivating…' : 'Activating…',
      variant: active ? 'destructive' : 'primary',
      errorFallback: 'Could not change this question. Refresh the content and try again.',
      dialogAttr: active ? 'data-question-deactivate-dialog' : 'data-question-activate-dialog',
      actionKind: active ? 'deactivate-question' : 'activate-question',
      onConfirm: async () => {
        await admin.setQuestionActive(questionIdOf(row), !active)
        return active ? 'Question deactivated.' : 'Question activated.'
      },
    })
  }

  /* ------------------------- moves ------------------------- */

  async function onMoveQuestion(row, direction) {
    if (disposed || actionInFlight || dialogOpen) return
    actionInFlight = true
    section.setAttribute('aria-busy', 'true')
    try {
      await admin.moveQuestion(questionIdOf(row), direction)
    } catch (error) {
      if (disposed) return
      actionInFlight = false
      section.setAttribute('aria-busy', 'false')
      const message = contentErrorMessage(error, 'Could not reorder this question. Refresh the content and try again.')
      setStatus(message, { error: true })
      setLive(message)
      return
    }
    await load({ silent: true, force: true })
    actionInFlight = false
    section.setAttribute('aria-busy', 'false')
    if (disposed) return
    const message = 'Questions reordered.'
    setStatus(message)
    setLive(message)
    showToast(message)
  }

  async function onMoveSection(row, direction) {
    if (disposed || actionInFlight || dialogOpen) return
    actionInFlight = true
    section.setAttribute('aria-busy', 'true')
    try {
      await admin.moveSection(sectionIdOf(row), direction)
    } catch (error) {
      if (disposed) return
      actionInFlight = false
      section.setAttribute('aria-busy', 'false')
      const message = contentErrorMessage(error, 'Could not reorder this section. Refresh the content and try again.')
      setStatus(message, { error: true })
      setLive(message)
      return
    }
    await load({ silent: true, force: true })
    actionInFlight = false
    section.setAttribute('aria-busy', 'false')
    if (disposed) return
    const message = 'Sections reordered.'
    setStatus(message)
    setLive(message)
    showToast(message)
  }

  /*
   * RF12 realtime: debounced `admin:overview` hints call
   * `refetchContentSilent()`, which still skips while a dialog is open, a
   * mutation is in flight, or an inline detail form holds unsaved input
   * (a selected file / typed alt or answer) — otherwise the focus refetch
   * after the file picker closes would rebuild the panel and wipe the
   * selection before submit (live-found bug). The 30s interval + focus
   * fallback always runs alongside realtime via the wiring helper;
   * cleanup tears the subscription down with the timers.
   */
  function detailFormsDirty() {
    const forms = container.querySelectorAll(
      'form[data-media-add-form], form[data-answer-add-form]',
    )
    for (const form of forms) {
      for (const input of form.querySelectorAll('input, textarea')) {
        if (input.type === 'file') {
          if (input.files && input.files.length > 0) return true
        } else if (String(input.value ?? '').trim() !== '') {
          return true
        }
      }
    }
    return false
  }

  function refetchContentSilent() {
    if (
      disposed ||
      document.hidden ||
      dialogOpen ||
      actionInFlight ||
      filePickerPending ||
      hasDirtyInlineForm()
    ) {
      return Promise.resolve(false)
    }
    return load({ silent: true })
  }
  container.refetchContentSilent = refetchContentSilent

  const disposeRealtime = wireRealtimeRefetch({
    subscribe: (handlers) =>
      typeof realtime?.subscribeAdmin === 'function'
        ? realtime.subscribeAdmin(ADMIN_OVERVIEW_CHANNEL, handlers)
        : null,
    refetch: () => refetchContentSilent(),
    fallbackIntervalMs: CONTENT_REFRESH_MS,
    fallbackWhileDisconnectedOnly: false,
  })

  void load()

  return () => {
    if (disposed) return
    disposed = true
    loadVersion += 1
    clearFilePickerPending()
    revokePreviewObjectUrl()
    try { globalThis.window?.removeEventListener?.('focus', onWindowFocus) } catch { /* no window */ }
    disposeRealtime()
    removeBusyBlockers()
    actionInFlight = false
    dialogOpen = false
    if (dialog) {
      const current = dialog
      dialog = null
      try { current.hide() } catch { /* dialog already gone */ }
      try { current.remove() } catch { /* dialog already gone */ }
    }
  }
}

export const renderContentScreen = renderContent
