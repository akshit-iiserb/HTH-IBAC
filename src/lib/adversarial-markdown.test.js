// @vitest-environment happy-dom
// Adversarial (verify/v3): organizer markdown must never produce executable
// markup. renderMarkdown builds DOM text nodes only (markdown.js header);
// each case asserts on the SERIALIZED/mounted DOM, not just textContent.
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from './markdown.js'

function mount(source) {
  const container = document.createElement('div')
  container.append(renderMarkdown(source))
  document.body.append(container)
  return container
}

function expectNoExecutable(container) {
  for (const sel of ['script', 'img', 'svg', 'iframe', 'object', 'embed', 'form', 'video', 'audio', 'math', 'style', 'link', 'base']) {
    expect(container.querySelector(sel), `no <${sel}> element`).toBeNull()
  }
  expect(container.querySelector('[onerror]')).toBeNull()
  expect(container.querySelector('[onload]')).toBeNull()
  expect(container.querySelector('[onclick]')).toBeNull()
  expect(container.querySelector('[onbegin]')).toBeNull()
  expect(container.querySelector('[onfocus]')).toBeNull()
  // Every anchor that survived must carry a safe scheme.
  for (const a of container.querySelectorAll('a')) {
    const href = a.getAttribute('href') ?? ''
    expect(/^(https?:\/\/|mailto:|\/|#)/i.test(href), `safe href, got ${JSON.stringify(href)}`).toBe(true)
    expect(href.toLowerCase()).not.toContain('javascript:')
    expect(href.toLowerCase()).not.toContain('data:text/html')
  }
}

describe('v3 hostile markdown: raw HTML injection attempts', () => {
  it('<script> renders as inert text', () => {
    const c = mount('<script>alert(1)</script>')
    expectNoExecutable(c)
    expect(c.textContent).toContain('<script>alert(1)</script>')
    expect(c.innerHTML).not.toContain('<script>')
  })

  it('<img onerror> renders as inert text', () => {
    const c = mount('<img src=x onerror="alert(1)">')
    expectNoExecutable(c)
    expect(c.innerHTML).not.toContain('<img')
  })

  it('<svg><animate onbegin> renders as inert text', () => {
    const c = mount('<svg><animate onbegin=alert(1) attributeName=x dur=1s></animate></svg>')
    expectNoExecutable(c)
  })

  it('raw HTML table renders as inert text', () => {
    const c = mount('<table><tr><td onclick="alert(1)">cell</td></tr></table>')
    expectNoExecutable(c)
    expect(c.querySelector('table')).toBeNull()
    expect(c.textContent).toContain('cell')
  })

  it('heading line with HTML stays text inside one h2', () => {
    const c = mount('# <img src=x onerror=alert(1)> Title')
    expectNoExecutable(c)
    expect(c.querySelectorAll('h2')).toHaveLength(1)
  })

  it('list item with <iframe src=javascript:...> stays text', () => {
    const c = mount('- <iframe src="javascript:alert(1)"></iframe>')
    expectNoExecutable(c)
    expect(c.querySelectorAll('li')).toHaveLength(1)
  })

  it('blockquote with <object> stays text', () => {
    const c = mount('> <object data="x" onerror="alert(1)">after')
    expectNoExecutable(c)
    expect(c.querySelector('blockquote')).not.toBeNull()
  })

  it('code span containing markup stays literal inside <code>', () => {
    const c = mount('`<script>alert(1)</script>` and `<img onerror=x>`')
    expectNoExecutable(c)
    const codes = c.querySelectorAll('code')
    expect(codes).toHaveLength(2)
    expect(codes[0].textContent).toBe('<script>alert(1)</script>')
  })

  it('unbalanced code fence with markup does not throw and injects nothing', () => {
    const c = mount('```\n<script>alert(1)</script>\n**never closed')
    expectNoExecutable(c)
    expect(c.innerHTML).not.toContain('<script>')
  })

  it('unclosed strong/em/link soup does not throw and injects nothing', () => {
    const c = mount('**bold <script>x</script> *em [link](javascript:alert(1)')
    expectNoExecutable(c)
  })
})

describe('v3 hostile markdown: link protocol smuggling', () => {
  const attacks = [
    '[click](javascript:alert(1))',
    '[click](JaVaScRiPt:alert(1))',
    '[click](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
    '[click](vbscript:msgbox(1))',
    '[click](java\tscript:alert(1))',
    '[click]( javascript:alert(1))',
    '[click](java%0ascript:alert(1))',
    '[click](https:javascript:alert(1))',
  ]
  for (const src of attacks) {
    it(`no anchor for ${src.slice(0, 44)}`, () => {
      const c = mount(src)
      expectNoExecutable(c)
      expect(c.querySelector('a')).toBeNull()
      expect(c.textContent).toContain('click')
    })
  }

  it('quote-breakout in an https URL cannot add an onclick attribute', () => {
    const c = mount('[x](https://example.com"onclick="alert(1))')
    expectNoExecutable(c)
    const a = c.querySelector('a')
    expect(a).not.toBeNull()
    expect(a.getAttribute('onclick')).toBeNull()
    expect(a.hasAttribute('onclick')).toBe(false)
  })

  it('markup inside an https URL creates no extra elements', () => {
    const c = mount('[x](https://example.com/<script>alert(1)</script>)')
    expectNoExecutable(c)
    expect(c.querySelector('a script')).toBeNull()
  })

  it('HTML inside link text stays literal text of the anchor', () => {
    const c = mount('[<b>bold</b>](/safe)')
    expectNoExecutable(c)
    const a = c.querySelector('a')
    expect(a).not.toBeNull()
    expect(a.textContent).toBe('<b>bold</b>')
    expect(a.querySelector('b')).toBeNull()
  })

  it('legitimate safe links still work (https, HTTPS, mailto, fragment, root path)', () => {
    for (const href of ['https://example.com/x', 'HTTPS://EXAMPLE.COM', 'mailto:a@b.example', '#frag', '/section/1']) {
      const c = mount(`[go](${href})`)
      const a = c.querySelector('a')
      expect(a, href).not.toBeNull()
      expect(a.textContent).toBe('go')
    }
  })

  it('a huge markdown blob renders without throwing and without markup', () => {
    const blob = ('<script>alert(1)</script> '.repeat(2000)) + '**x** '.repeat(2000)
    const c = mount(blob)
    expectNoExecutable(c)
    expect(c.textContent.length).toBeGreaterThan(1000)
  })
})
