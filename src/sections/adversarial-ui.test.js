// @vitest-environment happy-dom
// Adversarial (verify/v3): UI abuse paths against the REAL mock adapter
// (paste bombs, rapid double-submit, blank submits) plus dialog/map-overlay
// keyboard traps. Browser-level spot-checks are reported separately.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { game, preloadMockAdapter } from '../lib/api/index.js'
import { mockAuth, resetMockAuth } from '../lib/api/mock/auth.js'
import { MOCK_JOIN_CODE } from '../lib/api/mock/fixtures.js'
import { MOCK_SECTION_IDS } from '../lib/api/mock/game-fixtures.js'
import { resetMockGame, setMockSectionUnlock } from '../lib/api/mock/game.js'
import { createDialog } from '../components/dialog.js'
import { createMapOverlay } from '../components/map-overlay.js'
import { renderSectionPlay } from './section.js'

const S1_Q1 = 'b1000000-0000-4000-8000-000000000001'
const S2_HOP_1 = 'b2000000-0000-4000-8000-000000000001'

const cleanups = []

async function flush() {
  for (let i = 0; i < 24; i += 1) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < 24; i += 1) await Promise.resolve()
}

function mountPlay(id) {
  const root = document.createElement('div')
  document.body.append(root)
  const cleanup = renderSectionPlay(root, { id })
  cleanups.push(cleanup)
  return root
}

function answerForm(questionId) {
  return document.querySelector(`form[data-answer-form][data-question-id="${questionId}"]`)
}

function submitForm(questionId, value) {
  const form = answerForm(questionId)
  expect(form, `form for ${questionId}`).not.toBeNull()
  const input = form.querySelector('[data-answer-input]')
  input.value = value
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
  return form
}

async function freshTeamWithS2() {
  seq += 1
  const s = await mockAuth.register({
    joinCode: MOCK_JOIN_CODE,
    teamName: 'UI Hostile',
    username: `ui-hostile-${seq}`,
    password: 'password-1',
  })
  return s.user.id
}
let seq = 0

beforeEach(async () => {
  vi.stubEnv('VITE_USE_MOCKS', '1')
  document.body.innerHTML = ''
  document.body.classList.remove('has-overlay')
  window.localStorage.clear()
  resetMockAuth()
  resetMockGame()
  seq = 0
  await preloadMockAdapter()
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup() } catch { /* stopped */ }
  }
  document.body.innerHTML = ''
  document.body.classList.remove('has-overlay')
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('v3 UI abuse: huge/pasted answers (SPEC 9: paste or typed, whitespace ignored)', () => {
  it('a 100k-char paste into the S1 input submits once, consumes one attempt, UI stays alive', async () => {
    await mockAuth.register({
      joinCode: MOCK_JOIN_CODE, teamName: 'Paste Team', username: 'paste-team', password: 'password-1',
    })
    mountPlay(MOCK_SECTION_IDS.s1)
    await flush()
    const form = answerForm(S1_Q1)
    expect(form).not.toBeNull()

    submitForm(S1_Q1, 'x'.repeat(100_000))
    await flush()

    const content = await game.getSectionContent(MOCK_SECTION_IDS.s1)
    const q = content.questions.find((x) => x.id === S1_Q1)
    expect(q.attempts_used).toBe(1)
    expect(q.status).toBe('pending') // S1 admin-checked: queued, not crashed
    expect(document.querySelector('[data-live-region]')?.textContent).toContain('organizer')
  })

  it('a blank UI submit is refused locally and consumes no attempt', async () => {
    await mockAuth.register({
      joinCode: MOCK_JOIN_CODE, teamName: 'Blank Team', username: 'blank-team', password: 'password-1',
    })
    mountPlay(MOCK_SECTION_IDS.s1)
    await flush()
    submitForm(S1_Q1, '   \n\t ')
    await flush()
    const content = await game.getSectionContent(MOCK_SECTION_IDS.s1)
    expect(content.questions.find((x) => x.id === S1_Q1)).toMatchObject({ attempts_used: 0, status: 'available' })
  })
})

describe('v3 UI abuse: rapid double SOLVE (single attempt, single award)', () => {
  it('two synchronous form submits for the same auto question consume one attempt and award once', async () => {
    const teamId = await freshTeamWithS2()
    setMockSectionUnlock(teamId, MOCK_SECTION_IDS.s2, true)
    mountPlay(MOCK_SECTION_IDS.s2)
    await flush()

    const form = answerForm(S2_HOP_1)
    expect(form).not.toBeNull()
    const input = form.querySelector('[data-answer-input]')
    input.value = 'parallax'
    // Fire twice back-to-back plus a click on the (about-to-disable) button,
    // all before any await flush can settle the first submission.
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
    form.querySelector('[data-action="solve-answer"]')?.click()
    await flush()

    const content = await game.getSectionContent(MOCK_SECTION_IDS.s2)
    const hop = content.questions.find((x) => x.id === S2_HOP_1)
    expect(hop).toMatchObject({ status: 'solved', attempts_used: 1 })
    expect((await game.getTeamState()).totals).toMatchObject({ solved_count: 1, points: 50 })
  })
})

describe('v3 hostile dialog keyboard trap (SPEC 9 / ACCEPTANCE 5)', () => {
  function keydown(key, opts = {}) {
    const ev = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...opts })
    document.dispatchEvent(ev)
    return ev
  }

  it('Tab cannot escape when focus starts OUTSIDE the panel; Shift+Tab wraps the other way', async () => {
    const outside = document.createElement('button')
    outside.textContent = 'outside'
    document.body.append(outside)

    const first = document.createElement('input')
    first.setAttribute('aria-label', 'first')
    const second = document.createElement('button')
    second.textContent = 'second'
    const dialog = createDialog({ title: 'Hostile', children: [first, second] })
    document.body.append(dialog)
    cleanups.push(() => { try { dialog.hide() } catch { /* gone */ } dialog.remove() })

    dialog.show()
    expect(dialog.panel.contains(document.activeElement)).toBe(true)

    // Drag focus outside (e.g. a background element steals it), then Tab:
    outside.focus()
    expect(dialog.panel.contains(document.activeElement)).toBe(false)
    const tab = keydown('Tab')
    expect(tab.defaultPrevented).toBe(true)
    expect(dialog.panel.contains(document.activeElement)).toBe(true)

    outside.focus()
    const shiftTab = keydown('Tab', { shiftKey: true })
    expect(shiftTab.defaultPrevented).toBe(true)
    expect(dialog.panel.contains(document.activeElement)).toBe(true)

    const esc = keydown('Escape')
    expect(esc.defaultPrevented).toBe(true)
    expect(dialog.isOpen()).toBe(false)
  })

  it('double show() does not double-register; hide() after double-show fully closes', () => {
    const dialog = createDialog({ title: 'Twice' })
    document.body.append(dialog)
    cleanups.push(() => dialog.remove())
    dialog.show()
    dialog.show()
    expect(dialog.isOpen()).toBe(true)
    dialog.hide()
    expect(dialog.isOpen()).toBe(false)
    expect(() => dialog.hide()).not.toThrow()
    expect(dialog.isOpen()).toBe(false)
  })
})

describe('v3 hostile map overlay keyboard + lifecycle (SPEC 5.4)', () => {
  function keydown(key, opts = {}) {
    const ev = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...opts })
    document.dispatchEvent(ev)
    return ev
  }

  it('keyboard-only: show focuses close, Tab/Shift+Tab stay trapped, Escape closes and restores focus', () => {
    const trigger = document.createElement('button')
    trigger.textContent = 'map'
    document.body.append(trigger)
    trigger.focus()

    const overlay = createMapOverlay({
      map: {
        image_url: '/m.png', width: 100, height: 100,
        points: [{ question_id: 'c1', main_question_id: 'm1', x: NaN, y: 5, label: 'bad', sort_order: 1 },
          { question_id: 'c2', main_question_id: 'm1', x: 20, y: 20, label: 'good', sort_order: 2 }],
        lines: [],
      },
    })
    document.body.append(overlay)
    cleanups.push(() => { try { overlay.destroy() } catch { /* gone */ } })

    overlay.show()
    overlay.show() // double-open must not stack scroll locks
    expect(overlay.isOpen()).toBe(true)
    // Only the drawable point survives normalization:
    expect(overlay.querySelector('[data-map-summary]')?.textContent).toContain('1 LOCATION')

    const close = overlay.querySelector('[data-map-close]')
    expect(document.activeElement).toBe(close)
    expect(keydown('Tab').defaultPrevented).toBe(true)
    expect(overlay.sheet.contains(document.activeElement)).toBe(true)
    expect(keydown('Tab', { shiftKey: true }).defaultPrevented).toBe(true)
    expect(overlay.sheet.contains(document.activeElement)).toBe(true)

    keydown('Escape')
    expect(overlay.isOpen()).toBe(false)
    expect(document.body.classList.contains('has-overlay')).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('update() while open with a hostile payload does not throw or strand focus', () => {
    const overlay = createMapOverlay({ map: null })
    document.body.append(overlay)
    cleanups.push(() => { try { overlay.destroy() } catch { /* gone */ } })
    overlay.show()
    expect(() => overlay.update({ map: { points: [{ x: 'nope' }, null, 7], lines: 'junk' } })).not.toThrow()
    expect(() => overlay.update({ map: undefined })).not.toThrow()
    expect(overlay.isOpen()).toBe(true)
    overlay.hide()
    overlay.destroy()
    expect(() => overlay.destroy()).not.toThrow()
    expect(document.body.classList.contains('has-overlay')).toBe(false)
  })
})
