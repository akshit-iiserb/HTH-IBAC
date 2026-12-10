// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { createBadge } from './badge.js'
import { createButton } from './button.js'
import { createInput } from './input.js'
import { createPanel } from './panel.js'
import { createSkeleton } from './skeleton.js'

describe('createButton', () => {
  it('renders a variant class, label and click handler', () => {
    const onClick = vi.fn()
    const button = createButton({ label: 'Enter', variant: 'primary', onClick })
    expect(button.tagName).toBe('BUTTON')
    expect(button.classList.contains('btn--primary')).toBe(true)
    expect(button.textContent).toBe('Enter')
    button.click()
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('requires an accessible name', () => {
    expect(() => createButton({ icon: 'close' })).toThrow(/ariaLabel/)
  })

  it('marks icon-only buttons', () => {
    const button = createButton({ icon: 'close', ariaLabel: 'Close' })
    expect(button.classList.contains('btn--icon')).toBe(true)
    expect(button.getAttribute('aria-label')).toBe('Close')
    expect(button.querySelector('svg')).not.toBeNull()
  })
})

describe('createInput', () => {
  it('associates a visible label with the input', () => {
    const field = createInput({ label: 'Username' })
    const label = field.querySelector('label')
    const input = field.querySelector('input')
    expect(label.textContent).toBe('Username')
    expect(label.htmlFor).toBe(input.id)
    expect(field.input).toBe(input)
  })

  it('wires hint and error text through aria-describedby', () => {
    const field = createInput({ label: 'Password', hint: 'At least 8 characters', error: 'Too short' })
    const input = field.input
    expect(input.getAttribute('aria-invalid')).toBe('true')
    const ids = input.getAttribute('aria-describedby').split(' ')
    expect(ids).toHaveLength(2)
    for (const id of ids) expect(field.querySelector(`#${id}`)).not.toBeNull()
  })

  it('requires a label', () => {
    expect(() => createInput({})).toThrow(/label/)
  })
})

describe('createBadge', () => {
  it('renders status text and a status class', () => {
    const badge = createBadge({ label: 'Solved', status: 'solved' })
    expect(badge.textContent).toBe('Solved')
    expect(badge.classList.contains('badge--solved')).toBe(true)
  })

  it('requires a label', () => {
    expect(() => createBadge({})).toThrow(/label/)
  })
})

describe('createPanel', () => {
  it('renders a labelled section with body and actions', () => {
    const panel = createPanel({ title: 'Team access', children: ['Body copy'], actions: ['Action'] })
    expect(panel.tagName).toBe('SECTION')
    expect(panel.getAttribute('aria-labelledby')).toBe(panel.querySelector('h2').id)
    expect(panel.textContent).toContain('Body copy')
    expect(panel.textContent).toContain('Action')
  })
})

describe('createSkeleton', () => {
  it('renders lines with a status role and label', () => {
    const skeleton = createSkeleton({ lines: 3, label: 'Acquiring signal' })
    expect(skeleton.getAttribute('role')).toBe('status')
    expect(skeleton.getAttribute('aria-label')).toBe('Acquiring signal')
    expect(skeleton.querySelectorAll('.skeleton__line')).toHaveLength(3)
  })

  it('renders a block variant', () => {
    const skeleton = createSkeleton({ variant: 'block' })
    expect(skeleton.querySelector('.skeleton__block')).not.toBeNull()
  })
})
