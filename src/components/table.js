import { appendChildren } from './dom.js'

/**
 * Data table shell. Below `md` the CSS turns each row into a stacked card
 * using each cell's `data-label`.
 * @param {object} options
 * @param {string} [options.caption] visually hidden table caption
 * @param {Array<{ key: string, label: string, render?: (row: object, index: number) => Node|string }>} options.columns
 * @param {Array<object>} [options.rows]
 * @param {string} [options.empty] empty-state message
 * @returns {HTMLDivElement}
 */
export function createTable({ caption, columns = [], rows = [], empty = 'Nothing here yet' } = {}) {
  if (columns.length === 0) throw new Error('createTable: at least one column is required')

  const shell = document.createElement('div')
  shell.className = 'table-shell'

  const table = document.createElement('table')
  table.className = 'table'

  if (caption) {
    const captionEl = document.createElement('caption')
    captionEl.className = 'visually-hidden'
    captionEl.textContent = caption
    table.append(captionEl)
  }

  const thead = document.createElement('thead')
  const headRow = document.createElement('tr')
  for (const column of columns) {
    const th = document.createElement('th')
    th.scope = 'col'
    th.textContent = column.label ?? column.key
    headRow.append(th)
  }
  thead.append(headRow)

  const tbody = document.createElement('tbody')
  if (rows.length === 0) {
    const tr = document.createElement('tr')
    tr.className = 'table__empty'
    const td = document.createElement('td')
    td.colSpan = columns.length
    td.textContent = empty
    tr.append(td)
    tbody.append(tr)
  } else {
    rows.forEach((row, index) => {
      const tr = document.createElement('tr')
      for (const column of columns) {
        const td = document.createElement('td')
        td.dataset.label = column.label ?? column.key
        const value = column.render ? column.render(row, index) : row[column.key]
        appendChildren(td, value ?? '')
        tr.append(td)
      }
      tbody.append(tr)
    })
  }

  table.append(thead, tbody)
  shell.append(table)
  return shell
}
