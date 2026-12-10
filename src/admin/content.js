/**
 * Content editor: sections and questions (T19, SPEC.md 7, ACCEPTANCE 4).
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
      'Sections and questions, edited live. New content starts inactive: add its sub-questions, accepted answers and bonuses, then activate it.',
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
      variant: selected ? 'primary' : 'secondary',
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
    card.append(actions)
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
        sections = Array.isArray(payload) ? payload : []
        const wanted = requestedSelection ?? selectedSectionId
        selectedSectionId =
          sections.find((row) => sectionIdOf(row) === wanted) != null
            ? wanted
            : sections[0]
              ? sectionIdOf(sections[0])
              : null
        questions = []
        questionsLoaded = false
        if (selectedSectionId) {
          const questionPayload = await admin.listQuestions(selectedSectionId)
          if (disposed || version !== loadVersion) return false
          questions = Array.isArray(questionPayload) ? questionPayload : []
          questionsLoaded = true
        } else {
          questionsLoaded = true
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
   * `refetchContentSilent()`, which still skips while a dialog is open or a
   * mutation is in flight so the tree cannot swap under the modal. The 30s
   * interval + focus fallback always runs alongside realtime via the wiring
   * helper; cleanup tears the subscription down with the timers.
   */
  function refetchContentSilent() {
    if (disposed || document.hidden || dialogOpen || actionInFlight) {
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
