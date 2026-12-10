// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  MOCK_ADMIN_KEY,
  getMockAdminActions,
  mockAdmin,
  mockAuth,
  mockGame,
  resetMockAdmin,
  resetMockAuth,
  resetMockGame,
} from './index.js'
import { MOCK_SECTION_IDS } from './game-fixtures.js'

const { s1: S1, s2: S2, s3: S3 } = MOCK_SECTION_IDS
const S1_Q1 = 'b1000000-0000-4000-8000-000000000001'
const S1_Q2 = 'b1000000-0000-4000-8000-000000000002'
const S1_Q3 = 'b1000000-0000-4000-8000-000000000003'
const S3_MAIN_1 = 'b3000000-0000-4000-8000-000000000001'
const S3_CHILD_1 = 'b3010000-0000-4000-8000-000000000001'
const S3_CHILD_2 = 'b3010000-0000-4000-8000-000000000002'

async function signInAdmin() {
  return mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
}

async function signInTeam() {
  return mockAuth.login({ username: 'demo-cassiopeia', password: 'demo-password-2' })
}

beforeEach(() => {
  localStorage.clear()
  resetMockAuth()
  resetMockGame()
  resetMockAdmin()
})

describe('mock content editor: session and sections (T19)', () => {
  it('refuses every content method without an admin session', async () => {
    await expect(mockAdmin.listSections()).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.getSection(S1)).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.createSection({ title: 'X', slug: 'x' })).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.updateSection(S1, { title: 'X' })).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.deleteSection(S1)).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.moveSection(S1, 'up')).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.listQuestions()).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.getQuestion(S1_Q1)).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.createQuestion({ section_id: S1, title: 'X' })).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.updateQuestion(S1_Q1, { title: 'X' })).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.setQuestionActive(S1_Q1, false)).rejects.toThrow(/sign in/i)
    await expect(mockAdmin.moveQuestion(S1_Q1, 'up')).rejects.toThrow(/sign in/i)
  })

  it('lists seeded sections in order with question counts', async () => {
    await signInAdmin()
    const sections = await mockAdmin.listSections()
    expect(sections.map((row) => row.slug)).toEqual([
      'time-place-object',
      'the-wiki-hop',
      'the-constellation-chase',
    ])
    expect(sections[0]).toMatchObject({
      title: 'Time, Place, Object',
      progression: 'open',
      is_active: true,
      question_count: 3,
      active_question_count: 3,
      main_question_count: 3,
    })
    expect(sections[2].question_count).toBe(18)
    expect(sections[2].main_question_count).toBe(3)

    await expect(mockAdmin.getSection(S2)).resolves.toMatchObject({ slug: 'the-wiki-hop' })
    await expect(mockAdmin.getSection('no-such-section')).rejects.toThrow(/section not found/i)
  })

  it('creates a section inactive by default at the end, with a create_section audit row', async () => {
    await signInAdmin()
    const created = await mockAdmin.createSection({
      title: 'Bonus Orbit',
      slug: 'bonus-orbit',
      progression: 'open',
      intro_md: 'A bonus round.',
    })
    expect(created).toMatchObject({
      title: 'Bonus Orbit',
      slug: 'bonus-orbit',
      progression: 'open',
      intro_md: 'A bonus round.',
      is_active: false,
      question_count: 0,
    })
    expect(created.id).toBeTruthy()
    const sections = await mockAdmin.listSections()
    expect(sections.map((row) => row.slug).at(-1)).toBe('bonus-orbit')
    expect(created.sort_order).toBe(sections.at(-2).sort_order + 1)

    const actions = getMockAdminActions()
    expect(actions).toHaveLength(1)
    expect(actions[0]).toMatchObject({
      action: 'create_section',
      target_type: 'sections',
      target_id: created.id,
      details: {
        slug: 'bonus-orbit',
        title: 'Bonus Orbit',
        progression: 'open',
        is_active: false,
        previous_is_active: null,
      },
    })
  })

  it('rejects duplicate slugs and malformed section fields without creating rows', async () => {
    await signInAdmin()
    await expect(
      mockAdmin.createSection({ title: 'Copy', slug: 'the-wiki-hop' }),
    ).rejects.toThrow(/slug is already in use/i)
    await expect(
      mockAdmin.createSection({ title: 'Bad Slug', slug: 'Not A Slug!' }),
    ).rejects.toThrow(/lowercase letters, numbers and hyphens/i)
    await expect(
      mockAdmin.createSection({ title: '', slug: 'fine-slug' }),
    ).rejects.toThrow(/title/i)
    await expect(
      mockAdmin.createSection({ title: 'Fine', slug: 'fine-slug', progression: 'random' }),
    ).rejects.toThrow(/progression/i)
    expect(await mockAdmin.listSections()).toHaveLength(3)
    expect(getMockAdminActions()).toEqual([])
  })

  it('updates a section and logs the activation transition', async () => {
    await signInAdmin()
    const updated = await mockAdmin.updateSection(S2, {
      title: 'The Wiki Hop II',
      intro_md: 'New intro.',
      is_active: false,
    })
    expect(updated).toMatchObject({
      title: 'The Wiki Hop II',
      intro_md: 'New intro.',
      is_active: false,
      slug: 'the-wiki-hop',
    })
    const [action] = getMockAdminActions()
    expect(action).toMatchObject({
      action: 'update_section',
      target_type: 'sections',
      target_id: S2,
      details: { title: 'The Wiki Hop II', is_active: false, previous_is_active: true },
    })
    await expect(mockAdmin.updateSection('nope', { title: 'X' })).rejects.toThrow(/section not found/i)
    await expect(mockAdmin.updateSection(S2, { slug: 'time-place-object' })).rejects.toThrow(/already in use/i)
  })

  it('deleteSection only deactivates: contestant loses the section, progress and points survive', async () => {
    await signInAdmin()
    await signInTeam()
    const before = await mockGame.getTeamState()
    expect(before.totals).toEqual({ solved_count: 1, points: 100 })
    const detailBefore = await mockAdmin.getTeam('demo-team-cassiopeia')

    await signInAdmin()
    const deactivated = await mockAdmin.deleteSection(S1)
    expect(deactivated.is_active).toBe(false)

    // Soft-delete audit shape: an update_section with the transition.
    const actions = getMockAdminActions().filter((row) => row.action === 'update_section')
    expect(actions).toHaveLength(1)
    expect(actions[0].details).toMatchObject({ is_active: false, previous_is_active: true })
    expect(getMockAdminActions().some((row) => row.action === 'delete_section')).toBe(false)

    // The team menu no longer offers S1 and its content is not_found...
    await signInTeam()
    const after = await mockGame.getTeamState()
    expect(after.sections.map((row) => row.id)).not.toContain(S1)
    await expect(mockGame.getSectionContent(S1)).resolves.toMatchObject({ error: 'not_found' })
    // ...but earned progress is preserved verbatim.
    expect(after.totals).toEqual(before.totals)

    await signInAdmin()
    const detailAfter = await mockAdmin.getTeam('demo-team-cassiopeia')
    expect(
      detailAfter.questions.find((row) => row.question_id === S1_Q1),
    ).toMatchObject(detailBefore.questions.find((row) => row.question_id === S1_Q1))

    // Reactivating restores visibility with the same progress.
    await mockAdmin.updateSection(S1, { is_active: true })
    await signInTeam()
    await expect(mockGame.getSectionContent(S1)).resolves.toMatchObject({
      section: { slug: 'time-place-object' },
    })
  })

  it('moves a section with its neighbours and refuses at the edge as a no-op', async () => {
    await signInAdmin()
    const moved = await mockAdmin.moveSection(S2, 'up')
    expect(moved.slug).toBe('the-wiki-hop')
    expect((await mockAdmin.listSections()).map((row) => row.slug)).toEqual([
      'the-wiki-hop',
      'time-place-object',
      'the-constellation-chase',
    ])
    // Both swapped rows are audited as updates (two UPDATEs in SQL too).
    expect(getMockAdminActions().map((row) => row.action)).toEqual([
      'update_section',
      'update_section',
    ])

    const top = await mockAdmin.moveSection(S2, 'up')
    expect(top.slug).toBe('the-wiki-hop')
    expect((await mockAdmin.listSections()).map((row) => row.slug)[0]).toBe('the-wiki-hop')
    expect(getMockAdminActions()).toHaveLength(2)

    await expect(mockAdmin.moveSection(S1, 'sideways')).rejects.toThrow(/up or down/i)
    await expect(mockAdmin.moveSection('nope', 'up')).rejects.toThrow(/section not found/i)
  })

  it('returns copies: mutating a returned section does not rewrite the store', async () => {
    await signInAdmin()
    const [row] = await mockAdmin.listSections()
    row.title = 'Tampered'
    expect((await mockAdmin.getSection(S1)).title).toBe('Time, Place, Object')
  })
})

describe('mock content editor: questions (T19)', () => {
  it('lists questions with accepted-answer flags and child counts, never answer text', async () => {
    await signInAdmin()
    const s1 = await mockAdmin.listQuestions(S1)
    expect(s1.map((row) => row.id)).toEqual([S1_Q1, S1_Q2, S1_Q3])
    for (const row of s1) {
      expect(row.has_accepted_answers).toBe(true)
      expect(row.accepted_answer_count).toBeGreaterThan(0)
    }
    expect(JSON.stringify(s1)).not.toContain('the observatory')
    expect(JSON.stringify(s1)).not.toContain('eight minutes')

    const main = await mockAdmin.getQuestion(S3_MAIN_1)
    expect(main).toMatchObject({
      child_count: 5,
      active_child_count: 5,
      has_accepted_answers: true,
    })
    await expect(mockAdmin.getQuestion('nope')).rejects.toThrow(/question not found/i)
    await expect(mockAdmin.listQuestions('no-such-section')).resolves.toEqual([])
  })

  it('creates questions inactive by default, audits create_question, and stores solution_meta', async () => {
    await signInAdmin()
    const created = await mockAdmin.createQuestion({
      section_id: S1,
      title: 'The Comet',
      prompt_md: 'I return on a timer. What am I?',
      points: 75,
      max_attempts: 3,
      check_mode: 'admin',
      solution_meta: { time: 'Every orbit', place: 'The Quad', object: 'Comet' },
    })
    expect(created).toMatchObject({
      title: 'The Comet',
      is_active: false,
      points: 75,
      max_attempts: 3,
      check_mode: 'admin',
      has_accepted_answers: false,
      solution_meta: { time: 'Every orbit', place: 'The Quad', object: 'Comet' },
    })
    // Sibling end: after the three seeded mains.
    expect(created.sort_order).toBe(4)

    const [action] = getMockAdminActions()
    expect(action).toMatchObject({
      action: 'create_question',
      target_type: 'questions',
      target_id: created.id,
      details: {
        title: 'The Comet',
        section_id: S1,
        parent_id: null,
        check_mode: 'admin',
        is_active: false,
        previous_is_active: null,
      },
    })

    // camelCase inputs are accepted too, and blank max_attempts is unlimited.
    const camel = await mockAdmin.createQuestion({
      sectionId: S1,
      title: 'The Nova',
      promptMd: 'Sudden star.',
      maxAttempts: '',
      checkMode: 'admin',
    })
    expect(camel.max_attempts).toBeNull()
  })

  it('validates field rules on create/update and leaves rows unchanged on failure', async () => {
    await signInAdmin()
    await expect(
      mockAdmin.createQuestion({ section_id: S1, title: '', prompt_md: 'x' }),
    ).rejects.toThrow(/title/i)
    await expect(
      mockAdmin.createQuestion({ section_id: 'nope', title: 'X', prompt_md: 'x' }),
    ).rejects.toThrow(/section/i)
    await expect(
      mockAdmin.createQuestion({ section_id: S1, title: 'X', prompt_md: 'x', points: -1 }),
    ).rejects.toThrow(/points/i)
    await expect(
      mockAdmin.createQuestion({ section_id: S1, title: 'X', prompt_md: 'x', max_attempts: 0 }),
    ).rejects.toThrow(/max attempts/i)
    await expect(
      mockAdmin.createQuestion({ section_id: S1, title: 'X', prompt_md: 'x', map_x: 101 }),
    ).rejects.toThrow(/map x must be between 0 and 100/i)
    await expect(
      mockAdmin.createQuestion({ section_id: S1, title: 'X', prompt_md: 'x', map_y: -0.5 }),
    ).rejects.toThrow(/map y must be between 0 and 100/i)
    expect(await mockAdmin.listQuestions(S1)).toHaveLength(3)

    await expect(mockAdmin.updateQuestion(S1_Q1, { map_x: 200 })).rejects.toThrow(/between 0 and 100/i)
    expect((await mockAdmin.getQuestion(S1_Q1)).map_x).toBeNull()

    const updated = await mockAdmin.updateQuestion(S1_Q1, {
      title: 'The Long Exposure II',
      map_x: 12.5,
      map_label: 'Quad',
    })
    expect(updated).toMatchObject({ title: 'The Long Exposure II', map_x: 12.5, map_label: 'Quad' })
    await expect(mockAdmin.updateQuestion('nope', { title: 'X' })).rejects.toThrow(/question not found/i)
  })

  it('enforces parent rules: main-only parents, same section, no grandchildren', async () => {
    await signInAdmin()
    // Parent is itself a sub-question.
    await expect(
      mockAdmin.createQuestion({
        section_id: S3,
        parent_id: S3_CHILD_1,
        title: 'Grandchild',
        prompt_md: 'Nope.',
        check_mode: 'admin',
      }),
    ).rejects.toThrow(/parent must be a main question/i)
    // Parent lives in another section.
    await expect(
      mockAdmin.createQuestion({
        section_id: S2,
        parent_id: S1_Q1,
        title: 'Wrong section sub',
        prompt_md: 'Nope.',
        check_mode: 'admin',
      }),
    ).rejects.toThrow(/parent must be a main question/i)
    // Unknown parent.
    await expect(
      mockAdmin.createQuestion({
        section_id: S3,
        parent_id: 'no-such-question',
        title: 'Orphan',
        prompt_md: 'Nope.',
        check_mode: 'admin',
      }),
    ).rejects.toThrow(/parent question was not found/i)
    // A main with children cannot become a sub-question.
    await expect(
      mockAdmin.updateQuestion(S3_MAIN_1, { parent_id: 'b3000000-0000-4000-8000-000000000002' }),
    ).rejects.toThrow(/cannot become a sub-question/i)
    // A question cannot be its own parent.
    await expect(
      mockAdmin.updateQuestion(S1_Q1, { parent_id: S1_Q1 }),
    ).rejects.toThrow(/own parent/i)
    // A well-formed sub-question under the (active) main is fine while inactive.
    const sub = await mockAdmin.createQuestion({
      section_id: S3,
      parent_id: S3_MAIN_1,
      title: 'Stop 6: Extra',
      prompt_md: 'One more stop.',
      check_mode: 'admin',
      map_x: 48,
      map_y: 52,
      map_label: 'Extra',
    })
    expect(sub).toMatchObject({ parent_id: S3_MAIN_1, is_active: false })
    expect((await mockAdmin.getQuestion(S3_MAIN_1)).child_count).toBe(6)
  })

  it('blocks auto-check activation without accepted answers, and switch-to-auto while active', async () => {
    await signInAdmin()
    // Direct active create with auto + requires_answer and no answers: refused, no row.
    await expect(
      mockAdmin.createQuestion({
        section_id: S2,
        title: 'Unanswerable',
        prompt_md: 'No answers exist.',
        check_mode: 'auto',
        requires_answer: true,
        is_active: true,
      }),
    ).rejects.toThrow(/needs at least one accepted answer/i)
    expect((await mockAdmin.listQuestions(S2)).some((row) => row.title === 'Unanswerable')).toBe(false)

    // An inactive auto question also cannot activate until answers exist (T20 edits them).
    const draft = await mockAdmin.createQuestion({
      section_id: S2,
      title: 'Draft Hop',
      prompt_md: 'Later.',
      check_mode: 'auto',
      requires_answer: true,
    })
    await expect(mockAdmin.setQuestionActive(draft.id, true)).rejects.toThrow(
      /needs at least one accepted answer/i,
    )
    expect((await mockAdmin.getQuestion(draft.id)).is_active).toBe(false)

    // Continue hops (requires_answer false) are exempt from the answer rule.
    const hop = await mockAdmin.createQuestion({
      section_id: S2,
      title: 'Rest Hop',
      prompt_md: 'Just continue.',
      check_mode: 'auto',
      requires_answer: false,
      is_active: true,
    })
    expect(hop.is_active).toBe(true)

    // Switching an active admin question to auto without answers is refused too.
    const manual = await mockAdmin.createQuestion({
      section_id: S2,
      title: 'Manual Hop',
      prompt_md: 'Checked by a person.',
      check_mode: 'admin',
      is_active: true,
    })
    await expect(
      mockAdmin.updateQuestion(manual.id, { check_mode: 'auto' }),
    ).rejects.toThrow(/needs at least one accepted answer/i)
    expect((await mockAdmin.getQuestion(manual.id)).check_mode).toBe('admin')
  })

  it('blocks pointing activation at bonus 0, including zeroing an active bonus', async () => {
    await signInAdmin()
    const draft = await mockAdmin.createQuestion({
      section_id: S1,
      title: 'Point At It',
      prompt_md: 'Go and point.',
      check_mode: 'admin',
      has_pointing_task: true,
      pointing_bonus: 0,
    })
    await expect(mockAdmin.setQuestionActive(draft.id, true)).rejects.toThrow(/pointing bonus/i)

    const active = await mockAdmin.createQuestion({
      section_id: S1,
      title: 'Point At That',
      prompt_md: 'Go and point.',
      check_mode: 'admin',
      has_pointing_task: true,
      pointing_bonus: 15,
      is_active: true,
    })
    expect(active.is_active).toBe(true)
    await expect(
      mockAdmin.updateQuestion(active.id, { pointing_bonus: 0 }),
    ).rejects.toThrow(/pointing bonus greater than 0/i)
    expect((await mockAdmin.getQuestion(active.id)).pointing_bonus).toBe(15)

    await mockAdmin.updateQuestion(draft.id, { pointing_bonus: 10 })
    await expect(mockAdmin.setQuestionActive(draft.id, true)).resolves.toMatchObject({ is_active: true })
  })

  it('S3 activation needs 5-7 active children: 4 blocked, 5 ok, 8 blocked', async () => {
    await signInAdmin()
    expect(await mockAdmin.getQuestion(S3_MAIN_1)).toMatchObject({ active_child_count: 5 })

    // Drop to 4 active children (main deactivated first), activation refused.
    await mockAdmin.setQuestionActive(S3_MAIN_1, false)
    await mockAdmin.setQuestionActive(S3_CHILD_1, false)
    await expect(mockAdmin.setQuestionActive(S3_MAIN_1, true)).rejects.toThrow(
      /5-7 active sub-questions.*has 4/,
    )
    expect((await mockAdmin.getQuestion(S3_MAIN_1)).is_active).toBe(false)

    // Back to 5: activation succeeds.
    await mockAdmin.setQuestionActive(S3_CHILD_1, true)
    await expect(mockAdmin.setQuestionActive(S3_MAIN_1, true)).resolves.toMatchObject({ is_active: true })

    // Grow past 7 while the main is inactive, then activation is refused at 8.
    await mockAdmin.setQuestionActive(S3_MAIN_1, false)
    for (const n of [6, 7, 8]) {
      await mockAdmin.createQuestion({
        section_id: S3,
        parent_id: S3_MAIN_1,
        title: `Extra stop ${n}`,
        prompt_md: 'More stops.',
        check_mode: 'admin',
        is_active: true,
      })
    }
    expect((await mockAdmin.getQuestion(S3_MAIN_1)).active_child_count).toBe(8)
    await expect(mockAdmin.setQuestionActive(S3_MAIN_1, true)).rejects.toThrow(/has 8/)
  })

  it('refuses to drop an active S3 main below 5 (deactivate the main first) and to add an 8th active child', async () => {
    await signInAdmin()
    // Active main + deactivating a child to 4: refused, child stays active.
    await expect(mockAdmin.setQuestionActive(S3_CHILD_1, false)).rejects.toThrow(
      /5-7 active sub-questions.*has 4/,
    )
    expect((await mockAdmin.getQuestion(S3_CHILD_1)).is_active).toBe(true)

    // Grow to 7 active under the active main, then an 8th active child is refused.
    for (const n of [6, 7]) {
      await mockAdmin.createQuestion({
        section_id: S3,
        parent_id: S3_MAIN_1,
        title: `Extra stop ${n}`,
        prompt_md: 'More stops.',
        check_mode: 'admin',
        is_active: true,
      })
    }
    await expect(
      mockAdmin.createQuestion({
        section_id: S3,
        parent_id: S3_MAIN_1,
        title: 'One too many',
        prompt_md: 'Nope.',
        check_mode: 'admin',
        is_active: true,
      }),
    ).rejects.toThrow(/has 8/)
    // ...but the same eighth child as an inactive draft is allowed.
    const draft = await mockAdmin.createQuestion({
      section_id: S3,
      parent_id: S3_MAIN_1,
      title: 'Draft eighth',
      prompt_md: 'Later.',
      check_mode: 'admin',
    })
    expect(draft.is_active).toBe(false)
    await expect(mockAdmin.setQuestionActive(draft.id, true)).rejects.toThrow(/has 8/)
  })

  it('moves questions within their sibling group only, auditing both swaps', async () => {
    await signInAdmin()
    await mockAdmin.moveQuestion(S1_Q2, 'up')
    expect((await mockAdmin.listQuestions(S1)).map((row) => row.id)).toEqual([S1_Q2, S1_Q1, S1_Q3])
    expect(getMockAdminActions().map((row) => row.action)).toEqual([
      'update_question',
      'update_question',
    ])

    // Children reorder among themselves, independent of the mains.
    await mockAdmin.moveQuestion(S3_CHILD_2, 'up')
    const all = await mockAdmin.listQuestions(S3)
    const children = all.filter((row) => row.parent_id === S3_MAIN_1)
    expect(children.map((row) => row.id).slice(0, 2)).toEqual([S3_CHILD_2, S3_CHILD_1])
    expect(all.filter((row) => !row.parent_id).map((row) => row.id)[0]).toBe(S3_MAIN_1)

    // Edge move is a no-op with no new audit rows.
    const auditCount = getMockAdminActions().length
    await mockAdmin.moveQuestion(S1_Q2, 'up')
    expect(getMockAdminActions()).toHaveLength(auditCount)

    await expect(mockAdmin.moveQuestion(S1_Q1, 'left')).rejects.toThrow(/up or down/i)
    await expect(mockAdmin.setQuestionActive(S1_Q1, true)).resolves.toMatchObject({ is_active: true })
    // Same-value toggle writes no audit row.
    expect(getMockAdminActions()).toHaveLength(auditCount)
  })

  it('content edits flow live into the contestant menu and play views (same mock session)', async () => {
    await signInAdmin()
    const section = await mockAdmin.createSection({
      title: 'Bonus Orbit',
      slug: 'bonus-orbit',
      progression: 'open',
      is_active: true,
    })
    await mockAdmin.createQuestion({
      section_id: section.id,
      title: 'The New Riddle',
      prompt_md: 'Something entirely new.',
      check_mode: 'admin',
      is_active: true,
    })
    await mockAdmin.updateQuestion(S1_Q3, { title: 'The Brass Circle, Renamed' })
    await mockAdmin.setSectionUnlock('demo-team-cassiopeia', section.id, true)

    await signInTeam()
    const state = await mockGame.getTeamState()
    expect(state.sections.find((row) => row.id === section.id)).toMatchObject({
      title: 'Bonus Orbit',
      status: 'unlocked',
    })
    const content = await mockGame.getSectionContent(section.id)
    expect(content.questions.map((row) => row.title)).toEqual(['The New Riddle'])

    const s1 = await mockGame.getSectionContent(S1)
    expect(s1.questions.map((row) => row.title)).toContain('The Brass Circle, Renamed')
  })
})
