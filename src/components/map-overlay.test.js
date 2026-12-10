// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMapOverlay } from './map-overlay.js'
import { createButton } from './button.js'

function mapPayload(overrides = {}) {
  return {
    image_url: '/campus.png',
    width: 1600,
    height: 1000,
    points: [
      { question_id: 'c1', main_question_id: 'm1', x: 18, y: 25, label: 'Library', sort_order: 1 },
      {
        question_id: 'c2',
        main_question_id: 'm1',
        x: 24,
        y: 34,
        label: 'Student Union',
        sort_order: 2,
      },
      { question_id: 'c3', main_question_id: 'm2', x: 60, y: 20, label: 'Chapel', sort_order: 1 },
    ],
    lines: [
      {
        main_question_id: 'm1',
        label: 'The Hunter',
        segments: [{ x1: 18, y1: 25, x2: 24, y2: 34 }],
      },
    ],
    ...overrides,
  }
}

function press(key, { shiftKey = false } = {}) {
  const event = new window.KeyboardEvent('keydown', {
    key,
    shiftKey,
    bubbles: true,
    cancelable: true,
  })
  document.dispatchEvent(event)
  return event
}

let trigger
const mounted = []

function mount(options = {}) {
  const overlay = createMapOverlay(options)
  document.body.append(overlay)
  mounted.push(overlay)
  return overlay
}

beforeEach(() => {
  document.body.replaceChildren()
  document.body.classList.remove('has-overlay')
  trigger = document.createElement('button')
  trigger.textContent = 'Open map'
  document.body.append(trigger)
  trigger.focus()
})

afterEach(() => {
  for (const overlay of mounted.splice(0)) {
    try { overlay.destroy() } catch { /* already gone */ }
  }
  document.body.replaceChildren()
  document.body.classList.remove('has-overlay')
  vi.restoreAllMocks()
})

describe('createMapOverlay (RF10)', () => {
  it('is a hidden modal dialog with eyebrow, title, count and labelledby/describedby', () => {
    const overlay = mount({ map: mapPayload() })
    expect(overlay.hidden).toBe(true)

    overlay.show()

    const sheet = overlay.querySelector('.map-overlay__sheet')
    expect(overlay.hidden).toBe(false)
    expect(sheet.getAttribute('role')).toBe('dialog')
    expect(sheet.getAttribute('aria-modal')).toBe('true')
    expect(sheet.getAttribute('aria-labelledby')).toBe(
      overlay.querySelector('.map-overlay__title').id,
    )
    expect(overlay.querySelector('.map-overlay__eyebrow').textContent).toMatch(/Constellation chart/i)
    expect(overlay.querySelector('.map-overlay__title').textContent).toBe('Campus map')
    expect(overlay.querySelector('[data-map-summary]').textContent).toBe('3 LOCATIONS REVEALED.')
    expect(sheet.getAttribute('aria-describedby')).toBe(
      overlay.querySelector('[data-map-summary]').id,
    )
    expect(document.body.classList.contains('has-overlay')).toBe(true)
  })

  it('traps focus (close is the only action with points), closes on Escape and restores focus', () => {
    const onClose = vi.fn()
    const overlay = mount({ map: mapPayload(), onClose })
    overlay.show()

    const close = overlay.querySelector('[data-map-close]')
    expect(document.activeElement).toBe(close)

    // Tab wraps onto itself instead of escaping the dialog.
    const tab = press('Tab')
    expect(tab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(close)
    const shiftTab = press('Tab', { shiftKey: true })
    expect(shiftTab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(close)

    press('Escape')
    expect(overlay.hidden).toBe(true)
    expect(document.body.classList.contains('has-overlay')).toBe(false)
    expect(document.activeElement).toBe(trigger)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('renders the framed map with a decorative image and a shared coordinate space', () => {
    const overlay = mount({ map: mapPayload() })
    overlay.show()

    const frame = overlay.querySelector('[data-map-frame]')
    expect(frame).not.toBeNull()
    const surface = overlay.querySelector('[data-map-surface]')
    expect(surface.style.aspectRatio).toBe('1600 / 1000')

    const image = overlay.querySelector('.map-frame__image')
    expect(image.getAttribute('src')).toBe('/campus.png')
    expect(image.getAttribute('alt')).toBe('')

    const svg = overlay.querySelector('.map-frame__lines')
    expect(svg.getAttribute('viewBox')).toBe('0 0 1600 1000')
    expect(svg.getAttribute('preserveAspectRatio')).toBe('none')
    expect(svg.getAttribute('aria-hidden')).toBe('true')

    const points = overlay.querySelectorAll('.map-point')
    expect(points).toHaveLength(3)
    expect(points[0].style.left).toBe('18%')
    expect(points[0].style.top).toBe('25%')
    expect(points[0].querySelector('.map-point__dot')).not.toBeNull()
    expect(points[0].querySelector('.map-point__label').textContent).toBe('Library')
    // The visual point list is decorative; the legend is the text alternative.
    expect(overlay.querySelector('[data-map-points]').getAttribute('aria-hidden')).toBe('true')
  })

  it('draws lines only between consecutively revealed points of the same main question', () => {
    const overlay = mount({
      map: mapPayload({
        points: [
          { question_id: 'c1', main_question_id: 'm1', x: 10, y: 10, label: 'A', sort_order: 1 },
          { question_id: 'c2', main_question_id: 'm1', x: 20, y: 20, label: 'B', sort_order: 2 },
          { question_id: 'c3', main_question_id: 'm2', x: 80, y: 80, label: 'C', sort_order: 1 },
          { question_id: 'c4', main_question_id: 'm2', x: 90, y: 90, label: 'D', sort_order: 2 },
        ],
        // Deliberately wrong server lines: a cross-main segment and a
        // segment reaching an unrevealed coordinate. The overlay derives
        // segments from the points, so neither may be drawn.
        lines: [
          { main_question_id: 'm1', label: 'One', segments: [{ x1: 20, y1: 20, x2: 80, y2: 80 }] },
          { main_question_id: 'm2', label: 'Two', segments: [{ x1: 90, y1: 90, x2: 99, y2: 99 }] },
        ],
      }),
    })
    overlay.show()

    const over = [...overlay.querySelectorAll('.map-line--over')]
    expect(over).toHaveLength(2)
    expect(over.map((path) => path.getAttribute('d'))).toEqual([
      'M 160 100 L 320 200',
      'M 1280 800 L 1440 900',
    ])
    expect(over.map((path) => path.dataset.mainQuestionId)).toEqual(['m1', 'm2'])
    expect(overlay.querySelectorAll('.map-line--under')).toHaveLength(2)
  })

  it('draws nothing extra when only one point is revealed', () => {
    const overlay = mount({
      map: mapPayload({
        points: [{ question_id: 'c1', main_question_id: 'm1', x: 18, y: 25, label: 'Library' }],
        lines: [{ main_question_id: 'm1', label: 'The Hunter', segments: [{ x1: 18, y1: 25, x2: 99, y2: 99 }] }],
      }),
    })
    overlay.show()
    expect(overlay.querySelectorAll('.map-point')).toHaveLength(1)
    expect(overlay.querySelectorAll('.map-line')).toHaveLength(0)
    expect(overlay.querySelector('[data-map-summary]').textContent).toBe('1 LOCATION REVEALED.')
  })

  it('lists revealed places in the legend, grouped and ordered with numerals', () => {
    const overlay = mount({ map: mapPayload() })
    overlay.show()

    const groups = overlay.querySelectorAll('[data-map-group]')
    expect(groups).toHaveLength(2)
    expect(groups[0].querySelector('.map-legend__group-title').textContent).toContain('The Hunter')
    // Second group has no line label: falls back to a constellation name.
    expect(groups[1].querySelector('.map-legend__group-title').textContent).toContain('Constellation 2')
    expect(
      [...overlay.querySelectorAll('.map-legend__name')].map((name) => name.textContent),
    ).toEqual(['Library', 'Student Union', 'Chapel'])
    expect(
      [...overlay.querySelectorAll('.map-legend__index')].map((node) => node.textContent),
    ).toEqual(['01', '02', '01'])
    expect(overlay.querySelector('[data-map-legend]').getAttribute('aria-labelledby')).toBe(
      overlay.querySelector('.map-legend__title').id,
    )
  })

  it('uses caller-supplied main titles for groups without a line label', () => {
    const overlay = mount({
      map: mapPayload(),
      titles: { m2: 'The Queen' },
    })
    overlay.show()
    const titles = [...overlay.querySelectorAll('.map-legend__group-title')].map((node) => node.textContent)
    expect(titles[0]).toContain('The Hunter')
    expect(titles[1]).toContain('The Queen')
  })

  it('renders a framed map with an empty line and hint when no point is revealed', () => {
    const overlay = mount({ map: { image_url: '/campus.png', width: 1600, height: 1000, points: [], lines: [] } })
    overlay.show()

    expect(overlay.querySelector('[data-map-frame]')).not.toBeNull()
    expect(overlay.querySelectorAll('.map-point')).toHaveLength(0)
    expect(overlay.querySelectorAll('.map-line')).toHaveLength(0)
    expect(overlay.querySelector('[data-map-empty]')).not.toBeNull()
    expect(overlay.querySelector('.map-overlay__empty-line').textContent).toBe('No locations revealed yet')
    expect(overlay.querySelector('.map-overlay__empty-copy').textContent).toMatch(/sub-question/i)
    expect(overlay.querySelector('[data-map-summary]').textContent).toBe('No locations revealed yet.')
    expect(overlay.querySelector('[data-map-legend]')).toBeNull()
  })

  it('marks the complete state with a stamp/badge', () => {
    const overlay = mount({ map: mapPayload(), complete: true })
    overlay.show()

    expect(overlay.querySelector('.map-overlay--complete')).not.toBeNull()
    const badge = overlay.querySelector('[data-map-complete]')
    expect(badge).not.toBeNull()
    expect(badge.textContent).toContain('Complete')
  })

  it('shows a missing-image note inside the frame when there is no image', () => {
    const overlay = mount({ map: { image_url: null, width: 1600, height: 1000, points: mapPayload().points, lines: [] } })
    overlay.show()
    expect(overlay.querySelector('.map-frame__image')).toBeNull()
    expect(overlay.querySelector('[data-map-missing]').hidden).toBe(false)
    expect(overlay.querySelectorAll('.map-point')).toHaveLength(3)
  })

  it('closes from the backdrop and the close button', () => {
    const overlay = mount({ map: mapPayload() })
    overlay.show()
    overlay.querySelector('.map-overlay__backdrop').click()
    expect(overlay.hidden).toBe(true)
    expect(document.activeElement).toBe(trigger)

    trigger.focus()
    overlay.show()
    overlay.querySelector('[data-map-close]').click()
    expect(overlay.hidden).toBe(true)
    expect(document.activeElement).toBe(trigger)
  })

  it('update() refreshes an open overlay in place and preserves focus', () => {
    const overlay = mount({
      map: mapPayload({
        points: [{ question_id: 'c1', main_question_id: 'm1', x: 18, y: 25, label: 'Library', sort_order: 1 }],
        lines: [],
      }),
    })
    overlay.show()
    const close = overlay.querySelector('[data-map-close]')
    expect(document.activeElement).toBe(close)
    expect(overlay.querySelectorAll('.map-point')).toHaveLength(1)
    expect(overlay.querySelectorAll('.map-line')).toHaveLength(0)

    overlay.update({ map: mapPayload() })
    expect(overlay.hidden).toBe(false)
    expect(document.activeElement).toBe(close)
    expect(overlay.querySelectorAll('.map-point')).toHaveLength(3)
    expect(overlay.querySelectorAll('.map-line--over')).toHaveLength(1)
    expect(overlay.querySelector('[data-map-summary]').textContent).toBe('3 LOCATIONS REVEALED.')
    expect(
      [...overlay.querySelectorAll('.map-legend__name')].map((name) => name.textContent),
    ).toEqual(['Library', 'Student Union', 'Chapel'])

    overlay.update({ map: mapPayload(), complete: true })
    expect(overlay.querySelector('[data-map-complete]')).not.toBeNull()

    overlay.update({ map: { image_url: '/campus.png', width: 1600, height: 1000, points: [], lines: [] }, complete: false })
    expect(overlay.querySelector('[data-map-empty]')).not.toBeNull()
    expect(overlay.querySelector('[data-map-complete]')).toBeNull()
    expect(overlay.hidden).toBe(false)
    expect(document.activeElement).toBe(close)
  })

  it('destroy() removes the element, scroll lock and listeners; show() becomes a no-op', () => {
    const overlay = mount({ map: mapPayload() })
    overlay.show()
    expect(document.body.classList.contains('has-overlay')).toBe(true)

    overlay.destroy()
    expect(document.body.contains(overlay)).toBe(false)
    expect(document.body.classList.contains('has-overlay')).toBe(false)

    // Listeners are gone: Escape neither throws nor reopens anything.
    expect(() => press('Escape')).not.toThrow()
    overlay.show()
    expect(overlay.hidden).toBe(true)
    expect(() => overlay.destroy()).not.toThrow()
  })

  it('falls back to the stop number when a point has no label', () => {
    const overlay = mount({
      map: mapPayload({
        points: [{ question_id: 'c1', main_question_id: 'm1', x: 10, y: 10, label: null, sort_order: 4 }],
        lines: [],
      }),
    })
    overlay.show()
    expect(overlay.querySelector('.map-point__label').textContent).toBe('Stop 4')
    expect(overlay.querySelector('.map-legend__name').textContent).toBe('Stop 4')
  })

  it('opens with focus moved into the dialog from a real button trigger', () => {
    const opener = createButton({ label: 'See map' })
    document.body.append(opener)
    opener.focus()
    const overlay = mount({ map: mapPayload() })
    opener.addEventListener('click', () => overlay.show())
    opener.click()
    expect(overlay.hidden).toBe(false)
    expect(overlay.sheet.contains(document.activeElement)).toBe(true)
    press('Escape')
    expect(document.activeElement).toBe(opener)
  })
})
