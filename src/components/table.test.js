// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { createTable } from './table.js'

describe('createTable', () => {
  it('renders headers and rows with stacked-card labels', () => {
    const table = createTable({
      caption: 'Teams',
      columns: [
        { key: 'team', label: 'Team' },
        { key: 'points', label: 'Points' },
      ],
      rows: [
        { team: 'Alpha', points: 10 },
        { team: 'Beta', points: 20 },
      ],
    })
    expect(table.querySelectorAll('thead th')).toHaveLength(2)
    expect(table.querySelector('caption').textContent).toBe('Teams')
    const cells = table.querySelectorAll('tbody td')
    expect(cells).toHaveLength(4)
    expect(cells[0].dataset.label).toBe('Team')
    expect(cells[1].dataset.label).toBe('Points')
    expect(cells[3].textContent).toBe('20')
  })

  it('supports custom cell renderers', () => {
    const table = createTable({
      columns: [{ key: 'team', label: 'Team', render: (row) => `# ${row.team}` }],
      rows: [{ team: 'Alpha' }],
    })
    expect(table.querySelector('tbody td').textContent).toBe('# Alpha')
  })

  it('renders an empty state row spanning all columns', () => {
    const table = createTable({
      columns: [
        { key: 'team', label: 'Team' },
        { key: 'points', label: 'Points' },
      ],
      rows: [],
      empty: 'No teams yet.',
    })
    const cell = table.querySelector('.table__empty td')
    expect(cell.colSpan).toBe(2)
    expect(cell.textContent).toBe('No teams yet.')
  })

  it('requires at least one column', () => {
    expect(() => createTable({ columns: [] })).toThrow(/column/)
  })
})
