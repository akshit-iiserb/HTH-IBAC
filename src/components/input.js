/**
 * Labelled text field: mono uppercase-micro label above the control,
 * hint text, and an error state wired with aria-describedby /
 * aria-invalid. The returned wrapper exposes `.input` plus
 * setError / clearError / setHint helpers.
 */

let fieldSequence = 0

export function createInput({
  id,
  name,
  label,
  type = 'text',
  value = '',
  placeholder,
  hint = '',
  error = '',
  required = false,
  disabled = false,
  autocomplete,
  rows,
  className = '',
  inputClassName = '',
  attrs = {},
} = {}) {
  fieldSequence += 1
  const fieldId = id || `hth-field-${fieldSequence}`
  const hintId = `${fieldId}-hint`
  const errorId = `${fieldId}-error`
  const isMultiline = type === 'textarea'

  const wrapper = document.createElement('div')
  wrapper.setAttribute('class', `hth-field${className ? ` ${className}` : ''}`)

  let labelElement = null
  if (label) {
    labelElement = document.createElement('label')
    labelElement.setAttribute('class', 'hth-field__label')
    labelElement.setAttribute('for', fieldId)
    labelElement.textContent = label
    wrapper.append(labelElement)
  }

  const input = document.createElement(isMultiline ? 'textarea' : 'input')
  input.setAttribute('class', `hth-input${inputClassName ? ` ${inputClassName}` : ''}`)
  input.setAttribute('id', fieldId)
  if (name) input.setAttribute('name', name)
  if (!isMultiline) input.setAttribute('type', type)
  if (isMultiline && rows) input.setAttribute('rows', String(rows))
  if (value) input.value = value
  if (placeholder) input.setAttribute('placeholder', placeholder)
  if (required) input.required = true
  if (disabled) input.disabled = true
  if (autocomplete) input.setAttribute('autocomplete', autocomplete)
  wrapper.append(input)

  const hintElement = document.createElement('p')
  hintElement.setAttribute('class', 'hth-field__hint')
  hintElement.setAttribute('id', hintId)
  hintElement.textContent = hint
  wrapper.append(hintElement)

  const errorElement = document.createElement('p')
  errorElement.setAttribute('class', 'hth-field__error')
  errorElement.setAttribute('id', errorId)
  errorElement.setAttribute('aria-live', 'polite')
  wrapper.append(errorElement)

  function syncDescribedBy() {
    const ids = []
    const hasHint = Boolean(hintElement.textContent)
    const hasError = Boolean(errorElement.textContent)
    hintElement.hidden = !hasHint
    errorElement.hidden = !hasError
    if (hasHint) ids.push(hintId)
    if (hasError) ids.push(errorId)
    if (ids.length) input.setAttribute('aria-describedby', ids.join(' '))
    else input.removeAttribute('aria-describedby')
    if (hasError) input.setAttribute('aria-invalid', 'true')
    else input.removeAttribute('aria-invalid')
    wrapper.classList.toggle('is-error', hasError)
  }

  function setError(message) {
    errorElement.textContent = message || ''
    syncDescribedBy()
  }

  function setHint(message) {
    hintElement.textContent = message || ''
    syncDescribedBy()
  }

  for (const [key, attrValue] of Object.entries(attrs)) {
    if (attrValue == null || attrValue === false) continue
    input.setAttribute(key, attrValue === true ? '' : String(attrValue))
  }

  wrapper.input = input
  wrapper.labelElement = labelElement
  wrapper.hintElement = hintElement
  wrapper.errorElement = errorElement
  wrapper.setError = setError
  wrapper.clearError = () => setError('')
  wrapper.setHint = setHint

  if (error) setError(error)
  else syncDescribedBy()

  return wrapper
}

/**
 * Set (or clear, with an empty message) the error state of a field.
 * Accepts the wrapper returned by createInput or the input element
 * inside it.
 */
export function setFieldError(field, message) {
  if (!field) return null
  const wrapper = field.classList && field.classList.contains('hth-field')
    ? field
    : (typeof field.closest === 'function' ? field.closest('.hth-field') : null)
  if (wrapper && typeof wrapper.setError === 'function') {
    wrapper.setError(message)
    return wrapper
  }
  const input = field.input || field
  if (input && typeof input.setAttribute === 'function') {
    if (message) input.setAttribute('aria-invalid', 'true')
    else input.removeAttribute('aria-invalid')
  }
  return wrapper
}

export function clearFieldError(field) {
  return setFieldError(field, '')
}
