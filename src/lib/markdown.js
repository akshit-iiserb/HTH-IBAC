/**
 * Tiny, dependency-free markdown-ish renderer for content fields
 * (`intro_md`, `prompt_md`, `body_md`) authored by organizers.
 *
 * Supported: paragraphs, line breaks, headings (`#`..`######`), unordered
 * lists, blockquotes, `**strong**`, `*em*`, `` `code` `` and `[text](url)`
 * links with a safe-protocol check. Everything becomes DOM text nodes - the
 * renderer never assigns innerHTML, so content cannot inject markup.
 */

const INLINE_PATTERN = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\((?:[^()\s]|\([^)]*\))*\))/g
const SAFE_HREF = /^(https?:\/\/|mailto:|\/|#)/i

function appendInline(parent, text) {
  let lastIndex = 0
  for (const match of text.matchAll(INLINE_PATTERN)) {
    if (match.index > lastIndex) {
      parent.append(document.createTextNode(text.slice(lastIndex, match.index)))
    }
    const token = match[0]

    if (token.startsWith('**')) {
      const strong = document.createElement('strong')
      strong.textContent = token.slice(2, -2)
      parent.append(strong)
    } else if (token.startsWith('`')) {
      const code = document.createElement('code')
      code.textContent = token.slice(1, -1)
      parent.append(code)
    } else if (token.startsWith('*')) {
      const em = document.createElement('em')
      em.textContent = token.slice(1, -1)
      parent.append(em)
    } else {
      const link = token.match(/^\[([^\]]+)\]\(([\s\S]+)\)$/)
      if (link && SAFE_HREF.test(link[2])) {
        const anchor = document.createElement('a')
        anchor.textContent = link[1]
        anchor.href = link[2]
        parent.append(anchor)
      } else {
        parent.append(document.createTextNode(link ? link[1] : token))
      }
    }

    lastIndex = match.index + token.length
  }
  if (lastIndex < text.length) {
    parent.append(document.createTextNode(text.slice(lastIndex)))
  }
}

function appendParagraph(parent, lines) {
  const paragraph = document.createElement('p')
  lines.forEach((line, index) => {
    if (index) paragraph.append(document.createElement('br'))
    appendInline(paragraph, line)
  })
  parent.append(paragraph)
}

/**
 * Render content markdown into a document fragment.
 * @param {string|null|undefined} source
 * @returns {DocumentFragment}
 */
export function renderMarkdown(source) {
  const fragment = document.createDocumentFragment()
  const text = String(source ?? '')
    .replace(/\r\n?/g, '\n')
    .trim()
  if (!text) return fragment

  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n')

    const heading = lines[0].match(/^(#{1,6})\s+(.*)$/)
    if (heading && lines.length === 1) {
      // `#` renders as h2: the screen owns the single h1.
      const level = Math.min(6, Math.max(2, heading[1].length))
      const element = document.createElement(`h${level}`)
      appendInline(element, heading[2])
      fragment.append(element)
      continue
    }

    if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
      const list = document.createElement('ul')
      for (const line of lines) {
        const item = document.createElement('li')
        appendInline(item, line.replace(/^\s*[-*]\s+/, ''))
        list.append(item)
      }
      fragment.append(list)
      continue
    }

    if (lines.every((line) => /^\s*>\s?/.test(line))) {
      const quote = document.createElement('blockquote')
      appendParagraph(quote, lines.map((line) => line.replace(/^\s*>\s?/, '')))
      fragment.append(quote)
      continue
    }

    appendParagraph(fragment, lines)
  }

  return fragment
}
