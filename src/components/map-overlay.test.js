// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMapOverlay } from './map-overlay.js'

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

function mount(options = {}) {
  const overlay = createMapOverlay(options)
  document.body.append(overlay)
  return overlay
}

function press(target, key, { shiftKey = false } = {}) {
  const event = new KeyboardEvent('keydown', {
    key,
    shiftKey,
    bubbles: true,
    cancelable: true,
  })
  target.dispatchEvent(event)
  return event
}

let trigger

beforeEach(() => {
  document.body.replaceChildren()
  document.body.classList.remove('has-overlay')
  trigger = document.createElement('button')
  trigger.textContent = 'Open map'
  document.body.append(trigger)
  trigger.focus()
})

afterEach(() => {
  document.body.classList.remove('has-overlay')
})

describe('createMapOverlay', () => {
  it('is a hidden modal dialog with a labelled title and a text summary', () => {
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
    expect(overlay.querySelector('.map-overlay__title').textContent).toBe('Campus map')
    expect(overlay.querySelector('.map-overlay__summary').textContent).toBe(
      '3 locations revealed.',
    )
    expect(sheet.getAttribute('aria-describedby')).toBe(
      overlay.querySelector('.map-overlay__summary').id,
    )
    expect(document.body.classList.contains('has-overlay')).toBe(true)
  })

  it('traps focus, closes on Escape and restores focus to the trigger', () => {
    const onClose = vi.fn()
    const overlay = mount({ map: mapPayload(), onClose })
    overlay.show()

    const close = overlay.querySelector('.map-overlay__close')
    expect(document.activeElement).toBe(close)

    press(close, 'Escape')

    expect(overlay.hidden).toBe(true)
    expect(document.body.classList.contains('has-overlay')).toBe(false)
    expect(document.activeElement).toBe(trigger)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('wraps Tab and Shift+Tab between the overlay actions', () => {
    const overlay = mount({ map: { points: [], lines: [] } })
    overlay.show()
    const buttons = [...overlay.querySelectorAll('button')]
    expect(buttons).toHaveLength(2)

    buttons[0].focus()
    const back = press(buttons[0], 'Tab', { shiftKey: true })
    expect(back.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(buttons[1])

    const forward = press(buttons[1], 'Tab')
    expect(forward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(buttons[0])
  })

  it('keeps Tab on the only action when the map has points', () => {
    const overlay = mount({ map: mapPayload() })
    overlay.show()
    const close = overlay.querySelector('.map-overlay__close')

    const event = press(close, 'Tab')

    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(close)
  })

  it('renders only the revealed points and the ordered constellation lines', () => {
    const overlay = mount({ map: mapPayload() })
    overlay.show()

    expect(overlay.querySelectorAll('.map-point')).toHaveLength(3)

    const svg = overlay.querySelector('.map-frame__lines')
    expect(svg.getAttribute('viewBox')).toBe('0 0 1600 1000')
    expect(svg.getAttribute('aria-hidden')).toBe('true')

    const drawn = overlay.querySelectorAll('.map-line--over')
    expect(drawn).toHaveLength(1)
    expect(drawn[0].getAttribute('d')).toBe('M 288 250 L 384 340')
    expect(drawn[0].dataset.mainQuestionId).toBe('m1')
    expect(overlay.querySelectorAll('.map-line--under')).toHaveLength(1)

    const first = overlay.querySelector('.map-point')
    expect(first.style.left).toBe('18%')
    expect(first.style.top).toBe('25%')
    expect(first.querySelector('.map-point__label').textContent).toBe('Library')
    expect(first.querySelector('.map-point__dot')).not.toBeNull()
  })

  it('draws nothing extra when only one point is revealed', () => {
    const overlay = mount({
      map: mapPayload({
        points: [{ question_id: 'c1', main_question_id: 'm1', x: 18, y: 25, label: 'Library' }],
        lines: [],
      }),
    })
    overlay.show()

    expect(overlay.querySelectorAll('.map-point')).toHaveLength(1)
    expect(overlay.querySelectorAll('.map-line')).toHaveLength(0)
  })

  it('lists the revealed places in the legend, grouped by constellation', () => {
    const overlay = mount({ map: mapPayload() })
    overlay.show()

    const groups = overlay.querySelectorAll('.map-legend__group')
    expect(groups).toHaveLength(2)
    expect(groups[0].querySelector('.map-legend__group-title').textContent).toBe('The Hunter')
    expect(groups[1].querySelector('.map-legend__group-title').textContent).toBe(
      'Constellation 2',
    )
    expect(
      [...overlay.querySelectorAll('.map-legend__name')].map((name) => name.textContent),
    ).toEqual(['Library', 'Student Union', 'Chapel'])
    expect(overlay.querySelector('.map-legend__index').textContent).toBe('01')
  })

  it('renders the empty state when no point is revealed', () => {
    const overlay = mount({ map: { image_url: null, points: [], lines: [] } })
    overlay.show()

    expect(overlay.querySelector('.map-overlay__empty')).not.toBeNull()
    expect(overlay.textContent).toContain('No constellations traced yet')
    expect(overlay.querySelector('.map-frame')).toBeNull()
    expect(overlay.querySelectorAll('.map-point')).toHaveLength(0)
    expect(overlay.querySelector('.map-overlay__summary').textContent).toBe(
      'No locations revealed yet.',
    )
  })

  it('marks the complete state', () => {
    const overlay = mount({ map: mapPayload(), complete: true })
    overlay.show()

    expect(overlay.querySelector('.map-overlay--complete')).not.toBeNull()
    expect(overlay.querySelector('.map-legend .badge').textContent).toContain('Complete')
    expect(overlay.querySelector('.map-overlay__summary').textContent).toBe(
      'Every constellation is traced.',
    )
  })

  it('closes from the backdrop', () => {
    const overlay = mount({ map: mapPayload() })
    overlay.show()

    overlay.querySelector('.map-overlay__backdrop').click()

    expect(overlay.hidden).toBe(true)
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
  })
})
