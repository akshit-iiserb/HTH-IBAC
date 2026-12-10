/**
 * Table shell: desktop mono table with a sticky uppercase header and
 * surface-2 row hover; below 768px rows stack into labelled cards
 * (each cell carries its column label in data-label).
 */

function normalizeColumns(columns) {
  return (columns || []).map((column, index) => {
    if (typeof column === 'string') {
      return { key: column, label: column, index }
    }
    return {
      key: column.key ?? column.id ?? String(index),
      label: column.label ?? column.title ?? String(column.key ?? index),
      render: column.render,
      className: column.className || '',
    }
  })
}

function appendCellContent(cell, content) {
  if (content == null) return
  if (content instanceof Node) cell.append(content)
  else cell.textContent = String(content)
}

export function createTable({
  caption,
  columns = [],
  rows = [],
  className = '',
  emptyText = 'Nothing here yet.',
} = {}) {
  const cols = normalizeColumns(columns)

  const wrap = document.createElement('div')
  wrap.setAttribute('class', `hth-table-wrap${className ? ` ${className}` : ''}`)

  const table = document.createElement('table')
  table.setAttribute('class', 'hth-table')
  wrap.append(table)
  wrap.table = table

  if (caption) {
    const captionElement = document.createElement('caption')
    captionElement.setAttribute('class', 'hth-table__caption')
    captionElement.textContent = String(caption)
    table.append(captionElement)
  }

  const thead = document.createElement('thead')
  const headRow = document.createElement('tr')
  for (const column of cols) {
    const th = document.createElement('th')
    th.setAttribute('scope', 'col')
    th.setAttribute('class', `hth-table__head${column.className ? ` ${column.className}` : ''}`)
    th.textContent = column.label
    headRow.append(th)
  }
  thead.append(headRow)
  table.append(thead)

  const tbody = document.createElement('tbody')
  if (!rows || !rows.length) {
    const row = document.createElement('tr')
    const cell = document.createElement('td')
    cell.setAttribute('class', 'hth-table__empty')
    cell.setAttribute('colspan', String(Math.max(cols.length, 1)))
    cell.dataset.label = ''
    cell.textContent = emptyText
    row.append(cell)
    tbody.append(row)
  } else {
    for (const [rowIndex, row] of rows.entries()) {
      const tr = document.createElement('tr')
      tr.setAttribute('class', 'hth-table__row')
      for (const [colIndex, column] of cols.entries()) {
        const td = document.createElement('td')
        td.setAttribute('class', `hth-table__cell${column.className ? ` ${column.className}` : ''}`)
        td.dataset.label = column.label
        let value
        if (typeof column.render === 'function') value = column.render(row, rowIndex)
        else if (Array.isArray(row)) value = row[colIndex]
        else value = row ? row[column.key] : undefined
        appendCellContent(td, value)
        tr.append(td)
      }
      tbody.append(tr)
    }
  }
  table.append(tbody)

  return wrap
}

export const createTableShell = createTable
