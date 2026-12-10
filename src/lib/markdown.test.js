// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from './markdown.js'

function mount(source) {
  const container = document.createElement('div')
  container.append(renderMarkdown(source))
  return container
}

describe('renderMarkdown', () => {
  it('splits paragraphs and keeps single line breaks', () => {
    const container = mount('First line\nsecond line.\n\nNext paragraph.')
    const paragraphs = container.querySelectorAll('p')
    expect(paragraphs).toHaveLength(2)
    expect(paragraphs[0].querySelectorAll('br')).toHaveLength(1)
    expect(paragraphs[1].textContent).toBe('Next paragraph.')
  })

  it('renders strong, emphasis, code and safe links as DOM nodes', () => {
    const container = mount('A **bold** word, an *italic* one, `code` and [a link](/section/1).')
    expect(container.querySelector('strong').textContent).toBe('bold')
    expect(container.querySelector('em').textContent).toBe('italic')
    expect(container.querySelector('code').textContent).toBe('code')
    expect(container.querySelector('a').getAttribute('href')).toBe('/section/1')
  })

  it('drops unsafe link protocols but keeps their text', () => {
    const container = mount('[click me](javascript:alert(1))')
    expect(container.querySelector('a')).toBeNull()
    expect(container.textContent).toBe('click me')
  })

  it('never interprets content as HTML', () => {
    const container = mount('<img src=x onerror="alert(1)"> **safe**')
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">')
    expect(container.querySelector('strong').textContent).toBe('safe')
  })

  it('renders headings, lists and blockquotes', () => {
    const container = mount('# Title\n\n- one\n- two\n\n> quoted')
    expect(container.querySelector('h2').textContent).toBe('Title')
    expect(container.querySelectorAll('li')).toHaveLength(2)
    expect(container.querySelector('blockquote').textContent).toBe('quoted')
  })

  it('returns an empty fragment for missing content', () => {
    expect(mount(null).childNodes).toHaveLength(0)
    expect(mount('   ').childNodes).toHaveLength(0)
  })
})
