// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createBadge,
  createButton,
  createDialog,
  createIcon,
  createInput,
  createPanel,
  createSiteFooter,
  createSiteHeader,
  createSkeleton,
  createTable,
  createThemeButton,
  setFieldError,
  showToast,
} from './index.js'

const cleanups = []

function mount(element) {
  document.body.append(element)
  cleanups.push(() => element.remove())
  return element
}

function keydown(key, { shiftKey = false } = {}) {
  document.dispatchEvent(new window.KeyboardEvent('keydown', {
    key,
    shiftKey,
    bubbles: true,
    cancelable: true,
  }))
}

beforeEach(() => {
  document.body.innerHTML = ''
  window.localStorage.clear()
  document.documentElement.dataset.theme = 'heavens'
})

afterEach(() => {
  vi.useRealTimers()
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.innerHTML = ''
})

describe('button', () => {
  it('renders variants as buttons with size classes', () => {
    const primary = mount(createButton({ label: 'Enter', variant: 'primary' }))
    expect(primary.tagName).toBe('BUTTON')
    expect(primary.classList.contains('btn-primary')).toBe(true)
    expect(primary.textContent).toBe('Enter')
    expect(primary.getAttribute('type')).toBe('button')

    const nav = createButton({ label: 'Register', variant: 'secondary', size: 'nav' })
    expect(nav.classList.contains('btn-secondary')).toBe(true)
    expect(nav.classList.contains('btn-nav')).toBe(true)

    const hero = createButton({ label: 'See the night', variant: 'ghost', size: 'hero', icon: 'play' })
    expect(hero.classList.contains('btn-ghost')).toBe(true)
    expect(hero.classList.contains('btn-hero')).toBe(true)
    expect(hero.querySelector('svg')).not.toBeNull()

    const destructive = createButton({ label: 'Reset', variant: 'destructive' })
    expect(destructive.classList.contains('btn-destructive')).toBe(true)
  })

  it('renders as a link when href is given', () => {
    const link = createButton({ label: 'Register', href: '/register' })
    expect(link.tagName).toBe('A')
    expect(link.getAttribute('href')).toBe('/register')
    expect(link.classList.contains('btn-primary')).toBe(true)
  })

  it('disables buttons and wires clicks', () => {
    const onClick = vi.fn()
    const button = mount(createButton({ label: 'Enter', disabled: true, onClick }))
    expect(button.disabled).toBe(true)
    button.click()
    expect(onClick).not.toHaveBeenCalled()

    const enabled = mount(createButton({ label: 'Go', onClick }))
    enabled.click()
    expect(onClick).toHaveBeenCalledOnce()
  })
})

describe('icon', () => {
  it('creates the core icons and rejects unknown names', () => {
    for (const name of ['arrow-right', 'play', 'check', 'lock', 'x', 'menu', 'theme', 'chevron-down', 'star', 'external']) {
      const svg = createIcon(name)
      expect(svg.tagName.toLowerCase()).toBe('svg')
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24')
      expect(svg.querySelectorAll('*').length).toBeGreaterThan(0)
    }
    expect(createIcon('close')).not.toBeNull()
    expect(() => createIcon('bogus-icon')).toThrow()
  })
})

describe('input', () => {
  it('wires label, hint and error through aria-describedby', () => {
    const field = mount(createInput({
      label: 'Team name',
      hint: 'Shown in the hunt',
      placeholder: 'e.g. Starfarers',
    }))
    const input = field.input
    expect(input).not.toBeUndefined()
    expect(field.querySelector('label')?.getAttribute('for')).toBe(input.id)
    expect(input.getAttribute('aria-describedby')).toContain(field.hintElement.id)
    expect(input.hasAttribute('aria-invalid')).toBe(false)

    setFieldError(field, 'That name is taken')
    expect(input.getAttribute('aria-describedby')).toContain(field.errorElement.id)
    expect(input.getAttribute('aria-describedby')).toContain(field.hintElement.id)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(field.classList.contains('is-error')).toBe(true)
    expect(field.errorElement.textContent).toBe('That name is taken')
    expect(field.errorElement.hidden).toBe(false)

    setFieldError(field, '')
    expect(input.hasAttribute('aria-invalid')).toBe(false)
    expect(field.classList.contains('is-error')).toBe(false)
    expect(field.errorElement.hidden).toBe(true)
    expect(input.getAttribute('aria-describedby')).toContain(field.hintElement.id)
  })

  it('accepts the input element in setFieldError', () => {
    const field = mount(createInput({ label: 'Password', type: 'password' }))
    setFieldError(field.input, 'Too short')
    expect(field.input.getAttribute('aria-invalid')).toBe('true')
    expect(field.errorElement.textContent).toBe('Too short')
  })
})

describe('panel, badge, skeleton, table', () => {
  it('renders a panel with eyebrow and title', () => {
    const panel = createPanel({ eyebrow: 'Observe', title: 'Look up', children: 'Body copy' })
    expect(panel.classList.contains('hth-panel')).toBe(true)
    expect(panel.querySelector('.hth-panel__eyebrow')?.textContent).toBe('Observe')
    expect(panel.querySelector('.hth-panel__title')?.textContent).toBe('Look up')
    expect(panel.textContent).toContain('Body copy')
  })

  it('renders badge statuses with icon and text', () => {
    const solved = createBadge({ status: 'solved', label: 'Solved' })
    expect(solved.classList.contains('hth-badge--solved')).toBe(true)
    expect(solved.querySelector('svg')).not.toBeNull()
    expect(solved.textContent).toContain('Solved')

    const locked = createBadge({ status: 'locked' })
    expect(locked.classList.contains('hth-badge--locked')).toBe(true)
    expect(locked.textContent).toContain('Locked')

    const failed = createBadge({ tone: 'danger', label: 'Failed' })
    expect(failed.classList.contains('hth-badge--failed')).toBe(true)
  })

  it('renders skeleton blocks with lines', () => {
    const skeleton = createSkeleton({ lines: 2, count: 2 })
    expect(skeleton.querySelectorAll('.hth-skeleton')).toHaveLength(2)
    expect(skeleton.querySelectorAll('.hth-skeleton__line')).toHaveLength(4)
  })

  it('renders a table with labelled cells and custom rendering', () => {
    const table = mount(createTable({
      caption: 'Teams',
      columns: [
        { key: 'name', label: 'Team' },
        { key: 'points', label: 'Points', render: (row) => `${row.points} pts` },
      ],
      rows: [{ name: 'Starfarers', points: 120 }],
    }))
    expect(table.querySelector('caption')?.textContent).toBe('Teams')
    const cells = table.querySelectorAll('.hth-table__cell')
    expect(cells[0].dataset.label).toBe('Team')
    expect(cells[1].textContent).toBe('120 pts')
    expect(table.querySelectorAll('.hth-table__head')).toHaveLength(2)
  })

  it('renders an empty table state', () => {
    const table = createTable({ columns: [{ key: 'name', label: 'Team' }], rows: [] })
    expect(table.querySelector('.hth-table__empty')?.textContent).toContain('Nothing here yet')
  })
})

describe('theme button', () => {
  it('cycles themes, persists and updates its label', () => {
    const button = mount(createThemeButton())
    expect(button.getAttribute('aria-label')).toContain('Event Horizon')

    button.click()
    expect(document.documentElement.dataset.theme).toBe('midnight')
    expect(window.localStorage.getItem('hth-theme')).toBe('midnight')
    expect(button.getAttribute('aria-label')).toContain('Midnight (mono)')

    button.click()
    expect(document.documentElement.dataset.theme).toBe('nebula')
    expect(button.getAttribute('aria-label')).toContain('Nebula')

    button.click()
    expect(document.documentElement.dataset.theme).toBe('heavens')
    expect(button.getAttribute('aria-label')).toContain('Event Horizon')
  })
})

describe('dialog', () => {
  it('traps focus, closes on Escape and restores focus', () => {
    const opener = mount(createButton({ label: 'Open' }))
    opener.focus()

    const insideButton = createButton({ label: 'Inside', variant: 'secondary' })
    const dialog = mount(createDialog({ title: 'Confirm', children: insideButton }))
    expect(dialog.isOpen()).toBe(false)
    expect(dialog.hidden).toBe(true)

    dialog.show()
    expect(dialog.isOpen()).toBe(true)
    expect(dialog.hidden).toBe(false)
    expect(dialog.panel.contains(document.activeElement)).toBe(true)

    // Tab wraps from the last focusable element back to the first.
    const focusables = dialog.panel.querySelectorAll('button:not([disabled])')
    focusables[focusables.length - 1].focus()
    keydown('Tab')
    expect(document.activeElement).toBe(focusables[0])

    keydown('Escape')
    expect(dialog.isOpen()).toBe(false)
    expect(dialog.hidden).toBe(true)
    expect(document.activeElement).toBe(opener)
  })

  it('ignores focusables in hidden subtrees when trapping (T24)', () => {
    const visibleButton = createButton({ label: 'Visible', variant: 'secondary' })
    const hiddenWrap = document.createElement('div')
    hiddenWrap.hidden = true
    hiddenWrap.append(createButton({ label: 'Hidden', variant: 'secondary' }))
    const wrap = document.createElement('div')
    wrap.append(visibleButton, hiddenWrap)
    const dialog = mount(createDialog({ title: 'Confirm', children: wrap }))
    dialog.show()
    // The hidden button is never the trap's last element: Tab from the
    // visible last control wraps to the first focusable instead.
    visibleButton.focus()
    keydown('Tab')
    expect(dialog.panel.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).toBe(dialog.closeButton)
    dialog.hide()
  })

  it('closes via its close button and calls onClose', () => {
    const onClose = vi.fn()
    const dialog = mount(createDialog({ title: 'Note', onClose }))
    dialog.show()
    dialog.closeButton.click()
    expect(onClose).toHaveBeenCalledOnce()
    expect(dialog.isOpen()).toBe(false)
  })
})

describe('toast', () => {
  it('auto-dismisses after 4 seconds', () => {
    vi.useFakeTimers()
    const toast = showToast('Answer saved')
    expect(toast.classList.contains('hth-toast--info')).toBe(true)
    expect(document.body.contains(toast)).toBe(true)

    vi.advanceTimersByTime(3999)
    expect(document.body.contains(toast)).toBe(true)

    vi.advanceTimersByTime(1)
    expect(document.body.contains(toast)).toBe(false)
  })

  it('renders the error tone and dismisses manually', () => {
    vi.useFakeTimers()
    const toast = showToast('Something failed', { tone: 'error' })
    expect(toast.classList.contains('hth-toast--error')).toBe(true)
    expect(toast.getAttribute('role')).toBe('alert')
    toast.dismiss()
    expect(document.body.contains(toast)).toBe(false)
  })
})

describe('contestant header', () => {
  function renderHeader() {
    const header = mount(createSiteHeader({
      navLinks: [
        { label: 'About', href: '#about' },
        { label: 'Programme', href: '#programme' },
      ],
      teamName: 'Starfarers',
      action: { label: 'Register', href: '#register' },
    }))
    cleanups.push(() => header.destroy())
    return header
  }

  it('renders brand, nav links, team name and primary action', () => {
    const header = renderHeader()
    expect(header.querySelector('.mark-frame img')?.getAttribute('alt')).toBe('')
    expect(header.querySelector('.site-brand__word')?.textContent).toBe('Hunting the Heavens')
    const links = [...header.querySelectorAll('.nav-links a')].map((a) => a.textContent)
    expect(links).toEqual(['About', 'Programme'])
    expect(header.teamNameSlot.textContent).toBe('Starfarers')
    expect(header.actionButton.textContent).toContain('Register')
    expect(header.actionButton.classList.contains('btn-primary')).toBe(true)
  })

  it('shows a labelled Map button, not an icon-only one, and opens via onMap', () => {
    const onMap = vi.fn()
    const header = mount(createSiteHeader({ showMap: true, onMap }))
    cleanups.push(() => header.destroy())

    // Visible wording beside the icon, so the map is findable at a glance.
    expect(header.mapButton.textContent).toMatch(/\bMap\b/)
    expect(header.mapButton.getAttribute('aria-label')).toBe('Open campus map')
    expect(header.mapButton.classList.contains('site-header__map-btn')).toBe(true)
    expect(header.mapButton.classList.contains('btn-secondary')).toBe(true)
    expect(header.mapButton.classList.contains('icon-btn')).toBe(false)
    expect(header.mapSlot.hidden).toBe(false)

    header.mapButton.click()
    expect(onMap).toHaveBeenCalledTimes(1)
  })

  it('keeps the map slot hidden by default', () => {
    const header = renderHeader()
    expect(header.mapSlot.hidden).toBe(true)
  })

  it('theme button cycles and updates its label', () => {
    const header = renderHeader()
    header.themeButton.click()
    expect(document.documentElement.dataset.theme).toBe('midnight')
    expect(header.themeButton.getAttribute('aria-label')).toContain('Midnight (mono)')
    expect(window.localStorage.getItem('hth-theme')).toBe('midnight')
  })

  it('toggles the mobile menu with aria-expanded and Escape closes it', () => {
    const header = renderHeader()
    expect(header.menuButton.getAttribute('aria-expanded')).toBe('false')
    expect(header.menu.hidden).toBe(true)

    header.menuButton.click()
    expect(header.menuButton.getAttribute('aria-expanded')).toBe('true')
    expect(header.menu.hidden).toBe(false)

    keydown('Escape')
    expect(header.menuButton.getAttribute('aria-expanded')).toBe('false')
    expect(header.menu.hidden).toBe(true)
    expect(document.activeElement).toBe(header.menuButton)
  })
})

describe('site footer', () => {
  it('renders the brand block and link columns', () => {
    const footer = mount(createSiteFooter())
    expect(footer.querySelector('.footer-brand img')).not.toBeNull()
    expect(footer.querySelector('.footer-brand p')?.textContent).toContain('Hunting the Heavens by IBAC.')
    const headings = [...footer.querySelectorAll('.footer-head')].map((h) => h.textContent)
    expect(headings).toEqual(['Explore', 'The club'])
    expect(footer.textContent).toContain('All rights reserved.')
  })
})
