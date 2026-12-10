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
    listStoryPages: vi.fn(),
    createStoryPage: vi.fn(),
    updateStoryPage: vi.fn(),
    deleteStoryPage: vi.fn(),
    moveStoryPage: vi.fn(),
    listAcceptedAnswers: vi.fn(),
    addAcceptedAnswer: vi.fn(),
    deleteAcceptedAnswer: vi.fn(),
    listMedia: vi.fn(),
    createMedia: vi.fn(),
    updateMedia: vi.fn(),
    deleteMedia: vi.fn(),
    moveMedia: vi.fn(),
    uploadMedia: vi.fn(),
  },
}))

vi.mock('../lib/api/index.js', () => ({
  admin: apiMocks.admin,
  isMockMode: () => true,
}))

import { renderContent } from './content.js'

const { s1: S1, s2: S2, s3: S3 } = MOCK_SECTION_IDS
const S1_Q1 = 'b1000000-0000-4000-8000-000000000001'
const S2_HOP_1 = 'b2000000-0000-4000-8000-000000000001'
const S2_HOP_2 = 'b2000000-0000-4000-8000-000000000002'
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
  apiMocks.admin.listStoryPages.mockImplementation((id) => mockAdmin.listStoryPages(id))
  apiMocks.admin.createStoryPage.mockImplementation((input) => mockAdmin.createStoryPage(input))
  apiMocks.admin.updateStoryPage.mockImplementation((id, input) => mockAdmin.updateStoryPage(id, input))
  apiMocks.admin.deleteStoryPage.mockImplementation((id) => mockAdmin.deleteStoryPage(id))
  apiMocks.admin.moveStoryPage.mockImplementation((id, dir) => mockAdmin.moveStoryPage(id, dir))
  apiMocks.admin.listAcceptedAnswers.mockImplementation((id) => mockAdmin.listAcceptedAnswers(id))
  apiMocks.admin.addAcceptedAnswer.mockImplementation((id, answer) => mockAdmin.addAcceptedAnswer(id, answer))
  apiMocks.admin.deleteAcceptedAnswer.mockImplementation((id) => mockAdmin.deleteAcceptedAnswer(id))
  apiMocks.admin.listMedia.mockImplementation((filter) => mockAdmin.listMedia(filter))
  apiMocks.admin.createMedia.mockImplementation((input) => mockAdmin.createMedia(input))
  apiMocks.admin.updateMedia.mockImplementation((id, input) => mockAdmin.updateMedia(id, input))
  apiMocks.admin.deleteMedia.mockImplementation((id) => mockAdmin.deleteMedia(id))
  apiMocks.admin.moveMedia.mockImplementation((id, dir) => mockAdmin.moveMedia(id, dir))
  apiMocks.admin.uploadMedia.mockImplementation((input, options) => mockAdmin.uploadMedia(input, options))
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

describe('content editor screen: story, answers, media (T20)', () => {
  function openDetail(questionId, kind) {
    const button = q(
      `[data-action="open-detail"][data-question-id="${questionId}"][data-detail-kind="${kind}"]`,
    )
    expect(button, `detail button ${kind} for ${questionId}`).not.toBeNull()
    button.click()
  }

  function detailPanel(questionId) {
    return q(`[data-detail-panel][data-question-id="${questionId}"]`)
  }

  function submitForm(form) {
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
  }

  async function selectS2() {
    q(`[data-action="select-section"][data-section-id="${S2}"]`).click()
    await flush()
  }

  it('creates, edits, reorders and deletes story pages from the detail panel, live for contestants', async () => {
    await mountContent()
    await flush()
    await selectS2()

    openDetail(S2_HOP_2, 'story')
    await flush()
    const panel = detailPanel(S2_HOP_2)
    expect(panel).not.toBeNull()
    expect(panel.querySelector('[data-story-list]')?.textContent).toContain('Splitting the Light')
    expect(panel.querySelector('[data-story-list]')?.textContent).toContain('The Colors')
    expect(panel.querySelector('[data-detail-kind="story"]')?.textContent).toContain('2 pages')

    // Create.
    panel.querySelector('[data-action="create-story-page"]').click()
    const dialog = q('[data-story-page-create-dialog]')
    expect(dialog).not.toBeNull()
    setInput(dialog.querySelector('[data-story-title]'), 'The Screen Prism')
    setInput(dialog.querySelector('[data-story-body]'), 'A page made from the editor screen.')
    dialog.querySelector('[data-action="confirm-create-story-page"]').click()
    await flush()
    expect(q('[data-story-page-create-dialog]')).toBeNull()
    expect(detailPanel(S2_HOP_2).querySelector('[data-story-list]')?.textContent).toContain('The Screen Prism')
    expect((await mockAdmin.listStoryPages(S2_HOP_2)).map((row) => row.title)).toContain('The Screen Prism')
    expect(q('[data-content-status]')?.textContent).toContain('Story page created')

    // Same-session contestant payload.
    await mockAuth.login({ username: 'demo-andromeda', password: 'demo-password-1' })
    const { mockGame } = await import('../lib/api/mock/index.js')
    const content = await mockGame.getSectionContent(S2)
    expect(
      content.questions.find((row) => row.id === S2_HOP_2).story_pages.map((row) => row.title),
    ).toContain('The Screen Prism')
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })

    // Edit the first page.
    const firstRow = detailPanel(S2_HOP_2).querySelectorAll('[data-story-page-id]')[0]
    const firstId = firstRow.getAttribute('data-story-page-id')
    firstRow.querySelector('[data-action="edit-story-page"]').click()
    const editDialog = q('[data-story-page-edit-dialog]')
    expect(editDialog.querySelector('[data-story-title]').value).toBe('Splitting the Light')
    setInput(editDialog.querySelector('[data-story-title]'), 'Splitting the Light, Edited')
    editDialog.querySelector('[data-action="confirm-update-story-page"]').click()
    await flush()
    expect((await mockAdmin.listStoryPages(S2_HOP_2)).find((row) => row.id === firstId)?.title).toBe(
      'Splitting the Light, Edited',
    )

    // Reorder: move the first page down.
    detailPanel(S2_HOP_2)
      .querySelector(`[data-story-page-id="${firstId}"] [data-action="move-story-page"][data-direction="down"]`)
      .click()
    await flush()
    expect((await mockAdmin.listStoryPages(S2_HOP_2)).map((row) => row.title)).toEqual([
      'The Colors',
      'Splitting the Light, Edited',
      'The Screen Prism',
    ])

    // Delete: cancel keeps it, confirm removes it (dialog names the page).
    const createdRow = [...detailPanel(S2_HOP_2).querySelectorAll('[data-story-page-id]')]
      .find((row) => row.textContent.includes('The Screen Prism'))
    createdRow.querySelector('[data-action="delete-story-page"]').click()
    const confirmDialog = q('[data-story-page-delete-dialog]')
    expect(confirmDialog.textContent).toContain('The Screen Prism')
    expect(confirmDialog.textContent).toContain('cannot be undone')
    confirmDialog.querySelector('[data-action="cancel-content-action"]').click()
    await flush()
    expect((await mockAdmin.listStoryPages(S2_HOP_2)).some((row) => row.title === 'The Screen Prism')).toBe(true)

    detailPanel(S2_HOP_2)
      .querySelector(`[data-story-page-id="${createdRow.getAttribute('data-story-page-id')}"] [data-action="delete-story-page"]`)
      .click()
    q('[data-story-page-delete-dialog] [data-action="confirm-content-action"]').click()
    await flush()
    expect((await mockAdmin.listStoryPages(S2_HOP_2)).some((row) => row.title === 'The Screen Prism')).toBe(false)
    expect(getMockAdminActions()[0]).toMatchObject({
      action: 'delete_story_page',
      target_type: 'story_pages',
      details: { question_id: S2_HOP_2, title: 'The Screen Prism' },
    })
  })

  it('validates the story form inline (body required) without saving', async () => {
    await mountContent()
    await flush()
    await selectS2()
    openDetail(S2_HOP_1, 'story')
    await flush()

    detailPanel(S2_HOP_1).querySelector('[data-action="create-story-page"]').click()
    const dialog = q('[data-story-page-create-dialog]')
    setInput(dialog.querySelector('[data-story-title]'), 'Empty Page')
    dialog.querySelector('[data-action="confirm-create-story-page"]').click()
    await flush()
    expect(q('[data-story-page-create-dialog]')).not.toBeNull()
    expect(dialog.querySelector('[data-story-body]')?.closest('.hth-field')?.textContent).toContain(
      'Give the story page some text',
    )
    expect((await mockAdmin.listStoryPages(S2_HOP_1)).some((row) => row.title === 'Empty Page')).toBe(false)
  })

  it('shows the story empty state for a question with no pages', async () => {
    await mountContent()
    await flush()
    openDetail(S1_Q1, 'story')
    await flush()
    const empty = detailPanel(S1_Q1).querySelector('[data-detail-empty][data-kind="story"]')
    expect(empty?.textContent).toContain('No story pages yet')
  })

  it('adds/removes accepted-answer chips with the activation hint, and refuses the last answer on screen', async () => {
    await mountContent()
    await flush()
    await selectS2()

    const seededAlias = (await mockAdmin.listAcceptedAnswers(S2_HOP_1))[0]?.answer
    openDetail(S2_HOP_1, 'answers')
    await flush()
    let panel = detailPanel(S2_HOP_1)
    expect(panel.querySelector('[data-answers-list]')?.textContent).toContain(seededAlias)
    expect(panel.querySelector('[data-answers-hint]')?.textContent).toContain('add a replacement')

    // The only alias of an active auto question cannot be removed: the
    // confirm dialog stays open with the readable refusal.
    panel.querySelector('[data-action="delete-accepted-answer"]').click()
    const confirmDialog = q('[data-accepted-answer-delete-dialog]')
    expect(confirmDialog.textContent).toContain(seededAlias)
    confirmDialog.querySelector('[data-action="confirm-content-action"]').click()
    await flush()
    const stillOpen = q('[data-accepted-answer-delete-dialog]')
    expect(stillOpen).not.toBeNull()
    expect(stillOpen.querySelector('[data-content-action-error]')?.textContent).toContain(
      'replacement accepted answer',
    )
    expect((await mockAdmin.listAcceptedAnswers(S2_HOP_1)).length).toBe(1)
    stillOpen.querySelector('[data-action="cancel-content-action"]').click()
    await flush()

    // Add a chip; blank input is refused inline first.
    panel = detailPanel(S2_HOP_1)
    const form = panel.querySelector('[data-answer-add-form]')
    submitForm(form)
    await flush()
    expect(form.querySelector('[data-answer-alias-input]')?.closest('.hth-field')?.textContent).toContain(
      'Give the accepted answer text',
    )
    expect(form.querySelector('[data-answer-error]')?.hidden).toBe(true)

    setInput(form.querySelector('[data-answer-alias-input]'), 'screen alias')
    submitForm(form)
    await flush()
    panel = detailPanel(S2_HOP_1)
    expect(panel.querySelector('[data-answers-list]')?.textContent).toContain('screen alias')
    expect(panel.querySelector('[data-detail-kind="answers"]')?.textContent).toContain('2 accepted')
    expect((await mockAdmin.listAcceptedAnswers(S2_HOP_1)).map((row) => row.answer)).toContain('screen alias')
    expect(JSON.stringify(getMockAdminActions()).includes('screen alias')).toBe(false)

    // Now the seeded alias can be removed (confirm flow).
    const seededRow = [...panel.querySelectorAll('[data-answer-id]')]
      .find((row) => row.textContent.includes(seededAlias))
    seededRow.querySelector('[data-action="delete-accepted-answer"]').click()
    q('[data-accepted-answer-delete-dialog] [data-action="confirm-content-action"]').click()
    await flush()
    expect((await mockAdmin.listAcceptedAnswers(S2_HOP_1)).map((row) => row.answer)).toEqual(['screen alias'])
    expect(detailPanel(S2_HOP_1).querySelector('[data-answers-list]')?.textContent).not.toContain(seededAlias)
  })

  it('ties the activation hint to the accepted-answer count for a draft auto question', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    const draft = await mockAdmin.createQuestion({
      section_id: S1,
      title: 'Hint Riddle',
      prompt_md: 'Needs an answer before activation.',
      check_mode: 'auto',
      requires_answer: true,
    })
    await mountContent()
    await flush()

    openDetail(draft.id, 'answers')
    await flush()
    let panel = detailPanel(draft.id)
    expect(panel.querySelector('[data-detail-empty][data-kind="answers"]')?.textContent).toContain(
      'No accepted answers yet',
    )
    expect(panel.querySelector('[data-answers-hint]')?.textContent).toContain(
      'Auto-check needs at least one accepted answer',
    )

    const form = panel.querySelector('[data-answer-add-form]')
    setInput(form.querySelector('[data-answer-alias-input]'), 'hint alias')
    submitForm(form)
    await flush()
    panel = detailPanel(draft.id)
    expect(panel.querySelector('[data-answers-hint]')?.textContent).not.toContain(
      'Auto-check needs at least one accepted answer',
    )
    expect(panel.querySelector('[data-answers-hint]')?.textContent).toContain('Auto-checked')
    // The tree row meta now reports the flag (never the alias text; the
    // alias itself only renders inside the open admin answers panel).
    const card = q(`[data-question-id="${draft.id}"]`)
    expect(card?.querySelector('[data-question-meta]')?.textContent).toContain('Has accepted answers')
    expect(card?.querySelector('[data-question-meta]')?.textContent).not.toContain('hint alias')
  })

  it('requires alt text for media (URL path), previews rows, reorders, and confirms removal with alt shown', async () => {
    await mountContent()
    await flush()
    await selectS2()

    openDetail(S2_HOP_1, 'media')
    await flush()
    let panel = detailPanel(S2_HOP_1)
    expect(panel.querySelector('[data-detail-empty][data-kind="media"]')?.textContent).toContain('No media yet')

    const form = panel.querySelector('[data-media-add-form]')
    setInput(form.querySelector('[data-media-url]'), 'https://example.test/screen-chart.png')
    submitForm(form)
    await flush()
    expect(form.querySelector('[data-media-alt]')?.closest('.hth-field')?.textContent).toContain(
      'Alt text is required',
    )
    expect(await mockAdmin.listMedia({ questionId: S2_HOP_1 })).toEqual([])

    setInput(form.querySelector('[data-media-alt]'), 'A screen chart')
    submitForm(form)
    await flush()
    panel = detailPanel(S2_HOP_1)
    const firstRow = panel.querySelector('[data-media-list] [data-media-id]')
    expect(firstRow).not.toBeNull()
    const thumb = firstRow.querySelector('[data-media-thumb]')
    expect(thumb.getAttribute('src')).toBe('https://example.test/screen-chart.png')
    expect(thumb.getAttribute('alt')).toBe('A screen chart')
    expect(firstRow.querySelector('[data-media-alt-text]')?.textContent).toBe('A screen chart')

    // Second image, then reorder the first down.
    const form2 = detailPanel(S2_HOP_1).querySelector('[data-media-add-form]')
    setInput(form2.querySelector('[data-media-url]'), 'https://example.test/second.png')
    setInput(form2.querySelector('[data-media-alt]'), 'Second screen image')
    submitForm(form2)
    await flush()
    const firstId = detailPanel(S2_HOP_1).querySelector('[data-media-list] [data-media-id]').getAttribute('data-media-id')
    detailPanel(S2_HOP_1)
      .querySelector(`[data-media-id="${firstId}"] [data-action="move-media"][data-direction="down"]`)
      .click()
    await flush()
    expect((await mockAdmin.listMedia({ questionId: S2_HOP_1 })).map((row) => row.alt)).toEqual([
      'Second screen image',
      'A screen chart',
    ])

    // Same-session contestant payload carries url+alt in the new order.
    await mockAuth.login({ username: 'demo-andromeda', password: 'demo-password-1' })
    const { mockGame } = await import('../lib/api/mock/index.js')
    const content = await mockGame.getSectionContent(S2)
    expect(content.questions.find((row) => row.id === S2_HOP_1).media.map((row) => row.alt)).toEqual([
      'Second screen image',
      'A screen chart',
    ])
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })

    // Removal confirms with the alt text shown; cancel keeps the row.
    const row = [...detailPanel(S2_HOP_1).querySelectorAll('[data-media-id]')]
      .find((item) => item.textContent.includes('A screen chart'))
    row.querySelector('[data-action="delete-media"]').click()
    const confirmDialog = q('[data-media-delete-dialog]')
    expect(confirmDialog.textContent).toContain('Alt text')
    expect(confirmDialog.textContent).toContain('A screen chart')
    confirmDialog.querySelector('[data-action="cancel-content-action"]').click()
    await flush()
    expect((await mockAdmin.listMedia({ questionId: S2_HOP_1 })).length).toBe(2)

    detailPanel(S2_HOP_1)
      .querySelector(`[data-media-id="${row.getAttribute('data-media-id')}"] [data-action="delete-media"]`)
      .click()
    q('[data-media-delete-dialog] [data-action="confirm-content-action"]').click()
    await flush()
    expect((await mockAdmin.listMedia({ questionId: S2_HOP_1 })).map((row) => row.alt)).toEqual([
      'Second screen image',
    ])
    expect(getMockAdminActions()[0]).toMatchObject({ action: 'delete_media', target_type: 'media' })
  })

  it('uploads a file from the media form and shows the preview row', async () => {
    await mountContent()
    await flush()
    await selectS2()

    openDetail(S2_HOP_1, 'media')
    await flush()
    const form = detailPanel(S2_HOP_1).querySelector('[data-media-add-form]')
    const fileInput = form.querySelector('[data-media-file]')
    const file = new File(['fake-png-bytes'], 'screen-upload.png', { type: 'image/png' })
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true })
    setInput(form.querySelector('[data-media-alt]'), 'An uploaded screen chart')
    submitForm(form)
    await flush()

    const rows = await mockAdmin.listMedia({ questionId: S2_HOP_1 })
    expect(rows).toHaveLength(1)
    expect(rows[0].alt).toBe('An uploaded screen chart')
    expect(rows[0].url).toMatch(/^data:image\/png;base64,/)
    expect(rows[0].path).toMatch(new RegExp(`^questions/${S2_HOP_1}/[0-9a-f-]{36}\\.png$`))
    const row = detailPanel(S2_HOP_1).querySelector('[data-media-list] [data-media-id]')
    expect(row.querySelector('[data-media-thumb]')?.getAttribute('src')).toMatch(/^data:image\/png;base64,/)
    expect(row.querySelector('[data-media-alt-text]')?.textContent).toBe('An uploaded screen chart')
  })

  it('preserves the selected image file and alt text across window focus and silent refetches', async () => {
    const { root } = await mountContent()
    await flush()
    await selectS2()

    openDetail(S2_HOP_1, 'media')
    await flush()
    const form = detailPanel(S2_HOP_1).querySelector('[data-media-add-form]')
    const fileInput = form.querySelector('[data-media-file]')

    // Simulate opening the native OS file picker and returning focus to the
    // browser window just before the file input fires `change`.
    fileInput.click()
    window.dispatchEvent(new window.Event('focus'))
    await expect(root.refetchContentSilent()).resolves.toBe(false)
    expect(detailPanel(S2_HOP_1).querySelector('[data-media-add-form]')).toBe(form)

    const file = new File(['fake-png-bytes'], 'focus-safe.png', { type: 'image/png' })
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true })
    fileInput.dispatchEvent(new window.Event('change', { bubbles: true }))
    setInput(form.querySelector('[data-media-alt]'), 'Focus-safe chart')

    // Even after the file picker closes, dirty form state blocks background refetches.
    await expect(root.refetchContentSilent()).resolves.toBe(false)
    expect(detailPanel(S2_HOP_1).querySelector('[data-media-file]').files?.[0]).toBe(file)
    expect(detailPanel(S2_HOP_1).querySelector('[data-media-alt]').value).toBe('Focus-safe chart')

    submitForm(form)
    await flush()
    const rows = await mockAdmin.listMedia({ questionId: S2_HOP_1 })
    expect(rows).toHaveLength(1)
    expect(rows[0].alt).toBe('Focus-safe chart')
  })

  it('marks the file field invalid and re-enables the form when upload fails on file', async () => {
    await mountContent()
    await flush()
    await selectS2()

    openDetail(S2_HOP_1, 'media')
    await flush()
    const form = detailPanel(S2_HOP_1).querySelector('[data-media-add-form]')
    const fileInput = form.querySelector('[data-media-file]')
    const file = new File(['fake-png-bytes'], 'broken.png', { type: 'image/png' })
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true })
    fileInput.dispatchEvent(new window.Event('change', { bubbles: true }))
    setInput(form.querySelector('[data-media-alt]'), 'Broken upload')

    const uploadError = new Error('Could not upload this image. Check the file and try again.')
    uploadError.field = 'file'
    apiMocks.admin.uploadMedia.mockRejectedValueOnce(uploadError)

    submitForm(form)
    await flush()

    expect(fileInput.getAttribute('aria-invalid')).toBe('true')
    expect(fileInput.disabled).toBe(false)
    expect(form.querySelector('[data-action="add-media"]').textContent).toBe('Add media')
    expect(form.querySelector('[data-media-error]')?.textContent).toContain('Could not upload this image')
  })

  it('edits story-page media from the story row (story/ owner)', async () => {
    await mountContent()
    await flush()
    await selectS2()

    openDetail(S2_HOP_2, 'story')
    await flush()
    const firstPage = detailPanel(S2_HOP_2).querySelector('[data-story-page-id]')
    const pageId = firstPage.getAttribute('data-story-page-id')
    firstPage.querySelector('[data-action="toggle-story-media"]').click()
    await flush()

    const panel = detailPanel(S2_HOP_2)
    const form = panel.querySelector(`[data-story-page-id="${pageId}"] [data-media-add-form]`)
    expect(form).not.toBeNull()
    expect(form.getAttribute('data-owner-kind')).toBe('story_page')
    setInput(form.querySelector('[data-media-url]'), 'https://example.test/story-screen.png')
    setInput(form.querySelector('[data-media-alt]'), 'Story screen image')
    submitForm(form)
    await flush()

    expect(await mockAdmin.listMedia({ storyPageId: pageId })).toHaveLength(1)
    await mockAuth.login({ username: 'demo-andromeda', password: 'demo-password-1' })
    const { mockGame } = await import('../lib/api/mock/index.js')
    const content = await mockGame.getSectionContent(S2)
    const hop2 = content.questions.find((row) => row.id === S2_HOP_2)
    expect(hop2.story_pages[0].media).toEqual([
      expect.objectContaining({ url: 'https://example.test/story-screen.png', alt: 'Story screen image' }),
    ])
  })

  it('shows detail loading skeleton, then an error state with retry', async () => {
    await mountContent()
    await flush()
    await selectS2()

    let resolveList
    apiMocks.admin.listAcceptedAnswers.mockImplementationOnce(
      () => new Promise((resolve) => { resolveList = resolve }),
    )
    openDetail(S2_HOP_1, 'answers')
    await flush()
    expect(detailPanel(S2_HOP_1).querySelector('[data-detail-loading]')).not.toBeNull()

    resolveList(await mockAdmin.listAcceptedAnswers(S2_HOP_1))
    await flush()
    expect(detailPanel(S2_HOP_1).querySelector('[data-answers-list]')).not.toBeNull()

    // Fresh question + failing list: error state, retry recovers.
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    const draft = await mockAdmin.createQuestion({
      section_id: S2,
      title: 'Retry Hop',
      prompt_md: 'Retry me.',
      check_mode: 'admin',
    })
    q('[data-action="refresh-content"]').click()
    await flush()
    apiMocks.admin.listStoryPages.mockRejectedValueOnce(new Error('boom'))
    openDetail(draft.id, 'story')
    await flush()
    const panel = detailPanel(draft.id)
    expect(panel.querySelector('[data-detail-error][data-kind="story"]')).not.toBeNull()
    panel.querySelector('[data-action="retry-detail"]').click()
    await flush()
    expect(detailPanel(draft.id).querySelector('[data-detail-error]')).toBeNull()
    expect(detailPanel(draft.id).querySelector('[data-detail-kind="story"]')?.textContent).toContain(
      'No story pages yet',
    )
  })
})
