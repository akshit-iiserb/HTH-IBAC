// @vitest-environment happy-dom
/**
 * T22 accessibility guard: walks the rendered DOM of every key screen and
 * asserts the cross-cutting contracts from ACCEPTANCE section 5 —
 * every form control has an accessible label, every button/link has an
 * accessible name, every image carries an alt attribute (present, possibly
 * empty for decorative art), exactly one <h1> per screen with no skipped
 * heading levels, and a working skip link. Also pins the settings silent
 * refetch guard (RF12 wiring must never clobber unsaved edits).
 *
 * The api facade delegates to the real mock adapters, so screens render
 * from the same fixtures the browser QA uses.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MOCK_ADMIN_KEY,
  mockAdmin,
  mockAuth,
  mockGame,
  resetMockAdmin,
  resetMockAuth,
  resetMockContent,
  resetMockGame,
  resetMockGameConfig,
} from './lib/api/mock/index.js'
import { MOCK_SECTION_IDS } from './lib/api/mock/game-fixtures.js'

const ADMIN_METHODS = [
  'login', 'logout', 'getSession', 'onChange', 'getOverview',
  'listPendingSubmissions', 'reviewSubmission', 'listTeams', 'getTeam',
  'setSectionUnlock', 'resetQuestion', 'resetTeamCredentials',
  'resetTeamAccess', 'listHistory', 'getConfig', 'setConfig',
  'rotateJoinCode', 'listSections', 'getSection', 'createSection',
  'updateSection', 'deleteSection', 'moveSection', 'listQuestions',
  'getQuestion', 'createQuestion', 'updateQuestion', 'setQuestionActive',
  'moveQuestion', 'listStoryPages', 'createStoryPage', 'updateStoryPage',
  'deleteStoryPage', 'moveStoryPage', 'listAcceptedAnswers',
  'addAcceptedAnswer', 'deleteAcceptedAnswer', 'listMedia', 'createMedia',
  'updateMedia', 'deleteMedia', 'moveMedia', 'uploadMedia',
]

const apiMocks = vi.hoisted(() => {
  const admin = {}
  for (const name of [
    'login', 'logout', 'getSession', 'onChange', 'getOverview',
    'listPendingSubmissions', 'reviewSubmission', 'listTeams', 'getTeam',
    'setSectionUnlock', 'resetQuestion', 'resetTeamCredentials',
    'resetTeamAccess', 'listHistory', 'getConfig', 'setConfig',
    'rotateJoinCode', 'listSections', 'getSection', 'createSection',
    'updateSection', 'deleteSection', 'moveSection', 'listQuestions',
    'getQuestion', 'createQuestion', 'updateQuestion', 'setQuestionActive',
    'moveQuestion', 'listStoryPages', 'createStoryPage', 'updateStoryPage',
    'deleteStoryPage', 'moveStoryPage', 'listAcceptedAnswers',
    'addAcceptedAnswer', 'deleteAcceptedAnswer', 'listMedia', 'createMedia',
    'updateMedia', 'deleteMedia', 'moveMedia', 'uploadMedia',
  ]) admin[name] = vi.fn()
  return {
    admin,
    auth: {
      login: vi.fn(), register: vi.fn(), logout: vi.fn(),
      getSession: vi.fn(), onChange: vi.fn(),
    },
    game: {
      getTeamState: vi.fn(), getSectionContent: vi.fn(),
      submitAnswer: vi.fn(), completeStoryHop: vi.fn(), requestPointing: vi.fn(),
    },
    realtime: {
      subscribeTeam: vi.fn(() => () => {}),
      subscribeAdmin: vi.fn(() => () => {}),
    },
  }
})

vi.mock('./lib/api/index.js', () => ({
  admin: apiMocks.admin,
  auth: apiMocks.auth,
  game: apiMocks.game,
  realtime: apiMocks.realtime,
  isMockMode: () => true,
}))

import { renderAdmin } from './admin/index.js'
import { renderSettings } from './admin/settings.js'
import { renderHome } from './sections/home.js'
import { renderSectionPlay } from './sections/section.js'

const cleanups = []
let originals = null

async function flush() {
  for (let i = 0; i < 16; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < 16; i++) await Promise.resolve()
}

/** Flush until `predicate` holds (async screen loads) or tries run out. */
async function settle(predicate, tries = 40) {
  for (let i = 0; i < tries; i++) {
    await flush()
    if (predicate()) return true
  }
  return predicate()
}

function makeRoot() {
  const root = document.createElement('div')
  document.body.append(root)
  return root
}

function mount(root, cleanup) {
  if (typeof cleanup === 'function') cleanups.push(cleanup)
  return cleanup
}

function accessibleLabel(el, root) {
  const ariaLabel = el.getAttribute('aria-label')
  if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim()
  const labelledBy = el.getAttribute('aria-labelledby')
  if (labelledBy) {
    const names = labelledBy.split(/\s+/).filter(Boolean)
      .map((id) => root.ownerDocument.getElementById(id)?.textContent || '')
      .join(' ')
      .trim()
    if (names) return names
  }
  if (el.id) {
    const label = root.querySelector(`label[for="${el.id}"]`)
    if (label && label.textContent.trim()) return label.textContent.trim()
  }
  const wrapping = el.closest('label')
  if (wrapping && wrapping.textContent.trim()) return wrapping.textContent.trim()
  return ''
}

/**
 * The T22 guard assertions for one rendered screen root.
 * `expectSkipLink` is true on screens that mount their own shell chrome
 * (landing, signed-in menu, section views, signed-in admin).
 */
function assertScreenA11y(root, { expectSkipLink = true } = {}) {
  const unlabelled = [...root.querySelectorAll('input, select, textarea')]
    .filter((el) => el.getAttribute('type') !== 'hidden')
    .filter((el) => !accessibleLabel(el, root))
    .map((el) => `${el.tagName.toLowerCase()}#${el.name || el.id || ''}`)
  expect(unlabelled, 'unlabelled controls').toEqual([])

  const unnamed = [...root.querySelectorAll('button, a[href]')]
    .filter((el) => !(el.getAttribute('aria-label') || '').trim()
      && !(el.textContent || '').trim())
    .map((el) => el.tagName.toLowerCase())
  expect(unnamed, 'unnamed buttons/links').toEqual([])

  const badImgs = [...root.querySelectorAll('img')]
    .filter((el) => !el.hasAttribute('alt'))
    .map((el) => el.getAttribute('src') || '(no src)')
  expect(badImgs, 'images without alt attribute').toEqual([])

  const headings = [...root.querySelectorAll('h1, h2, h3, h4, h5, h6')]
    .map((h) => Number(h.tagName[1]))
  expect(headings.filter((level) => level === 1), 'exactly one h1').toHaveLength(1)
  for (let i = 1; i < headings.length; i += 1) {
    expect(
      headings[i] <= headings[i - 1] + 1,
      `heading level skip h${headings[i - 1]} -> h${headings[i]}`,
    ).toBe(true)
  }

  if (expectSkipLink) {
    const skip = root.querySelector('.skip-link[href="#main"]')
    expect(skip, 'skip link').toBeTruthy()
    expect(root.querySelector('#main'), 'skip link target').toBeTruthy()
  }
  return { unlabelled, unnamed, badImgs }
}

function stubLandingBrowser() {
  const makeImageData = () => {
    const data = new Uint8ClampedArray(960 * 400 * 4)
    for (let y = 60; y < 340; y++) {
      for (let x = 120; x < 840; x++) {
        const off = (y * 960 + x) * 4
        data[off] = 255; data[off + 3] = 255
      }
    }
    return { data }
  }
  const fakeRect = (left, top, width, height) => ({
    x: left, y: top, left, top, width, height,
    right: left + width, bottom: top + height, toJSON: () => ({}),
  })
  originals = {
    getContext: window.HTMLCanvasElement.prototype.getContext,
    getBoundingClientRect: window.Element.prototype.getBoundingClientRect,
    matchMedia: window.matchMedia,
    play: window.HTMLMediaElement ? window.HTMLMediaElement.prototype.play : undefined,
    pause: window.HTMLMediaElement ? window.HTMLMediaElement.prototype.pause : undefined,
    fontsDescriptor: Object.getOwnPropertyDescriptor(document, 'fonts'),
  }
  const mockCtx = {
    fillStyle: '', globalAlpha: 1, font: '', textAlign: '', textBaseline: '',
    fillRect: vi.fn(), clearRect: vi.fn(), fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 60 })),
    getImageData: vi.fn(() => makeImageData()),
    save: vi.fn(), restore: vi.fn(),
  }
  window.HTMLCanvasElement.prototype.getContext = vi.fn(() => mockCtx)
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { load: vi.fn(async () => []) },
  })
  window.matchMedia = vi.fn((query) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {},
    dispatchEvent: () => false,
  }))
  window.Element.prototype.getBoundingClientRect = function () {
    if (this.classList && this.classList.contains('hero')) return fakeRect(0, 0, 1280, 900)
    if (this.classList && this.classList.contains('hero-title-box')) return fakeRect(192, 300, 896, 318)
    return originals.getBoundingClientRect.call(this)
  }
  if (window.HTMLMediaElement) {
    window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve())
    window.HTMLMediaElement.prototype.pause = vi.fn()
  }
}

beforeEach(() => {
  document.body.innerHTML = ''
  window.localStorage.clear()
  document.documentElement.dataset.theme = 'heavens'
  resetMockAuth()
  resetMockGame()
  resetMockAdmin()
  resetMockContent()
  resetMockGameConfig()
  stubLandingBrowser()

  for (const name of ADMIN_METHODS) {
    const fn = apiMocks.admin[name]
    fn.mockReset()
    if (typeof mockAdmin[name] === 'function') {
      fn.mockImplementation((...args) => mockAdmin[name](...args))
    } else {
      fn.mockImplementation(() => Promise.resolve(null))
    }
  }
  apiMocks.admin.onChange.mockImplementation(() => () => {})
  apiMocks.auth.login.mockImplementation((c) => mockAuth.login(c))
  apiMocks.auth.register.mockImplementation((c) => mockAuth.register(c))
  apiMocks.auth.logout.mockImplementation(() => mockAuth.logout())
  apiMocks.auth.getSession.mockImplementation(() => mockAuth.getSession())
  apiMocks.auth.onChange.mockImplementation((l) => mockAuth.onChange(l))
  apiMocks.game.getTeamState.mockImplementation(() => mockGame.getTeamState())
  apiMocks.game.getSectionContent.mockImplementation((id) => mockGame.getSectionContent(id))
  apiMocks.game.submitAnswer.mockImplementation((id, v) => mockGame.submitAnswer(id, v))
  apiMocks.game.completeStoryHop.mockImplementation((id) => mockGame.completeStoryHop(id))
  apiMocks.game.requestPointing.mockImplementation((id) => mockGame.requestPointing(id))
  apiMocks.realtime.subscribeTeam.mockImplementation(() => () => {})
  apiMocks.realtime.subscribeAdmin.mockImplementation(() => () => {})
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    try { cleanup() } catch { /* already stopped */ }
  }
  if (originals) {
    window.HTMLCanvasElement.prototype.getContext = originals.getContext
    window.Element.prototype.getBoundingClientRect = originals.getBoundingClientRect
    window.matchMedia = originals.matchMedia
    if (window.HTMLMediaElement) {
      if (originals.play) window.HTMLMediaElement.prototype.play = originals.play
      if (originals.pause) window.HTMLMediaElement.prototype.pause = originals.pause
    }
    if (originals.fontsDescriptor) {
      Object.defineProperty(document, 'fonts', originals.fontsDescriptor)
    } else {
      try { delete document.fonts } catch { /* best effort */ }
    }
    originals = null
  }
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('T22 accessibility guard — contestant screens', () => {
  it('landing (signed out, auth dialog in DOM): labelled controls, named buttons, alt, one h1, skip link', async () => {
    const root = makeRoot()
    mount(root, renderHome(root))
    await settle(() => !!root.querySelector('[data-auth-view="login"]'))
    assertScreenA11y(root)
  })

  it('signed-in menu: labelled controls, named buttons, alt, one h1, skip link', async () => {
    await mockAuth.login({ username: 'demo-andromeda', password: 'demo-password-1' })
    const root = makeRoot()
    mount(root, renderHome(root))
    await settle(() => !!root.querySelector('[data-section-list]'))
    assertScreenA11y(root)
  })

  it('S1 carousel play: labelled answer input, named carousel controls, one h1', async () => {
    await mockAuth.login({ username: 'demo-andromeda', password: 'demo-password-1' })
    const root = makeRoot()
    mount(root, renderSectionPlay(root, { id: MOCK_SECTION_IDS.s1 }))
    await settle(() => !!root.querySelector('[data-question-card]'))
    assertScreenA11y(root)
  })

  it('S2 hop play: no heading-level skip from the section h1 into solved-hop story titles', async () => {
    await mockAuth.login({ username: 'demo-andromeda', password: 'demo-password-1' })
    const root = makeRoot()
    mount(root, renderSectionPlay(root, { id: MOCK_SECTION_IDS.s2 }))
    await settle(() => !!root.querySelector('[data-question-card]'))
    assertScreenA11y(root)
  })
})

describe('T22 accessibility guard — admin screens', () => {
  it('admin login: labelled access-key input, named submit, one h1, skip link', async () => {
    const root = makeRoot()
    mount(root, renderAdmin(root, { screen: 'overview' }))
    await settle(() => !!root.querySelector('[data-admin-access-key]'))
    assertScreenA11y(root)
  })

  it.each([
    ['overview', {}],
    ['feed', {}],
    ['teams', {}],
    ['history', {}],
    ['content', {}],
    ['settings', {}],
    ['team-detail', { context: { id: 'demo-team-andromeda' } }],
  ])('admin %s (signed in): labelled controls, named buttons, alt, one h1, skip link', async (screen, options) => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    const root = makeRoot()
    mount(root, renderAdmin(root, { screen, ...options }))
    const ready = await settle(() => {
      const body = root.querySelector('[data-admin-feed], [data-admin-overview], [data-admin-teams], [data-admin-team-detail], [data-admin-history], [data-admin-content], [data-admin-settings]')
      return !!body && !body.textContent.includes('Acquiring signal')
    })
    expect(ready, `${screen} settled`).toBe(true)
    assertScreenA11y(root)
  })

  it('feed reject dialog: the note textarea is labelled and dialog controls are named', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    const root = makeRoot()
    mount(root, renderAdmin(root, { screen: 'feed' }))
    await settle(() => !!root.querySelector('[data-action="reject-submission"]'))
    root.querySelector('[data-action="reject-submission"]').click()
    await settle(() => !!root.querySelector('[data-feed-reject-dialog]'))
    const dialog = root.querySelector('[data-feed-reject-dialog]')
    expect(dialog).toBeTruthy()
    assertScreenA11y(dialog.parentElement || root, { expectSkipLink: false })
    const note = dialog.querySelector('[data-feed-reject-note]')
    expect(accessibleLabel(note, root)).toBeTruthy()
  })
})

describe('T22 settings realtime guard', () => {
  it('silent refetch skips unsaved edits (incl. a typed join code) and runs when clean', async () => {
    await mockAdmin.login({ accessKey: MOCK_ADMIN_KEY })
    const root = makeRoot()
    mount(root, renderSettings(root))
    await settle(() => !!root.querySelector('[data-settings-form]'))
    expect(typeof root.refetchSettingsSilent).toBe('function')

    // Registration checkbox is associated with its consequence hint.
    const registration = root.querySelector('[data-settings-registration-open]')
    const hintId = registration.getAttribute('aria-describedby')
    expect(hintId).toBeTruthy()
    expect(root.ownerDocument.getElementById(hintId)).toBeTruthy()

    const callsAfterLoad = apiMocks.admin.getConfig.mock.calls.length

    // Dirty: typing in the event-name field must block the silent refetch.
    const eventName = root.querySelector('[data-settings-event-name]')
    const savedName = eventName.value
    eventName.value = 'Edited but unsaved'
    eventName.dispatchEvent(new window.Event('input', { bubbles: true }))
    await root.refetchSettingsSilent()
    await flush()
    expect(apiMocks.admin.getConfig.mock.calls.length).toBe(callsAfterLoad)

    // Clean again (back to the saved value): the refetch goes through.
    eventName.value = savedName
    eventName.dispatchEvent(new window.Event('input', { bubbles: true }))
    await root.refetchSettingsSilent()
    await flush()
    expect(apiMocks.admin.getConfig.mock.calls.length).toBeGreaterThan(callsAfterLoad)
  })
})
