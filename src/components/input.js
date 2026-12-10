let fieldCount = 0

/**
 * Labelled text input. The label is always visible; placeholders are examples.
 * The returned element is the field wrapper and exposes the input as `.input`.
 * @param {object} options
 * @param {string} options.label visible label (required)
 * @param {string} [options.id] defaults to a generated id
 * @param {string} [options.type]
 * @param {string} [options.name]
 * @param {string} [options.value]
 * @param {string} [options.placeholder]
 * @param {string} [options.hint] helper text under the input
 * @param {string} [options.error] error message; also sets aria-invalid
 * @param {boolean} [options.required]
 * @param {boolean} [options.disabled]
 * @param {string} [options.autocomplete]
 * @param {string} [options.inputmode]
 * @param {(event: InputEvent) => void} [options.onInput]
 * @param {Record<string, string|boolean>} [options.attributes]
 * @returns {HTMLDivElement & { input: HTMLInputElement }}
 */
export function createInput({
  label,
  id,
  type = 'text',
  name,
  value = '',
  placeholder,
  hint,
  error,
  required = false,
  disabled = false,
  autocomplete,
  inputmode,
  onInput = null,
  attributes = {},
} = {}) {
  if (!label) throw new Error('createInput: a visible label is required')
  fieldCount += 1
  const fieldId = id || `field-${fieldCount}`
  const hintId = hint ? `${fieldId}-hint` : null
  const errorId = error ? `${fieldId}-error` : null

  const wrapper = document.createElement('div')
  wrapper.className = 'field'
  if (error) wrapper.classList.add('field--error')

  const labelEl = document.createElement('label')
  labelEl.className = 'field__label'
  labelEl.htmlFor = fieldId
  labelEl.textContent = label

  const input = document.createElement('input')
  input.className = 'field__input'
  input.id = fieldId
  input.type = type
  input.value = value
  if (name) input.name = name
  if (placeholder) input.placeholder = placeholder
  if (required) input.required = true
  input.disabled = disabled
  if (autocomplete) input.autocomplete = autocomplete
  if (inputmode) input.inputMode = inputmode

  const describedBy = [hintId, errorId].filter(Boolean)
  if (describedBy.length) input.setAttribute('aria-describedby', describedBy.join(' '))
  if (error) input.setAttribute('aria-invalid', 'true')

  for (const [attr, attrValue] of Object.entries(attributes)) {
    if (attrValue === false || attrValue == null) continue
    input.setAttribute(attr, attrValue === true ? '' : String(attrValue))
  }
  if (onInput) input.addEventListener('input', onInput)

  wrapper.append(labelEl, input)
  if (hint) {
    const hintEl = document.createElement('p')
    hintEl.className = 'field__hint'
    hintEl.id = hintId
    hintEl.textContent = hint
    wrapper.append(hintEl)
  }
  if (error) {
    const errorEl = document.createElement('p')
    errorEl.className = 'field__error'
    errorEl.id = errorId
    errorEl.textContent = error
    wrapper.append(errorEl)
  }
  wrapper.input = input
  return wrapper
}

/**
 * Set or clear the inline error on a field returned by `createInput`. Keeps
 * `aria-invalid` and `aria-describedby` in sync so the message is announced.
 * @param {HTMLDivElement & { input: HTMLInputElement }} field
 * @param {string} [message] empty clears the error
 */
export function setFieldError(field, message = '') {
  const input = field?.input ?? field?.querySelector?.('input, textarea, select')
  if (!input) return
  const wrapper = field.classList?.contains('field') ? field : input.closest('.field')
  if (!wrapper) return

  const errorId = `${input.id}-error`
  let errorEl = wrapper.querySelector('.field__error')

  if (!message) {
    wrapper.classList.remove('field--error')
    input.removeAttribute('aria-invalid')
    errorEl?.remove()
    const describedBy = (input.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId)
    if (describedBy.length) input.setAttribute('aria-describedby', describedBy.join(' '))
    else input.removeAttribute('aria-describedby')
    return
  }

  wrapper.classList.add('field--error')
  input.setAttribute('aria-invalid', 'true')
  if (!errorEl) {
    errorEl = document.createElement('p')
    errorEl.className = 'field__error'
    errorEl.id = errorId
    wrapper.append(errorEl)
  }
  errorEl.textContent = message
  const describedBy = new Set(
    (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean),
  )
  describedBy.add(errorId)
  input.setAttribute('aria-describedby', [...describedBy].join(' '))
}
