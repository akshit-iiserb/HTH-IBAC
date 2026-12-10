import {
  createButton,
  createFooter,
  createHeader,
  createInput,
  createPanel,
  setFieldError,
} from '../components/index.js'
import { auth } from '../lib/api/index.js'
import { WORDMARK_LINES } from '../lib/pixel-wordmark.js'
import { mountHero } from './hero-canvas.js'

const USERNAME_PATTERN = /^[a-z0-9_-]{3,32}$/

const AUTH_COPY = {
  loginError: 'Could not sign in. Check your username and password, then try again.',
  registerError:
    'Registration failed. Check your join code and details, then try again. Ask an organizer if it keeps happening.',
  offline: 'Signal lost. Check your connection, then retry.',
}

/**
 * Landing stage (DESIGN.md 4.1, 6, 8): a full-bleed dithered pixel field
 * behind the bitmap HUNTING / THE HEAVENS wordmark, then the team-access
 * panel. Presentation only - T05 owns authentication.
 */

/**
 * Validate the login form.
 * @param {{username?: string, password?: string}} values
 * @returns {{valid: boolean, errors: Record<string, string>}}
 */
export function validateLogin({ username = '', password = '' } = {}) {
  const errors = {}
  if (!username.trim()) errors.username = 'Enter your username.'
  if (!password) errors.password = 'Enter your password.'
  return { valid: Object.keys(errors).length === 0, errors }
}

/**
 * Validate registration before any API call. Usernames are normalized to
 * lowercase, matching the backend rule.
 * @param {{joinCode?: string, teamName?: string, username?: string, password?: string, confirmPassword?: string}} values
 * @returns {{valid: boolean, errors: Record<string, string>}}
 */
export function validateRegistration({
  joinCode = '',
  teamName = '',
  username = '',
  password = '',
  confirmPassword = '',
} = {}) {
  const errors = {}
  const code = joinCode.trim()
  const displayName = teamName.trim()
  const handle = username.trim().toLowerCase()

  if (!code) errors.joinCode = 'Enter the join code from your organizer.'
  else if (code.length > 128) errors.joinCode = 'That join code is too long.'

  if (!displayName) errors.teamName = 'Enter a team name.'
  else if (displayName.length < 2 || displayName.length > 40) {
    errors.teamName = 'Use 2-40 characters.'
  }

  if (!handle) errors.username = 'Choose a username.'
  else if (!USERNAME_PATTERN.test(handle)) {
    errors.username = 'Use 3-32 characters: a-z, 0-9, _ or -.'
  }

  if (!password) errors.password = 'Choose a password.'
  else if (password.length < 8) errors.password = 'Use at least 8 characters.'

  if (!confirmPassword) errors.confirmPassword = 'Repeat the password.'
  else if (confirmPassword !== password) errors.confirmPassword = 'Passwords do not match.'

  return { valid: Object.keys(errors).length === 0, errors }
}

/** @param {Record<string, ReturnType<typeof createInput>>} fields */
function readValues(fields) {
  return Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [name, field.input.value]),
  )
}

/** Show every inline error and focus the first invalid field. */
function applyErrors(fields, errors = {}) {
  let firstInvalid = null
  for (const [name, field] of Object.entries(fields)) {
    const message = errors[name] ?? ''
    setFieldError(field, message)
    if (message && !firstInvalid) firstInvalid = field
  }
  firstInvalid?.input.focus()
}

/** Write (or clear) the shared live-region status line. */
function setStatus(element, message = '', tone = 'info') {
  element.textContent = message
  if (message) element.dataset.tone = tone
  else delete element.dataset.tone
}

/** Disable every control while a request is in flight. */
function setBusy(form, busy, submit, idleLabel, busyLabel) {
  form.setAttribute('aria-busy', String(busy))
  for (const control of form.querySelectorAll('input, button')) control.disabled = busy
  submit.disabled = busy
  const label = submit.querySelector('.btn__label')
  if (label) label.textContent = busy ? busyLabel : idleLabel
}

function authError(mode) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return AUTH_COPY.offline
  return mode === 'login' ? AUTH_COPY.loginError : AUTH_COPY.registerError
}

/**
 * The team-access slot. Login is the default view; registering expands the
 * same panel in place with a back-to-login action.
 * @param {{onAuthenticated?: ((session: object) => void)|null}} [options]
 * @returns {HTMLDivElement}
 */
export function createAuthPanel({ onAuthenticated = null } = {}) {
  const access = document.createElement('div')
  access.className = 'landing__access'

  const panel = createPanel({ title: 'Team access' })
  panel.id = 'team-access'
  panel.classList.add('landing__panel')
  const body = panel.querySelector('.panel__body')

  // Shared polite live region for busy and server-side messages.
  const status = document.createElement('p')
  status.className = 'landing__status'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('aria-atomic', 'true')

  // --- Login ---------------------------------------------------------------
  const loginUsername = createInput({
    id: 'login-username',
    label: 'Username',
    name: 'username',
    autocomplete: 'username',
    required: true,
    attributes: { autocapitalize: 'none', spellcheck: 'false', maxlength: 32 },
  })
  const loginPassword = createInput({
    id: 'login-password',
    label: 'Password',
    name: 'password',
    type: 'password',
    autocomplete: 'current-password',
    required: true,
  })
  const loginSubmit = createSubmit('Enter', 'primary')
  const loginFields = { username: loginUsername, password: loginPassword }

  const loginForm = document.createElement('form')
  loginForm.className = 'landing__form'
  loginForm.id = 'login-form'
  loginForm.dataset.authView = 'login'
  loginForm.noValidate = true
  loginForm.setAttribute('aria-label', 'Team login')
  loginForm.append(loginUsername, loginPassword, loginSubmit)

  // --- Register ------------------------------------------------------------
  const registerJoinCode = createInput({
    id: 'register-join-code',
    label: 'Join code',
    name: 'joinCode',
    autocomplete: 'off',
    placeholder: 'from your organizer',
    attributes: {
      autocapitalize: 'characters',
      spellcheck: 'false',
      maxlength: 128,
    },
    required: true,
  })
  const registerTeamName = createInput({
    id: 'register-team-name',
    label: 'Team name',
    name: 'teamName',
    autocomplete: 'organization',
    attributes: { maxlength: 40 },
    required: true,
  })
  const registerUsername = createInput({
    id: 'register-username',
    label: 'Username',
    name: 'username',
    autocomplete: 'username',
    hint: '3-32 characters: a-z, 0-9, _ or -',
    attributes: {
      autocapitalize: 'none',
      spellcheck: 'false',
      maxlength: 32,
    },
    required: true,
  })
  const registerPassword = createInput({
    id: 'register-password',
    label: 'Password',
    name: 'password',
    type: 'password',
    autocomplete: 'new-password',
    hint: 'At least 8 characters',
    required: true,
  })
  const registerConfirmPassword = createInput({
    id: 'register-confirm-password',
    label: 'Confirm password',
    name: 'confirmPassword',
    type: 'password',
    autocomplete: 'new-password',
    required: true,
  })
  const registerSubmit = createSubmit('Register', 'primary')
  const registerFields = {
    joinCode: registerJoinCode,
    teamName: registerTeamName,
    username: registerUsername,
    password: registerPassword,
    confirmPassword: registerConfirmPassword,
  }

  const registerForm = document.createElement('form')
  registerForm.className = 'landing__form'
  registerForm.id = 'register-form'
  registerForm.dataset.authView = 'register'
  registerForm.noValidate = true
  registerForm.setAttribute('aria-label', 'New team registration')
  registerForm.hidden = true
  registerForm.append(
    registerJoinCode,
    registerTeamName,
    registerUsername,
    registerPassword,
    registerConfirmPassword,
    registerSubmit,
  )

  const backToLogin = document.createElement('button')
  backToLogin.type = 'button'
  backToLogin.className = 'landing__text-action'
  backToLogin.dataset.authAction = 'login'
  backToLogin.setAttribute('aria-controls', 'team-access')
  backToLogin.textContent = 'back to login'
  registerForm.append(backToLogin)

  // --- Wiring --------------------------------------------------------------
  const wireSubmit = ({ form, mode, fields, validate, submit, idleLabel, busyLabel }) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      if (form.getAttribute('aria-busy') === 'true') return
      setStatus(status)
      applyErrors(fields)

      const values = readValues(fields)
      const result = validate(values)
      if (!result.valid) {
        applyErrors(fields, result.errors)
        return
      }

      setBusy(form, true, submit, idleLabel, busyLabel)
      setStatus(status, mode === 'login' ? 'Signing in...' : 'Registering your team...')
      try {
        const session =
          mode === 'login'
            ? await auth.login({ username: values.username.trim(), password: values.password })
            : await auth.register({
                joinCode: values.joinCode.trim(),
                teamName: values.teamName.trim(),
                username: values.username.trim().toLowerCase(),
                password: values.password,
              })
        onAuthenticated?.(session)
      } catch {
        setStatus(status, authError(mode), 'error')
      } finally {
        setBusy(form, false, submit, idleLabel, busyLabel)
      }
    })
  }

  wireSubmit({
    form: loginForm,
    mode: 'login',
    fields: loginFields,
    validate: validateLogin,
    submit: loginSubmit,
    idleLabel: 'Enter',
    busyLabel: 'Entering',
  })
  wireSubmit({
    form: registerForm,
    mode: 'register',
    fields: registerFields,
    validate: validateRegistration,
    submit: registerSubmit,
    idleLabel: 'Register',
    busyLabel: 'Registering',
  })

  const registerRow = document.createElement('div')
  registerRow.className = 'landing__register'
  const registerPrompt = document.createElement('p')
  registerPrompt.className = 'landing__register-prompt'
  registerPrompt.textContent = 'NEW TEAM?'
  const registerAction = createButton({
    label: 'Register',
    variant: 'ghost',
    attributes: {
      'data-auth-action': 'register',
      'aria-controls': 'team-access',
      'aria-expanded': 'false',
    },
  })
  registerRow.append(registerPrompt, registerAction)

  const showView = (view) => {
    const registering = view === 'register'
    loginForm.hidden = registering
    registerForm.hidden = !registering
    registerRow.hidden = registering
    registerAction.setAttribute('aria-expanded', String(registering))
    setStatus(status)
    applyErrors(loginFields)
    applyErrors(registerFields)
    const first = (registering ? registerForm : loginForm).querySelector('input')
    first?.focus()
  }

  registerAction.addEventListener('click', () => showView('register'))
  backToLogin.addEventListener('click', () => showView('login'))

  body.append(status, loginForm, registerForm)
  access.append(panel, registerRow)
  return access
}

/** Primary action that spans the form width. */
function createSubmit(label, variant) {
  const button = createButton({ label, variant, type: 'submit' })
  button.classList.add('landing__submit')
  return button
}

/** Contestant landing, mounted at /. */
export function renderLanding(root, { onAuthenticated = null } = {}) {
  const shell = document.createElement('div')
  shell.className = 'site-shell'

  const skip = document.createElement('a')
  skip.className = 'skip-link'
  skip.href = '#main'
  skip.textContent = 'Skip to content'

  const main = document.createElement('main')
  main.className = 'site-main'
  main.id = 'main'
  main.tabIndex = -1

  const landing = document.createElement('section')
  landing.className = 'landing'
  landing.setAttribute('aria-labelledby', 'landing-title')

  // Full-bleed dithered field. Decorative, painted by hero-canvas.js.
  const field = document.createElement('canvas')
  field.className = 'landing__field'
  field.setAttribute('aria-hidden', 'true')

  const stage = document.createElement('div')
  stage.className = 'landing__stage'

  const identity = document.createElement('div')
  identity.className = 'landing__identity'

  // One h1: the accessible text stays real, the bitmap canvas is decorative.
  const title = document.createElement('h1')
  title.className = 'landing__wordmark'
  title.id = 'landing-title'
  const titleText = document.createElement('span')
  titleText.className = 'visually-hidden'
  titleText.textContent = 'Hunting the Heavens'
  const wordmark = document.createElement('canvas')
  wordmark.className = 'landing__wordmark-canvas'
  wordmark.setAttribute('aria-hidden', 'true')
  title.append(titleText, wordmark)

  const tagline = document.createElement('p')
  tagline.className = 'landing__tagline landing__rise'
  tagline.style.setProperty('--rise-order', '1')
  tagline.textContent = 'a campus puzzle hunt'

  const eyebrow = document.createElement('p')
  eyebrow.className = 'landing__eyebrow landing__rise'
  eyebrow.style.setProperty('--rise-order', '2')
  eyebrow.textContent = 'IBAC - 2027'

  identity.append(title, tagline, eyebrow)
  stage.append(identity)

  const access = createAuthPanel({ onAuthenticated })
  access.classList.add('landing__rise')
  access.style.setProperty('--rise-order', '3')

  landing.append(field, stage, access)
  main.append(landing)
  shell.append(skip, createHeader(), main, createFooter())
  root.replaceChildren(shell)

  // Mount after insertion so the canvases can measure their layout boxes.
  mountHero({ field, wordmark, surface: landing, lines: WORDMARK_LINES })
}

