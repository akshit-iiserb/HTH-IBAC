// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { createButton } from './button.js'
import { createDialog } from './dialog.js'
import { createToast } from './toast.js'

beforeEach(() => {
  document.body.replaceChildren()
})

describe('createDialog', () => {
  it('opens, is modal, closes on Escape and restores focus', () => {
    const trigger = createButton({ label: 'Open' })
    document.body.append(trigger)
    trigger.focus()

    const dialog = createDialog({ title: 'Confirm' })
    document.body.append(dialog)
    expect(dialog.hidden).toBe(true)

    dialog.show()
    expect(dialog.hidden).toBe(false)
    expect(dialog.dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.dialog.getAttribute('aria-labelledby')).toBe(dialog.querySelector('h2').id)
    expect(document.activeElement).toBe(dialog.querySelector('button'))

    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(dialog.hidden).toBe(true)
    expect(document.activeElement).toBe(trigger)
  })

  it('closes from the backdrop and the close button', () => {
    const dialog = createDialog({ title: 'Confirm' })
    document.body.append(dialog)

    dialog.show()
    dialog.querySelector('.dialog-backdrop').click()
    expect(dialog.hidden).toBe(true)

    dialog.show()
    dialog.querySelector('.dialog__head button').click()
    expect(dialog.hidden).toBe(true)
  })

  it('wraps Tab focus inside the dialog', () => {
    const dialog = createDialog({
      title: 'Confirm',
      children: [createButton({ label: 'Inner' })],
    })
    document.body.append(dialog)
    dialog.show()
    const focusables = dialog.querySelectorAll('button')
    const last = focusables[focusables.length - 1]
    last.focus()
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    dialog.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(focusables[0])
  })
})

describe('createToast', () => {
  it('renders in a polite live region and dismisses', () => {
    const toast = createToast({ message: 'Signal acquired.', timeout: 0 })
    const region = document.querySelector('.toast-region')
    expect(region.getAttribute('aria-live')).toBe('polite')
    expect(toast.textContent).toContain('Signal acquired.')
    toast.hide()
    expect(toast.isConnected).toBe(false)
  })

  it('uses alert for errors', () => {
    const toast = createToast({ message: 'Signal lost.', tone: 'error', timeout: 0 })
    expect(toast.getAttribute('role')).toBe('alert')
    toast.hide()
  })
})
