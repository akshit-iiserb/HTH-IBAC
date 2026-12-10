// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MOCK_ADMIN_KEY,
  getMockAdminActions,
  mockAdmin,
  mockAuth,
  resetMockAdmin,
  resetMockAuth,
  resetMockGame,
} from '../lib/api/mock/index.js'
import { MOCK_SECTION_IDS } from '../lib/api/mock/game-fixtures.js'

const apiMocks = vi.hoisted(() => ({
  admin: {
    listSections: vi.fn(),
    getSection: vi.fn(),
    createSection: vi.fn(),
    updateSection: vi.fn(),
    deleteSection: vi.fn(),
    moveSection: vi.fn(),
    listQuestions: vi.fn(),
    getQuestion: vi.fn(),
    createQuestion: vi.fn(),
    updateQuestion: vi.fn(),
    setQuestionActive: vi.fn(),
    moveQuestion: vi.fn(),
  },
}))

vi.mock('../lib/api/index.js', () => ({
  admin: apiMocks.admin,
  isMockMode: () => true,
}))

import { renderContent } from './content.js'

const { s1: S1, s2: S2, s3: S3 } = MOCK_SECTION_IDS
const S1_Q1 = 'b1000000-0000-4000-8000-000000000001'
const S3_MAIN_1 = 'b3000000-0000-4000-8000-000000000001'
const S3_CHILD_1 = 'b3010000-0000-4000-8000-000000000001'

const cleanups = []

async function flush() {
  for (let i = 0; i < 16; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < 16; i++) await Promise.resolve()
}

async function mountContent() {
  await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
  const root = document.createElement('div')
  document.body.append(root)
  const cleanup = renderContent(root)
  cleanups.push(cleanup)
  return { root, cleanup }
}

function q(selector) {
  return document.querySelector(selector)
}

function qa(selector) {
  return [...document.querySelectorAll(selector)]
}

function setInput(input, value) {
  input.value = value
  input.dispatchEvent(new window.Event('input', { bubbles: true }))
  input.dispatchEvent(new window.Event('change', { bubbles: true }))
}

function setSelect(select, value) {
  select.value = value
  select.dispatchEvent(new window.Event('change', { bubbles: true }))
  select.dispatchEvent(new window.Event('input', { bubbles: true }))
}

function sectionOrder() {
  return qa('[data-action="select-section"]').map((button) => button.getAttribute('data-section-id'))
}

beforeEach(() => {
  document.body.innerHTML = ''
  window.localStorage.clear()
  document.documentElement.dataset.theme = 'heavens'
  resetMockAuth()
  resetMockGame()
  resetMockAdmin()
  for (const fn of Object.values(apiMocks.admin)) fn.mockReset()
  // Default boundary delegates to the real mock adapter: same store the
  // contestant mock reads, so edits made here are visible via mockGame.
  apiMocks.admin.listSections.mockImplementation(() => mockAdmin.listSections())
  apiMocks.admin.getSection.mockImplementation((id) => mockAdmin.getSection(id))
  apiMocks.admin.createSection.mockImplementation((input) => mockAdmin.createSection(input))
  apiMocks.admin.updateSection.mockImplementation((id, input) => mockAdmin.updateSection(id, input))
  apiMocks.admin.deleteSection.mockImplementation((id) => mockAdmin.deleteSection(id))
  apiMocks.admin.moveSection.mockImplementation((id, dir) => mockAdmin.moveSection(id, dir))
  apiMocks.admin.listQuestions.mockImplementation((id) => mockAdmin.listQuestions(id))
  apiMocks.admin.getQuestion.mockImplementation((id) => mockAdmin.getQuestion(id))
  apiMocks.admin.createQuestion.mockImplementation((input) => mockAdmin.createQuestion(input))
  apiMocks.admin.updateQuestion.mockImplementation((id, input) => mockAdmin.updateQuestion(id, input))
  apiMocks.admin.setQuestionActive.mockImplementation((id, active) => mockAdmin.setQuestionActive(id, active))
  apiMocks.admin.moveQuestion.mockImplementation((id, dir) => mockAdmin.moveQuestion(id, dir))
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup() } catch { /* already stopped */ }
  }
  document.body.innerHTML = ''
  window.localStorage.clear()
  resetMockAdmin()
  resetMockGame()
  resetMockAuth()
})

describe('content editor screen (T19)', () => {
  it('shows a loading skeleton while sections resolve', async () => {
    let resolveSections
    apiMocks.admin.listSections.mockImplementation(
      () => new Promise((resolve) => { resolveSections = resolve }),
    )
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    const root = document.createElement('div')
    document.body.append(root)
    const cleanup = renderContent(root)
    cleanups.push(cleanup)

    expect(q('[data-content-loading]')).not.toBeNull()
    expect(q('[data-content-loading]')?.textContent).toContain('Acquiring signal')

    resolveSections(await mockAdmin.listSections())
    await flush()
    expect(q('[data-content-loading]')).toBeNull()
    expect(q('[data-content-sections-panel]')).not.toBeNull()
  })

  it('renders the section list with counts/status and the selected section question tree', async () => {
    await mountContent()
    await flush()

    const panel = q('[data-content-sections-panel]')
    expect(panel).not.toBeNull()
    expect(panel.textContent).toContain('Time, Place, Object')
    expect(panel.textContent).toContain('time-place-object')
    expect(panel.textContent).toContain('Open')
    expect(panel.textContent).toContain('3 questions · 3 active')
    expect(q('[data-section-active="true"]')).not.toBeNull()

    // Default selection is the first section: three mains, no children.
    expect(q('[data-content-questions-title]')?.textContent).toContain('Time, Place, Object')
    expect(qa('[data-question-tree] > li')).toHaveLength(3)
    expect(q('[data-question-tree]')?.textContent).toContain('The Long Exposure')

    // Switching to S3 nests sub-questions under their main.
    q(`[data-action="select-section"][data-section-id="${S3}"]`).click()
    await flush()
    expect(q('[data-content-questions-title]')?.textContent).toContain('The Constellation Chase')
    expect(qa('[data-question-tree] > li')).toHaveLength(3)
    const children = q(`[data-question-children][data-parent-id="${S3_MAIN_1}"]`)
    expect(children).not.toBeNull()
    expect(children.querySelectorAll(':scope > li')).toHaveLength(5)
    expect(children.querySelector('[data-question-id="b3010000-0000-4000-8000-000000000001"]')).not.toBeNull()
    expect(q(`[data-question-tree] > li[data-question-id="${S3_MAIN_1}"]`)?.textContent).toContain('5/5 active sub-questions')
    expect(children.textContent).toContain('Map 18, 25')
  })

  it('shows an error state and recovers on retry', async () => {
    apiMocks.admin.listSections.mockRejectedValueOnce(new Error('boom'))
    await mountContent()
    await flush()

    expect(q('[data-content-error]')?.textContent).toContain('Signal lost')
    q('[data-action="retry-content"]').click()
    await flush()
    expect(q('[data-content-error]')).toBeNull()
    expect(q('[data-content-sections-panel]')).not.toBeNull()
  })

  it('shows the empty state when there are no sections', async () => {
    apiMocks.admin.listSections.mockResolvedValue([])
    await mountContent()
    await flush()

    expect(q('[data-content-empty]')?.textContent).toContain('No sections yet')
    expect(q('[data-action="create-section"]')).not.toBeNull()
  })

  it('creates a section from the dialog (inactive, selected, questions empty state)', async () => {
    await mountContent()
    await flush()

    q('[data-action="create-section"]').click()
    const dialog = q('[data-section-create-dialog]')
    expect(dialog).not.toBeNull()
    setInput(dialog.querySelector('[data-content-section-title]'), 'Bonus Orbit')
    setInput(dialog.querySelector('[data-content-section-slug]'), 'bonus-orbit')
    setSelect(dialog.querySelector('[data-content-section-progression]'), 'open')
    setInput(dialog.querySelector('[data-content-section-intro]'), 'A bonus round.')
    expect(dialog.querySelector('[data-content-section-active]').checked).toBe(false)

    dialog.querySelector('[data-action="confirm-create-section"]').click()
    await flush()

    expect(q('[data-section-create-dialog]')).toBeNull()
    const sections = await mockAdmin.listSections()
    const created = sections.find((row) => row.slug === 'bonus-orbit')
    expect(created).toMatchObject({ title: 'Bonus Orbit', progression: 'open', is_active: false })
    expect(q('[data-content-status]')?.textContent).toContain('Section created')
    expect(q('[data-content-questions-empty]')).not.toBeNull()
    expect(sectionOrder().at(-1)).toBe(created.id)
  })

  it('validates the section form inline (title required, slug shape)', async () => {
    await mountContent()
    await flush()

    q('[data-action="create-section"]').click()
    const dialog = q('[data-section-create-dialog]')
    dialog.querySelector('[data-action="confirm-create-section"]').click()
    await flush()
    expect(q('[data-section-create-dialog]')).not.toBeNull()
    expect(dialog.querySelector('[data-content-section-title]')?.closest('.hth-field')?.textContent).toContain('Give the section a title')

    setInput(dialog.querySelector('[data-content-section-title]'), 'Bad Slug Section')
    setInput(dialog.querySelector('[data-content-section-slug]'), 'Bad Slug!')
    dialog.querySelector('[data-action="confirm-create-section"]').click()
    await flush()
    expect(dialog.querySelector('[data-content-section-slug]')?.closest('.hth-field')?.textContent).toContain('lowercase letters')
    expect(await mockAdmin.listSections()).toHaveLength(3)
  })

  it('edits a section through the dialog and audits update_section', async () => {
    await mountContent()
    await flush()

    q(`[data-action="edit-section"][data-section-id="${S2}"]`).click()
    const dialog = q('[data-section-edit-dialog]')
    expect(dialog.querySelector('[data-content-section-title]').value).toBe('The Wiki Hop')
    setInput(dialog.querySelector('[data-content-section-title]'), 'The Wiki Hop, Edited')
    setSelect(dialog.querySelector('[data-content-section-progression]'), 'open')
    dialog.querySelector('[data-action="confirm-update-section"]').click()
    await flush()

    expect(q('[data-section-edit-dialog]')).toBeNull()
    expect(q('[data-content-sections-panel]')?.textContent).toContain('The Wiki Hop, Edited')
    expect(await mockAdmin.getSection(S2)).toMatchObject({
      title: 'The Wiki Hop, Edited',
      progression: 'open',
    })
    expect(getMockAdminActions().at(-1)).toMatchObject({
      action: 'update_section',
      details: expect.objectContaining({ title: 'The Wiki Hop, Edited', previous_is_active: true }),
    })
  })

  it('reorders sections with the up/down buttons', async () => {
    await mountContent()
    await flush()
    expect(sectionOrder()).toEqual([S1, S2, S3])

    q(`[data-action="move-section"][data-section-id="${S1}"][data-direction="down"]`).click()
    await flush()
    expect(sectionOrder()).toEqual([S2, S1, S3])
    expect((await mockAdmin.listSections()).map((row) => row.id)).toEqual([S2, S1, S3])

    q(`[data-action="move-section"][data-section-id="${S1}"][data-direction="up"]`).click()
    await flush()
    expect(sectionOrder()).toEqual([S1, S2, S3])

    // Edge buttons are disabled.
    expect(q(`[data-action="move-section"][data-section-id="${S1}"][data-direction="up"]`).disabled).toBe(true)
  })

  it('deactivates a section only after confirmation, and cancel leaves it active', async () => {
    await mountContent()
    await flush()

    // Cancel path first (S3): dialog opens, cancel keeps it active.
    q(`[data-action="toggle-section-active"][data-section-id="${S3}"]`).click()
    const cancelDialog = q('[data-section-deactivate-dialog]')
    expect(cancelDialog.textContent).toContain('nothing is deleted')
    cancelDialog.querySelector('[data-action="cancel-content-action"]').click()
    await flush()
    expect((await mockAdmin.getSection(S3)).is_active).toBe(true)

    // Confirm path (S2).
    q(`[data-action="toggle-section-active"][data-section-id="${S2}"]`).click()
    q('[data-section-deactivate-dialog] [data-action="confirm-content-action"]').click()
    await flush()
    expect((await mockAdmin.getSection(S2)).is_active).toBe(false)
    expect(q(`[data-action="toggle-section-active"][data-section-id="${S2}"]`)?.textContent).toContain('Activate')
    expect(q('[data-content-status]')?.textContent).toContain('Section deactivated')
  })

  it('creates a sub-question under a main from the tree button', async () => {
    await mountContent()
    await flush()
    q(`[data-action="select-section"][data-section-id="${S3}"]`).click()
    await flush()

    q(`[data-action="create-sub-question"][data-parent-id="${S3_MAIN_1}"]`).click()
    const dialog = q('[data-question-create-dialog]')
    expect(dialog).not.toBeNull()
    expect(dialog.querySelector('[data-question-parent]').value).toBe(S3_MAIN_1)
    setInput(dialog.querySelector('[data-question-title]'), 'Stop 6: Extra')
    setInput(dialog.querySelector('[data-question-prompt]'), 'One more stop.')
    setSelect(dialog.querySelector('[data-question-check-mode]'), 'admin')
    setInput(dialog.querySelector('[data-question-points]'), '20')
    setInput(dialog.querySelector('[data-question-map-x]'), '48')
    setInput(dialog.querySelector('[data-question-map-y]'), '52')
    setInput(dialog.querySelector('[data-question-map-label]'), 'Extra')
    dialog.querySelector('[data-action="confirm-create-question"]').click()
    await flush()

    expect(q('[data-question-create-dialog]')).toBeNull()
    const children = q(`[data-question-children][data-parent-id="${S3_MAIN_1}"]`)
    expect(children.querySelectorAll(':scope > li')).toHaveLength(6)
    expect(children.textContent).toContain('Stop 6: Extra')
    expect(children.textContent).toContain('Map 48, 52')
    const created = (await mockAdmin.listQuestions(S3)).find((row) => row.title === 'Stop 6: Extra')
    expect(created).toMatchObject({ parent_id: S3_MAIN_1, is_active: false, map_x: 48, map_y: 52 })
  })

  it('validates the question form inline (title, map range) and saves a corrected edit', async () => {
    await mountContent()
    await flush()

    q(`[data-action="edit-question"][data-question-id="${S1_Q1}"]`).click()
    const dialog = q('[data-question-edit-dialog]')
    expect(dialog).not.toBeNull()
    expect(dialog.querySelector('[data-question-title]').value).toBe('The Long Exposure')

    setInput(dialog.querySelector('[data-question-title]'), '')
    dialog.querySelector('[data-action="confirm-update-question"]').click()
    await flush()
    expect(dialog.querySelector('[data-question-title]')?.closest('.hth-field')?.textContent).toContain('Give the question a title')

    setInput(dialog.querySelector('[data-question-title]'), 'The Long Exposure, Edited')
    setInput(dialog.querySelector('[data-question-map-x]'), '150')
    dialog.querySelector('[data-action="confirm-update-question"]').click()
    await flush()
    expect(dialog.querySelector('[data-question-map-x]')?.closest('.hth-field')?.textContent).toContain('between 0 and 100')
    expect((await mockAdmin.getQuestion(S1_Q1)).title).toBe('The Long Exposure')

    setInput(dialog.querySelector('[data-question-map-x]'), '42')
    setInput(dialog.querySelector('[data-question-meta-time]'), '8 minutes-ish')
    dialog.querySelector('[data-action="confirm-update-question"]').click()
    await flush()
    expect(q('[data-question-edit-dialog]')).toBeNull()
    expect(await mockAdmin.getQuestion(S1_Q1)).toMatchObject({
      title: 'The Long Exposure, Edited',
      map_x: 42,
      solution_meta: expect.objectContaining({ time: '8 minutes-ish' }),
    })
  })

  it('blocks activation in the form with an inline message when no accepted answers exist', async () => {
    await mountContent()
    await flush()

    q('[data-action="create-question"]').click()
    const dialog = q('[data-question-create-dialog]')
    setInput(dialog.querySelector('[data-question-title]'), 'Unanswerable Hop')
    setInput(dialog.querySelector('[data-question-prompt]'), 'No answers yet.')
    // Auto + requires_answer are the defaults; tick Active.
    const active = dialog.querySelector('[data-question-active]')
    active.checked = true
    active.dispatchEvent(new window.Event('change', { bubbles: true }))
    await flush()
    expect(dialog.querySelector('[data-question-activation-hint]')?.textContent).toContain('accepted answer')

    dialog.querySelector('[data-action="confirm-create-question"]').click()
    await flush()
    const activationError = dialog.querySelector('[data-question-activation-error]')
    expect(activationError.hidden).toBe(false)
    expect(activationError.textContent).toContain('accepted answer')
    // Nothing was created: the blocker stopped the save before the adapter.
    expect((await mockAdmin.listQuestions(S1)).some((row) => row.title === 'Unanswerable Hop')).toBe(false)
  })

  it('blocks quick activation with a status message (no answers, then S3 child count)', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    const draft = await mockAdmin.createQuestion({
      section_id: S1,
      title: 'Needs Answers',
      prompt_md: 'Auto, no answers.',
      check_mode: 'auto',
      requires_answer: true,
    })
    await mountContent()
    await flush()

    q(`[data-action="toggle-question-active"][data-question-id="${draft.id}"]`).click()
    await flush()
    expect(q('[data-content-status]')?.textContent).toContain('Cannot activate')
    expect(q('[data-content-status]')?.textContent).toContain('accepted answer')
    expect(q('[data-content-action-dialog]')).toBeNull()
    expect((await mockAdmin.getQuestion(draft.id)).is_active).toBe(false)

    // S3: drop the main to 4 active children via the adapter, refresh, retry.
    q(`[data-action="select-section"][data-section-id="${S3}"]`).click()
    await flush()
    await mockAdmin.setQuestionActive(S3_MAIN_1, false)
    await mockAdmin.setQuestionActive(S3_CHILD_1, false)
    q('[data-action="refresh-content"]').click()
    await flush()
    q(`[data-action="toggle-question-active"][data-question-id="${S3_MAIN_1}"]`).click()
    await flush()
    expect(q('[data-content-status]')?.textContent).toContain('5-7 active sub-questions')
    expect(q('[data-content-status]')?.textContent).toContain('has 4')
    expect((await mockAdmin.getQuestion(S3_MAIN_1)).is_active).toBe(false)
  })

  it('surfaces the server trigger error in the dialog when deactivating a child would break the S3 rule', async () => {
    await mountContent()
    await flush()
    q(`[data-action="select-section"][data-section-id="${S3}"]`).click()
    await flush()

    q(`[data-action="edit-question"][data-question-id="${S3_CHILD_1}"]`).click()
    const dialog = q('[data-question-edit-dialog]')
    const active = dialog.querySelector('[data-question-active]')
    expect(active.checked).toBe(true)
    active.checked = false
    active.dispatchEvent(new window.Event('change', { bubbles: true }))
    dialog.querySelector('[data-action="confirm-update-question"]').click()
    await flush()

    // The client allows the save (inactive needs no activation check); the
    // server refuses and its readable message lands in the dialog.
    expect(q('[data-question-edit-dialog]')).not.toBeNull()
    const dialogError = dialog.querySelector('[data-content-dialog-error]')
    expect(dialogError.hidden).toBe(false)
    expect(dialogError.textContent).toContain('5-7 active sub-questions')
    expect(dialogError.textContent).toContain('has 4')
    expect((await mockAdmin.getQuestion(S3_CHILD_1)).is_active).toBe(true)
  })

  it('moves a question with the up button and cleans up dialogs on unmount', async () => {
    const { root, cleanup } = await mountContent()
    await flush()

    const q2 = 'b1000000-0000-4000-8000-000000000002'
    q(`[data-action="move-question"][data-question-id="${q2}"][data-direction="up"]`).click()
    await flush()
    expect(qa('[data-question-tree] > li').map((li) => li.getAttribute('data-question-id'))).toEqual([
      q2,
      S1_Q1,
      'b1000000-0000-4000-8000-000000000003',
    ])

    q('[data-action="create-section"]').click()
    expect(q('[data-section-create-dialog]')).not.toBeNull()
    cleanup()
    expect(q('[data-section-create-dialog]')).toBeNull()
    await expect(root.refetchContentSilent()).resolves.toBe(false)
  })

  it('keeps contestant mock reads in step: a screen-created question plays live', async () => {
    await mountContent()
    await flush()

    q('[data-action="create-question"]').click()
    const dialog = q('[data-question-create-dialog]')
    setInput(dialog.querySelector('[data-question-title]'), 'The Screen Riddle')
    setInput(dialog.querySelector('[data-question-prompt]'), 'Made from the editor screen.')
    setSelect(dialog.querySelector('[data-question-check-mode]'), 'admin')
    const active = dialog.querySelector('[data-question-active]')
    active.checked = true
    dialog.querySelector('[data-action="confirm-create-question"]').click()
    await flush()
    expect(q('[data-question-create-dialog]')).toBeNull()

    await mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
    const { mockGame } = await import('../lib/api/mock/index.js')
    const content = await mockGame.getSectionContent(S1)
    expect(content.questions.map((row) => row.title)).toContain('The Screen Riddle')
  })
})
