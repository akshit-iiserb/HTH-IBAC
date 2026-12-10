// @vitest-environment happy-dom
// Adversarial (verify/v3): mock content-editor invariants vs ACCEPTANCE 4 and
// the T18 SQL triggers they mirror (last-answer guard, S3 5-7 children,
// media one-owner + alt-required). Bypass attempts, not happy paths.
import { beforeEach, describe, expect, it } from 'vitest'
import { MOCK_ADMIN_KEY, getMockAdminActions, mockAdmin, resetMockAdmin, resetMockAuth, resetMockGame } from './index.js'
import { MOCK_SECTION_IDS } from './game-fixtures.js'

const { s1: S1, s2: S2, s3: S3 } = MOCK_SECTION_IDS
const S2_HOP_1 = 'b2000000-0000-4000-8000-000000000001'
const S2_HOP_2 = 'b2000000-0000-4000-8000-000000000002'
const S3_MAIN_1 = 'b3000000-0000-4000-8000-000000000001'
const S3_MAIN_2 = 'b3000000-0000-4000-8000-000000000002'
const S3_CHILD_1 = 'b3010000-0000-4000-8000-000000000001'

beforeEach(() => {
  localStorage.clear()
  resetMockAuth()
  resetMockGame()
  resetMockAdmin()
})

async function admin() {
  await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
}

describe('v3 hostile last-answer guard (ACCEPTANCE 4: activation rules; T18 add-first/delete-last)', () => {
  it('activate an auto question with an answer, then deleting its last answer is refused', async () => {
    await admin()
    const draft = await mockAdmin.createQuestion({
      section_id: S2, title: 'Guarded Hop', prompt_md: 'Answer me.',
      check_mode: 'auto', requires_answer: true,
    })
    const answer = await mockAdmin.addAcceptedAnswer(draft.id, 'guarded-alias')
    await mockAdmin.setQuestionActive(draft.id, true)
    expect((await mockAdmin.getQuestion(draft.id)).is_active).toBe(true)

    await expect(mockAdmin.deleteAcceptedAnswer(answer.id)).rejects.toThrow(/replacement accepted answer first/i)
    expect(await mockAdmin.listAcceptedAnswers(draft.id)).toHaveLength(1)
    expect((await mockAdmin.getQuestion(draft.id)).is_active).toBe(true)

    // Deactivate first -> deletion allowed -> reactivation refused again.
    await mockAdmin.setQuestionActive(draft.id, false)
    await expect(mockAdmin.deleteAcceptedAnswer(answer.id)).resolves.toBeTruthy()
    await expect(mockAdmin.setQuestionActive(draft.id, true)).rejects.toThrow(/at least one accepted answer/i)
  })

  it('bypass attempt: delete the only answer while admin-checked, then flip to auto while active', async () => {
    await admin()
    const q = await mockAdmin.createQuestion({
      section_id: S2, title: 'Flip Hop', prompt_md: 'Checked by hand.',
      check_mode: 'admin', requires_answer: true, is_active: true,
    })
    const answer = await mockAdmin.addAcceptedAnswer(q.id, 'manual-alias')
    // Allowed while admin-checked (guard only applies to active auto questions):
    await expect(mockAdmin.deleteAcceptedAnswer(answer.id)).resolves.toBeTruthy()
    // ...but flipping the still-active question to auto must be refused:
    await expect(mockAdmin.updateQuestion(q.id, { check_mode: 'auto' })).rejects.toThrow(
      /at least one accepted answer/i,
    )
    expect(await mockAdmin.getQuestion(q.id)).toMatchObject({ check_mode: 'admin', is_active: true })
  })

  it('bypass attempt: deactivate the section instead — answers of its questions are still guarded', async () => {
    await admin()
    // S2 hop 1 is active+auto with exactly one alias ('parallax').
    const [only] = await mockAdmin.listAcceptedAnswers(S2_HOP_1)
    await mockAdmin.deleteSection(S2)
    // Section deactivation does not deactivate the question row; the guard
    // keys off the question, so the last answer still cannot be deleted.
    await expect(mockAdmin.deleteAcceptedAnswer(only.id)).rejects.toThrow(/replacement accepted answer first/i)
    expect(await mockAdmin.listAcceptedAnswers(S2_HOP_1)).toHaveLength(1)
  })

  it('adding a replacement first, then deleting the old alias, is allowed', async () => {
    await admin()
    const [seed] = await mockAdmin.listAcceptedAnswers(S2_HOP_1)
    await mockAdmin.addAcceptedAnswer(S2_HOP_1, 'parallax-shift')
    await expect(mockAdmin.deleteAcceptedAnswer(seed.id)).resolves.toBeTruthy()
    expect((await mockAdmin.listAcceptedAnswers(S2_HOP_1)).map((r) => r.answer)).toEqual(['parallax-shift'])
  })

  it('whitespace-only accepted answers are refused; punctuation-only (normalizes empty) must be refused too', async () => {
    await admin()
    await expect(mockAdmin.addAcceptedAnswer(S2_HOP_1, '  \t\n ')).rejects.toThrow()
    // EXPECTED: an alias that normalizes to '' can never be a real answer
    // (it makes punctuation-only submissions "correct"). Fails today.
    await expect(mockAdmin.addAcceptedAnswer(S2_HOP_1, '!!!')).rejects.toThrow()
    await expect(mockAdmin.addAcceptedAnswer(S2_HOP_1, '☀')).rejects.toThrow()
  })
})

describe('v3 hostile S3 child-count guard (5-7 active children)', () => {
  it('deactivating a child below 5 under an ACTIVE main is refused and leaves state unchanged', async () => {
    await admin()
    await expect(mockAdmin.setQuestionActive(S3_CHILD_1, false)).rejects.toThrow(/5-7 active sub-questions/)
    expect((await mockAdmin.getQuestion(S3_CHILD_1)).is_active).toBe(true)
    expect((await mockAdmin.getQuestion(S3_MAIN_1)).active_child_count).toBe(5)
  })

  it('moving a child away from an active main (dropping it to 4) is refused', async () => {
    await admin()
    await expect(
      mockAdmin.updateQuestion(S3_CHILD_1, { parent_id: S3_MAIN_2 }),
    ).rejects.toThrow(/5-7 active sub-questions/)
    expect(await mockAdmin.getQuestion(S3_CHILD_1)).toMatchObject({ parent_id: S3_MAIN_1, is_active: true })
  })

  it('deactivating the main first, then the child, then reactivating the main at 4 is refused', async () => {
    await admin()
    await mockAdmin.setQuestionActive(S3_MAIN_1, false)
    await mockAdmin.setQuestionActive(S3_CHILD_1, false)
    await expect(mockAdmin.setQuestionActive(S3_MAIN_1, true)).rejects.toThrow(/has 4/)
    expect((await mockAdmin.getQuestion(S3_MAIN_1)).is_active).toBe(false)
  })
})

describe('v3 hostile media rules (exactly one owner; alt required — ACCEPTANCE 4)', () => {
  it('updateMedia cannot add a second owner, clear the only owner, or blank the alt', async () => {
    await admin()
    const media = await mockAdmin.createMedia({
      question_id: S2_HOP_1, url: 'https://example.test/a.png', alt: 'Chart',
    })
    const [page] = await mockAdmin.listStoryPages(S2_HOP_1)

    await expect(mockAdmin.updateMedia(media.id, { story_page_id: page.id })).rejects.toThrow(/exactly one owner/i)
    await expect(mockAdmin.updateMedia(media.id, { question_id: '' })).rejects.toThrow(/exactly one owner/i)
    await expect(mockAdmin.updateMedia(media.id, { alt: '   ' })).rejects.toThrow(/alt text is required/i)
    await expect(mockAdmin.updateMedia(media.id, { alt: '\t\n' })).rejects.toThrow(/alt text is required/i)
    await expect(mockAdmin.updateMedia(media.id, { url: ' ' })).rejects.toThrow()

    const [stored] = await mockAdmin.listMedia({ questionId: S2_HOP_1 })
    expect(stored).toMatchObject({ question_id: S2_HOP_1, story_page_id: null, alt: 'Chart' })
  })

  it('createMedia with both owners, no owner, or whitespace alt creates nothing and audits nothing', async () => {
    await admin()
    const [page] = await mockAdmin.listStoryPages(S2_HOP_1)
    await expect(mockAdmin.createMedia({
      question_id: S2_HOP_1, story_page_id: page.id, url: 'https://x.test/a.png', alt: 'A',
    })).rejects.toThrow(/exactly one owner/i)
    await expect(mockAdmin.createMedia({
      url: 'https://x.test/a.png', alt: 'A',
    })).rejects.toThrow(/exactly one owner/i)
    await expect(mockAdmin.createMedia({
      question_id: S2_HOP_1, url: 'https://x.test/a.png', alt: '  ',
    })).rejects.toThrow(/alt text is required/i)
    expect(await mockAdmin.listMedia({ questionId: S2_HOP_1 })).toEqual([])
    expect(getMockAdminActions()).toEqual([])
  })
})

describe('v3 hostile ordering at boundaries (story pages and media)', () => {
  it('moving the first story page up / last down is a no-op with no audit rows', async () => {
    await admin()
    const pages = await mockAdmin.listStoryPages(S2_HOP_2)
    expect(pages).toHaveLength(2)
    const [first, last] = pages

    await mockAdmin.moveStoryPage(first.id, 'up')
    await mockAdmin.moveStoryPage(last.id, 'down')
    expect((await mockAdmin.listStoryPages(S2_HOP_2)).map((p) => p.id)).toEqual([first.id, last.id])
    expect(getMockAdminActions()).toEqual([])

    await mockAdmin.moveStoryPage(first.id, 'down')
    expect((await mockAdmin.listStoryPages(S2_HOP_2)).map((p) => p.id)).toEqual([last.id, first.id])
    await mockAdmin.moveStoryPage(first.id, 'up')
    expect((await mockAdmin.listStoryPages(S2_HOP_2)).map((p) => p.id)).toEqual([first.id, last.id])
  })

  it('moving media at the edges is a no-op; interior moves swap', async () => {
    await admin()
    const a = await mockAdmin.createMedia({ question_id: S2_HOP_1, url: 'https://x.test/1.png', alt: 'One' })
    const b = await mockAdmin.createMedia({ question_id: S2_HOP_1, url: 'https://x.test/2.png', alt: 'Two' })
    const auditsAfterCreate = getMockAdminActions().length

    await mockAdmin.moveMedia(a.id, 'up')
    await mockAdmin.moveMedia(b.id, 'down')
    expect(getMockAdminActions()).toHaveLength(auditsAfterCreate)
    expect((await mockAdmin.listMedia({ questionId: S2_HOP_1 })).map((m) => m.id)).toEqual([a.id, b.id])

    await mockAdmin.moveMedia(b.id, 'up')
    expect((await mockAdmin.listMedia({ questionId: S2_HOP_1 })).map((m) => m.id)).toEqual([b.id, a.id])
  })

  it('bogus move directions are refused', async () => {
    await admin()
    const [page] = await mockAdmin.listStoryPages(S2_HOP_2)
    await expect(mockAdmin.moveStoryPage(page.id, 'left')).rejects.toThrow(/up or down/i)
    await expect(mockAdmin.moveStoryPage(page.id, '')).rejects.toThrow(/up or down/i)
    await expect(mockAdmin.moveStoryPage(page.id, null)).rejects.toThrow(/up or down/i)
  })
})

describe('v3 hostile slugs (case-insensitive uniqueness)', () => {
  it('duplicate slugs are refused on create and update, in any case or padding', async () => {
    await admin()
    const created = await mockAdmin.createSection({ title: 'Bonus', slug: 'bonus-orbit' })
    await expect(mockAdmin.createSection({ title: 'Copy', slug: 'bonus-orbit' })).rejects.toThrow()
    await expect(mockAdmin.createSection({ title: 'Copy', slug: 'BONUS-ORBIT' })).rejects.toThrow()
    await expect(mockAdmin.createSection({ title: 'Copy', slug: 'Bonus-Orbit' })).rejects.toThrow()
    await expect(mockAdmin.createSection({ title: 'Copy', slug: '  bonus-orbit  ' })).rejects.toThrow()
    await expect(mockAdmin.updateSection(created.id, { slug: 'TIME-PLACE-OBJECT' })).rejects.toThrow()
    await expect(mockAdmin.updateSection(created.id, { slug: 'the-wiki-hop' })).rejects.toThrow(/already in use/i)
    // Keeping its own slug is fine:
    await expect(mockAdmin.updateSection(created.id, { slug: 'bonus-orbit', title: 'Bonus II' })).resolves.toMatchObject({
      slug: 'bonus-orbit', title: 'Bonus II',
    })
  })
})

describe('v3 hostile numeric editor fields must not silently truncate', () => {
  it('fractional points are refused, not truncated to an integer', async () => {
    await admin()
    // EXPECTED: validation error. Fails today: the builder truncates 1.5 -> 1
    // before the whole-number check ever sees it.
    await expect(mockAdmin.createQuestion({
      section_id: S1, title: 'Fractional', prompt_md: 'x', points: 1.5, check_mode: 'admin',
    })).rejects.toThrow()
  })

  it('fractional max_attempts are refused, not truncated', async () => {
    await admin()
    await expect(mockAdmin.createQuestion({
      section_id: S1, title: 'Fractional Attempts', prompt_md: 'x', max_attempts: 2.5, check_mode: 'admin',
    })).rejects.toThrow()
  })

  it('control: fractional story sort_order IS refused (builder does not truncate there)', async () => {
    await admin()
    await expect(mockAdmin.createStoryPage({
      question_id: S2_HOP_1, title: 'Frac', body_md: 'Body.', sort_order: 1.5,
    })).rejects.toThrow(/whole number/i)
  })

  it('NaN / non-numeric map coordinates are refused', async () => {
    await admin()
    await expect(mockAdmin.createQuestion({
      section_id: S1, title: 'Bad Map', prompt_md: 'x', map_x: NaN, check_mode: 'admin',
    })).rejects.toThrow(/between 0 and 100/i)
    await expect(mockAdmin.createQuestion({
      section_id: S1, title: 'Bad Map 2', prompt_md: 'x', map_y: 'north', check_mode: 'admin',
    })).rejects.toThrow(/between 0 and 100/i)
  })
})
