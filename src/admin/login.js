import { createButton } from '../components/button.js'
import { createIbacMark } from '../components/ibac-mark.js'
import { createInput, setFieldError } from '../components/input.js'
import { createPanel } from '../components/panel.js'
import { admin, isMockMode } from '../lib/api/index.js'

/**
 * Admin access-key login (DESIGN.md 4.3, SPEC.md 7).
 *
 * The key is exchanged for a session by the adapter and immediately dropped:
 * the input is cleared on success and nothing else keeps a copy. Failures use
 * the same generic message as the backend, which also applies the delay.
 */

export const ADMIN_LOGIN_ERROR = 'Admin sign-in failed. Check your access key and try again.'

/**
 * @param {HTMLElement} root
 * @param {{onAuthenticated?: (() => void)|null}} [options]
 * @returns {HTMLElement} the mounted screen
 */
export function renderAdminLogin(root, { onAuthenticated = null } = {}) {
  const main = document.createElement('main')
  main.className = 'admin-access'
  main.id = 'admin-main-content'

  const stage = document.createElement('div')
  stage.className = 'admin-access__stage'

  const head = document.createElement('header')
  head.className = 'admin-access__head'

  const brand = document.createElement('div')
  brand.className = 'admin-access__brand'
  brand.append(createIbacMark({ size: 48 }))
  const brandText = document.createElement('div')
  brandText.className = 'admin-access__brand-text'
  const brandTitle = document.createElement('p')
  brandTitle.className = 'admin-access__brand-title'
  brandTitle.textContent = 'HTH 2027'
  const brandSub = document.createElement('p')
  brandSub.className = 'admin-access__brand-sub'
  brandSub.textContent = 'Control room'
  brandText.append(brandTitle, brandSub)
  brand.append(brandText)

  const eyebrow = document.createElement('p')
  eyebrow.className = 'admin-access__eyebrow'
  eyebrow.textContent = 'IBAC - 2027 / Admin'

  const title = document.createElement('h1')
  title.className = 'admin-access__title'
  title.id = 'admin-access-title'
  title.textContent = 'Admin access'

  const copy = document.createElement('p')
  copy.className = 'admin-access__copy'
  copy.textContent = 'Organizers only. Enter the committee access key to open the control room.'

  head.append(brand, eyebrow, title, copy)

  const panel = createPanel({})
  panel.classList.add('admin-access__panel')
  panel.setAttribute('aria-labelledby', 'admin-access-title')

  const status = document.createElement('p')
  status.className = 'admin-access__status'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('aria-atomic', 'true')

  const field = createInput({
    id: 'admin-access-key',
    label: 'Access key',
    name: 'accessKey',
    type: 'password',
    autocomplete: 'off',
    required: true,
    attributes: {
      autocapitalize: 'none',
      spellcheck: 'false',
      maxlength: 256,
    },
  })

  const submit = createButton({ label: 'Enter', variant: 'primary', type: 'submit' })
  submit.classList.add('admin-access__submit')

  const form = document.createElement('form')
  form.className = 'admin-access__form'
  form.noValidate = true
  form.setAttribute('aria-label', 'Admin sign in')
  form.append(field, submit, status)

  let busy = false
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (busy) return

    const accessKey = field.input.value
    if (!accessKey) {
      setFieldError(field, 'Enter the access key.')
      field.input.focus()
      return
    }

    busy = true
    setFieldError(field, '')
    status.textContent = 'Checking access key...'
    form.setAttribute('aria-busy', 'true')
    for (const control of form.querySelectorAll('input, button')) control.disabled = true

    let signedIn = false
    let failed = false
    try {
      await admin.login({ accessKey })
      // Only the session persists; never keep the key around.
      field.input.value = ''
      status.textContent = ''
      signedIn = true
    } catch {
      status.textContent = ADMIN_LOGIN_ERROR
      failed = true
    } finally {
      busy = false
      form.setAttribute('aria-busy', 'false')
      for (const control of form.querySelectorAll('input, button')) control.disabled = false
    }

    if (signedIn) onAuthenticated?.()
    else if (failed) {
      field.input.focus()
      field.input.select()
    }
  })

  const body = panel.querySelector('.panel__body')
  body.append(form)

  stage.append(head, panel)

  if (isMockMode()) {
    const hint = document.createElement('p')
    hint.className = 'admin-access__hint'
    hint.dataset.mockHint = ''
    const label = document.createElement('span')
    label.textContent = 'Mock mode - demo access key: '
    const code = document.createElement('code')
    code.textContent = 'demo-admin-key'
    hint.append(label, code)
    stage.append(hint)
  }

  const back = document.createElement('a')
  back.className = 'admin-access__back'
  back.href = '/'
  back.dataset.link = ''
  back.textContent = 'Back to the hunt'
  stage.append(back)

  main.append(stage)
  root.replaceChildren(main)
  field.input.focus()
  return main
}
