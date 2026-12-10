/**
 * Small DOM helpers shared by the component factories.
 * Components return real DOM nodes; these keep construction terse.
 */

/** Append a child, an array of children, or text to an element. */
export function appendChildren(parent, children) {
  const list = Array.isArray(children) ? children : [children]
  for (const child of list) {
    if (child == null || child === false) continue
    if (typeof child === 'string' || typeof child === 'number') {
      parent.append(document.createTextNode(String(child)))
    } else if (child instanceof Node) {
      parent.append(child)
    }
  }
  return parent
}

/** Create an element with an optional class, text and attributes. */
export function el(tag, { className, text, attrs } = {}) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  if (attrs) {
    for (const [name, value] of Object.entries(attrs)) {
      if (value === false || value == null) continue
      node.setAttribute(name, value === true ? '' : String(value))
    }
  }
  return node
}
