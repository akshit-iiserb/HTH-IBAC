/**
 * Landing (RF02): the club frontend/ hero adapted to the hunt.
 *
 * Full-viewport hero — black-hole film behind the canvas pixel-field title
 * (src/sections/hero-field.js), hero pill, CTAs and hint line — then a
 * compact #how section. The team-access panel lives ONLY inside a modal
 * dialog (RF01 createDialog): "Enter the hunt", the header Register action
 * and the header Team access link open it in login/register view.
 * RF05 wires the panel to `auth.*` (src/lib/api/index.js) on the stable
 * ids / data-auth-view / data-auth-action hooks: client validation runs
 * before any API call, failures surface as field errors or one shared
 * aria-live status line, and a successful sign-in closes the dialog and
 * is handed to the session gate (src/sections/home.js) via
 * options.onAuthSuccess when present.
 */
import { createButton } from '../components/button.js'
import { createDialog } from '../components/dialog.js'
import { createIcon } from '../components/icon.js'
import { clearFieldError, createInput, setFieldError } from '../components/input.js'
import { auth } from '../lib/api/index.js'
import { createPanel } from '../components/panel.js'
import { createSiteHeader } from '../components/site-header.js'
import { createSiteFooter } from '../components/site-footer.js'
import { createHeroField, resolveReducedMotion } from './hero-field.js'
import blackHoleWebm from '../assets/hero/black-hole.webm'
import blackHoleMp4 from '../assets/hero/black-hole.mp4'
import blackHolePoster from '../assets/hero/black-hole.png'

const HOW_CARDS = [
  {
    eyebrow: 'Section 01',
    title: 'Time, Place, Object',
    body: 'The opening leg. Each riddle resolves to a moment in time, a place on campus and something to look for in the sky — bring your answer to the organisers to have it checked.',
  },
  {
    eyebrow: 'Section 02',
    title: 'The Wiki Hop',
    body: 'A chain of hops from page to page. Every answer opens the next link in the trail, and the breadcrumb keeps your route through the maze of pages.',
  },
  {
    eyebrow: 'Section 03',
    title: 'The Constellation Chase',
    body: 'The final leg draws lines across campus. Solve each clue to reveal a point on the map and watch your constellation take shape, star by star.',
  },
]

function createGhostNav(navLinks) {
  const ghost = document.createElement('div')
  ghost.setAttribute('class', 'nav-ghost pixel-container')
  ghost.setAttribute('id', 'navGhost')
  ghost.setAttribute('aria-hidden', 'true')

  const inner = document.createElement('div')
  inner.setAttribute('class', 'nav-inner')
  ghost.append(inner)

  const mark = document.createElement('span')
  mark.setAttribute('class', 'ghost-mark')
  inner.append(mark)

  const links = document.createElement('span')
  links.setAttribute('class', 'ghost-links')
  for (const link of navLinks) {
    const span = document.createElement('span')
    span.textContent = link.label
    links.append(span)
  }
  inner.append(links)

  const actions = document.createElement('span')
  actions.setAttribute('class', 'ghost-actions')
  const orb = document.createElement('span')
  orb.setAttribute('class', 'ghost-icon')
  orb.append(createIcon('theme'))
  actions.append(orb)
  const register = document.createElement('span')
  register.setAttribute('class', 'ghost-register')
  register.textContent = 'Register'
  actions.append(register)
  const burger = document.createElement('span')
  burger.setAttribute('class', 'ghost-burger')
  burger.append(createIcon('menu'))
  actions.append(burger)
  inner.append(actions)

  return ghost
}

/* ---------------- RF05 client validation (before any API call) ---------------- */

const USERNAME_PATTERN = /^[a-z0-9_-]{3,32}$/

export function validateUsername(value) {
  const username = String(value ?? '').trim().toLowerCase()
  if (!username) return 'Enter your username.'
  if (!USERNAME_PATTERN.test(username)) {
    return 'Use 3–32 characters: lowercase letters, numbers, _ or -.'
  }
  return ''
}

export function validateTeamName(value) {
  const teamName = String(value ?? '').trim()
  if (!teamName) return 'Enter your team name.'
  if (teamName.length < 2 || teamName.length > 40) return 'Team names are 2–40 characters.'
  return ''
}

export function validatePassword(value) {
  const password = String(value ?? '')
  if (!password) return 'Enter a password.'
  if (password.length < 8) return 'Passwords need at least 8 characters.'
  return ''
}

export function validateJoinCode(value) {
  return String(value ?? '').trim() ? '' : 'Enter the join code.'
}

export function validateConfirmPassword(password, confirmPassword) {
  const confirm = String(confirmPassword ?? '')
  if (!confirm) return 'Confirm your password.'
  if (confirm !== String(password ?? '')) return 'Passwords do not match.'
  return ''
}

/**
 * Login validates the username shape and requires a password; password
 * strength (length) is enforced at registration, so a short wrong password
 * at login still gets the generic server failure.
 */
export function validateLoginValues({ username = '', password = '' } = {}) {
  return {
    username: validateUsername(username),
    password: String(password ?? '') ? '' : 'Enter your password.',
  }
}

export function validateRegisterValues({
  joinCode = '',
  teamName = '',
  username = '',
  password = '',
  confirmPassword = '',
} = {}) {
  return {
    joinCode: validateJoinCode(joinCode),
    teamName: validateTeamName(teamName),
    username: validateUsername(username),
    password: validatePassword(password),
    confirmPassword: validateConfirmPassword(password, confirmPassword),
  }
}

/**
 * Generic failure copy: says what to do next and never surfaces backend
 * error text (which could reveal whether an account or code exists).
 */
export function authFailureMessage(kind) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'You appear to be offline. Check your connection and try again.'
  }
  return kind === 'register'
    ? 'Registration failed. Check your details, including the join code, and try again.'
    : 'Could not sign in. Check your username and password and try again.'
}

export function renderLanding(root, options = {}) {
  const onAuthSuccess = typeof options?.onAuthSuccess === 'function'
    ? options.onAuthSuccess
    : (typeof options?.onSuccess === 'function' ? options.onSuccess : null)
  const reducedMotion = resolveReducedMotion()

  const skipLink = document.createElement('a')
  skipLink.setAttribute('class', 'skip-link')
  skipLink.setAttribute('href', '#main')
  skipLink.textContent = 'Skip to content'
  root.append(skipLink)

  let heroField = null
  const navLinks = [
    { label: 'The Hunt', href: '#how' },
    { label: 'Team access', href: '#team-access' },
  ]
  const header = createSiteHeader({
    navLinks,
    action: {
      label: 'Register',
      onClick: (event) => openAuthDialog('register', event?.currentTarget ?? null),
    },
    onThemeChange: () => { if (heroField) heroField.refreshPalette() },
  })
  header.classList.add('pixel-container')
  root.append(header)

  const ghost = createGhostNav(navLinks)
  root.append(ghost)

  const syncGhostMenu = () => {
    ghost.classList.toggle('menu-open', Boolean(header.isMenuOpen && header.isMenuOpen()))
  }
  if (header.menuButton) header.menuButton.addEventListener('click', syncGhostMenu)

  const main = document.createElement('main')
  main.setAttribute('id', 'main')
  root.append(main)

  /* ---------------- hero ---------------- */
  const hero = document.createElement('section')
  hero.setAttribute('id', 'home')
  hero.setAttribute('class', 'hero pixel-container hero-intro')
  hero.setAttribute('data-hero-sentinel', '')
  main.append(hero)

  // Black-hole film behind everything in the field.
  const bhWrap = document.createElement('div')
  bhWrap.setAttribute('class', 'bh-wrap')
  bhWrap.setAttribute('aria-hidden', 'true')
  const video = document.createElement('video')
  video.setAttribute('class', 'bh-video')
  video.setAttribute('aria-hidden', 'true')
  video.setAttribute('tabindex', '-1')
  video.muted = true
  video.loop = true
  video.setAttribute('muted', '')
  video.setAttribute('loop', '')
  video.setAttribute('playsinline', '')
  if (!reducedMotion) video.setAttribute('autoplay', '')
  video.setAttribute('preload', 'auto')
  video.setAttribute('poster', blackHolePoster)
  video.setAttribute('disablepictureinpicture', '')
  for (const [src, type] of [[blackHoleWebm, 'video/webm'], [blackHoleMp4, 'video/mp4']]) {
    const source = document.createElement('source')
    source.setAttribute('src', src)
    source.setAttribute('type', type)
    video.append(source)
  }
  bhWrap.append(video)
  const shade = document.createElement('div')
  shade.setAttribute('class', 'bh-shade')
  bhWrap.append(shade)
  hero.append(bhWrap)

  // Pixel-field canvas above the film.
  const canvasWrap = document.createElement('div')
  canvasWrap.setAttribute('class', 'hero-canvas-wrap')
  canvasWrap.setAttribute('aria-hidden', 'true')
  const canvas = document.createElement('canvas')
  canvas.setAttribute('class', 'hero-canvas-in')
  canvas.setAttribute('id', 'heroCanvas')
  canvas.setAttribute('aria-hidden', 'true')
  canvasWrap.append(canvas)
  hero.append(canvasWrap)

  const heroBody = document.createElement('div')
  heroBody.setAttribute('class', 'hero-body')
  hero.append(heroBody)

  const spacerTop = document.createElement('div')
  spacerTop.setAttribute('class', 'hero-spacer hero-spacer--top')
  heroBody.append(spacerTop)

  // Invisible block reserving the canvas title's exact pixel-grid geometry.
  // (Visually ordered after the pill via CSS `order`; DOM order here keeps
  // the heading before the pill link in reading order.)
  const titleBox = document.createElement('div')
  titleBox.setAttribute('class', 'hero-title-box')
  titleBox.setAttribute('id', 'heroTitleBox')
  titleBox.setAttribute('aria-hidden', 'true')
  heroBody.append(titleBox)

  const heading = document.createElement('h1')
  heading.setAttribute('class', 'sr-only')
  heading.textContent = 'Hunting the Heavens'
  heroBody.append(heading)

  const pillRow = document.createElement('div')
  pillRow.setAttribute('class', 'hero-pill-row')
  pillRow.setAttribute('data-hero-quiet', '')
  const pill = document.createElement('a')
  pill.setAttribute('class', 'hero-pill')
  pill.setAttribute('href', '#how')
  pill.setAttribute('data-px-snap', 'x')
  const pillText = document.createElement('span')
  pillText.textContent = 'One night under the Bhopal sky — hunt the heavens with IBAC'
  pill.append(pillText)
  pill.append(createIcon('arrow-right', { className: 'pill-arrow' }))
  pillRow.append(pill)
  heroBody.append(pillRow)

  const heroCopy = document.createElement('div')
  heroCopy.setAttribute('class', 'hero-copy')
  heroCopy.setAttribute('data-hero-quiet', '')
  heroBody.append(heroCopy)

  const ctaRow = document.createElement('div')
  ctaRow.setAttribute('class', 'hero-cta')
  ctaRow.setAttribute('data-hero-stagger', 'true')
  ctaRow.style.setProperty('--stagger', '2')
  ctaRow.setAttribute('data-hero-cta', '')
  ctaRow.setAttribute('data-px-snap', 'both')
  ctaRow.append(createButton({
    label: 'Enter the hunt',
    variant: 'primary',
    size: 'hero',
    icon: 'arrow-right',
    type: 'button',
    onClick: (event) => openAuthDialog('login', event?.currentTarget ?? null),
  }))
  ctaRow.append(createButton({
    label: 'How it works',
    variant: 'secondary',
    size: 'hero',
    icon: 'play',
    href: '#how',
  }))
  heroCopy.append(ctaRow)

  const hint = document.createElement('p')
  hint.setAttribute('class', 'hero-hint')
  hint.setAttribute('data-hero-stagger', '')
  hint.style.setProperty('--stagger', '3')
  hint.textContent = 'Move your cursor through the field. Click the sky. Click the name.'
  heroCopy.append(hint)

  /* ---------------- team access panel (lives only inside the modal) ---------------- */
  const authPanel = document.createElement('section')
  authPanel.setAttribute('id', 'team-access')
  authPanel.setAttribute('class', 'hero-auth')
  authPanel.setAttribute('aria-labelledby', 'team-access-title')

  const authTitle = document.createElement('h2')
  authTitle.setAttribute('id', 'team-access-title')
  authTitle.setAttribute('class', 'hero-auth__title')
  authTitle.textContent = 'Team access'
  authPanel.append(authTitle)

  // Shared status line for sign-in / registration failures (RF05).
  const authStatus = document.createElement('p')
  authStatus.setAttribute('id', 'auth-status')
  authStatus.setAttribute('class', 'hero-auth__status')
  authStatus.setAttribute('role', 'status')
  authStatus.setAttribute('aria-live', 'polite')
  authStatus.hidden = true
  authPanel.append(authStatus)

  const loginForm = document.createElement('form')
  loginForm.setAttribute('id', 'login-form')
  loginForm.setAttribute('data-auth-view', 'login')
  loginForm.setAttribute('class', 'hero-auth__form')
  loginForm.setAttribute('novalidate', '')
  loginForm.setAttribute('aria-busy', 'false')
  authPanel.append(loginForm)

  const loginUsername = createInput({
    id: 'login-username',
    name: 'username',
    label: 'Username',
    autocomplete: 'username',
    required: true,
  })
  const loginPassword = createInput({
    id: 'login-password',
    name: 'password',
    label: 'Password',
    type: 'password',
    autocomplete: 'current-password',
    required: true,
  })
  loginForm.append(loginUsername, loginPassword)
  const loginSubmitButton = createButton({
    label: 'ENTER',
    variant: 'primary',
    type: 'submit',
    className: 'hero-auth__submit',
  })
  loginForm.append(loginSubmitButton)

  const loginSwitch = document.createElement('div')
  loginSwitch.setAttribute('class', 'hero-auth__switch')
  const newTeamLabel = document.createElement('span')
  newTeamLabel.textContent = 'NEW TEAM?'
  loginSwitch.append(newTeamLabel)
  authPanel.append(loginSwitch)

  const registerForm = document.createElement('form')
  registerForm.setAttribute('id', 'register-form')
  registerForm.setAttribute('data-auth-view', 'register')
  registerForm.setAttribute('class', 'hero-auth__form')
  registerForm.setAttribute('novalidate', '')
  registerForm.setAttribute('aria-busy', 'false')
  registerForm.hidden = true
  authPanel.append(registerForm)

  const registerJoinCode = createInput({
    id: 'register-join-code',
    name: 'joinCode',
    label: 'Join code',
    autocomplete: 'off',
    required: true,
  })
  const registerTeamName = createInput({
    id: 'register-team-name',
    name: 'teamName',
    label: 'Team name',
    autocomplete: 'off',
    required: true,
  })
  const registerUsername = createInput({
    id: 'register-username',
    name: 'username',
    label: 'Username',
    autocomplete: 'username',
    required: true,
  })
  const registerPassword = createInput({
    id: 'register-password',
    name: 'password',
    label: 'Password',
    type: 'password',
    autocomplete: 'new-password',
    required: true,
  })
  const registerConfirm = createInput({
    id: 'register-confirm-password',
    name: 'confirmPassword',
    label: 'Confirm password',
    type: 'password',
    autocomplete: 'new-password',
    required: true,
  })
  registerForm.append(registerJoinCode, registerTeamName, registerUsername, registerPassword, registerConfirm)
  const registerSubmitButton = createButton({
    label: 'REGISTER TEAM',
    variant: 'primary',
    type: 'submit',
    className: 'hero-auth__submit',
  })
  registerForm.append(registerSubmitButton)

  const registerSwitch = document.createElement('div')
  registerSwitch.setAttribute('class', 'hero-auth__switch')
  registerSwitch.hidden = true
  const haveTeamLabel = document.createElement('span')
  haveTeamLabel.textContent = 'ALREADY HAVE A TEAM?'
  registerSwitch.append(haveTeamLabel)
  authPanel.append(registerSwitch)

  /* ---------------- RF05 auth wiring ---------------- */
  const allAuthFields = [
    loginUsername, loginPassword,
    registerJoinCode, registerTeamName, registerUsername, registerPassword, registerConfirm,
  ]
  let loginBusy = false
  let registerBusy = false
  let panelDisposed = false

  function setStatus(message) {
    authStatus.textContent = message || ''
    authStatus.hidden = !message
  }

  function clearPanelFeedback() {
    setStatus('')
    for (const field of allAuthFields) clearFieldError(field)
  }

  function focusField(field) {
    try { field.input.focus() } catch { /* focus is best-effort */ }
  }

  function showRegister() {
    if (loginBusy || registerBusy) return
    clearPanelFeedback()
    loginForm.hidden = true
    loginSwitch.hidden = true
    registerForm.hidden = false
    registerSwitch.hidden = false
    focusField(registerJoinCode)
  }

  function showLogin() {
    if (loginBusy || registerBusy) return
    clearPanelFeedback()
    registerForm.hidden = true
    registerSwitch.hidden = true
    loginForm.hidden = false
    loginSwitch.hidden = false
    focusField(loginUsername)
  }

  const registerToggleButton = createButton({
    label: 'REGISTER',
    variant: 'ghost',
    className: 'hero-auth__switch-btn',
    attrs: { 'data-auth-action': 'register' },
    onClick: showRegister,
  })
  loginSwitch.append(registerToggleButton)
  const loginToggleButton = createButton({
    label: 'BACK TO LOGIN',
    variant: 'ghost',
    className: 'hero-auth__switch-btn',
    attrs: { 'data-auth-action': 'login' },
    onClick: showLogin,
  })
  registerSwitch.append(loginToggleButton)

  function setFormBusy(form, submitButton, busy, busyLabel, idleLabel) {
    form.setAttribute('aria-busy', String(busy))
    form.querySelectorAll('input, button').forEach((control) => { control.disabled = busy })
    if (submitButton) submitButton.textContent = busy ? busyLabel : idleLabel
    registerToggleButton.disabled = busy
    loginToggleButton.disabled = busy
  }

  // Editing a field clears its own error; the shared status stays until the
  // next submit or toggle so a failure remains readable while fixing input.
  for (const field of allAuthFields) {
    field.input.addEventListener('input', () => { if (!panelDisposed) clearFieldError(field) })
  }

  async function onLoginSubmit(event) {
    event.preventDefault()
    if (loginBusy || panelDisposed) return

    const username = String(loginUsername.input.value ?? '').trim().toLowerCase()
    const password = String(loginPassword.input.value ?? '')
    const errors = validateLoginValues({ username, password })
    clearFieldError(loginUsername)
    clearFieldError(loginPassword)
    setStatus('')

    let firstInvalid = null
    if (errors.username) {
      setFieldError(loginUsername, errors.username)
      firstInvalid = loginUsername
    }
    if (errors.password) {
      setFieldError(loginPassword, errors.password)
      if (!firstInvalid) firstInvalid = loginPassword
    }
    if (firstInvalid) {
      focusField(firstInvalid)
      return
    }

    loginBusy = true
    setFormBusy(loginForm, loginSubmitButton, true, 'Entering', 'ENTER')
    try {
      const session = await auth.login({ username, password })
      loginPassword.input.value = ''
      if (!panelDisposed) {
        try { authDialog.hide() } catch { /* gate replaces the landing anyway */ }
        if (onAuthSuccess) onAuthSuccess(session)
      }
    } catch {
      if (!panelDisposed) setStatus(authFailureMessage('login'))
    } finally {
      loginBusy = false
      if (!panelDisposed) {
        setFormBusy(loginForm, loginSubmitButton, false, 'Entering', 'ENTER')
      }
    }
  }

  async function onRegisterSubmit(event) {
    event.preventDefault()
    if (registerBusy || panelDisposed) return

    const joinCode = String(registerJoinCode.input.value ?? '').trim()
    const teamName = String(registerTeamName.input.value ?? '').trim()
    const username = String(registerUsername.input.value ?? '').trim().toLowerCase()
    const password = String(registerPassword.input.value ?? '')
    const confirmPassword = String(registerConfirm.input.value ?? '')
    const errors = validateRegisterValues({ joinCode, teamName, username, password, confirmPassword })

    const checks = [
      [registerJoinCode, errors.joinCode],
      [registerTeamName, errors.teamName],
      [registerUsername, errors.username],
      [registerPassword, errors.password],
      [registerConfirm, errors.confirmPassword],
    ]
    setStatus('')
    let firstInvalid = null
    for (const [field, message] of checks) {
      setFieldError(field, message)
      if (message && !firstInvalid) firstInvalid = field
    }
    if (firstInvalid) {
      focusField(firstInvalid)
      return
    }

    registerBusy = true
    setFormBusy(registerForm, registerSubmitButton, true, 'Registering', 'REGISTER TEAM')
    try {
      const session = await auth.register({ joinCode, teamName, username, password })
      registerPassword.input.value = ''
      registerConfirm.input.value = ''
      if (!panelDisposed) {
        try { authDialog.hide() } catch { /* gate replaces the landing anyway */ }
        if (onAuthSuccess) onAuthSuccess(session)
      }
    } catch {
      if (!panelDisposed) setStatus(authFailureMessage('register'))
    } finally {
      registerBusy = false
      if (!panelDisposed) {
        setFormBusy(registerForm, registerSubmitButton, false, 'Registering', 'REGISTER TEAM')
      }
    }
  }

  loginForm.addEventListener('submit', onLoginSubmit)
  registerForm.addEventListener('submit', onRegisterSubmit)

  /* ---------------- TEAM ACCESS modal (RF01 dialog primitive) ---------------- */
  const authDialog = createDialog({
    title: 'Team access',
    children: authPanel,
    panelClassName: 'hero-auth-dialog',
  })
  // Single visible heading: the panel's own TEAM ACCESS title labels both
  // the section and the dialog panel (drop the primitive's generated one,
  // keep its header row for the close affordance).
  authDialog.panel.setAttribute('aria-labelledby', 'team-access-title')
  if (authDialog.titleElement) authDialog.titleElement.remove()
  root.append(authDialog)

  const authTriggerBindings = []

  function bindAuthTrigger(element, view) {
    if (!element) return
    const handler = (event) => {
      event.preventDefault()
      openAuthDialog(view, element)
    }
    element.addEventListener('click', handler)
    authTriggerBindings.push([element, handler])
  }

  function openAuthDialog(view = 'login', trigger = null) {
    if (panelDisposed) return
    clearPanelFeedback()
    if (view === 'register') showRegister()
    else showLogin()
    // Focus the trigger first so the primitive captures it and restores
    // focus there on close; synthetic clicks may not have focused it.
    if (trigger) {
      try { trigger.focus() } catch { /* focus is best-effort */ }
    }
    authDialog.show()
    focusField(view === 'register' ? registerJoinCode : loginUsername)
  }

  // Header "Team access" links (bar + mobile menu) used to anchor-scroll to
  // the inline panel; they now pop the modal in login view.
  header.querySelectorAll('a[href="#team-access"]').forEach((link) => {
    bindAuthTrigger(link, 'login')
  })
  // Mobile-menu "Register" entry generated from the header action.
  if (header.menu) {
    header.menu.querySelectorAll('a').forEach((link) => {
      if (link.textContent.trim() === 'Register') bindAuthTrigger(link, 'register')
    })
  }

  const spacerBottom = document.createElement('div')
  spacerBottom.setAttribute('class', 'hero-spacer hero-spacer--bottom')
  heroBody.append(spacerBottom)

  /* ---------------- how it works ---------------- */
  const how = document.createElement('section')
  how.setAttribute('id', 'how')
  how.setAttribute('class', 'landing-how')
  main.append(how)

  const howInner = document.createElement('div')
  howInner.setAttribute('class', 'wrap prose-col')
  how.append(howInner)

  const howHeading = document.createElement('h2')
  howHeading.setAttribute('class', 'reveal landing-how__heading')
  howHeading.textContent = 'How the hunt works'
  howInner.append(howHeading)

  const howLead = document.createElement('p')
  howLead.setAttribute('class', 'section-lead reveal landing-how__lead')
  howLead.textContent = 'Hunting the Heavens is a campus puzzle hunt run by IBAC, the Astronomy Club of IISER Bhopal. Teams of hunters follow clues from the first riddle to the last constellation — no telescope required, curiosity mandatory.'
  howInner.append(howLead)

  const howBody = document.createElement('p')
  howBody.setAttribute('class', 'reveal')
  howBody.textContent = 'Sign in with your team, work the legs in order, and keep an eye on the sky overhead. Everything you need to play is explained here; the hunt itself is explained by the clues.'
  howInner.append(howBody)

  const cardRow = document.createElement('div')
  cardRow.setAttribute('class', 'landing-how__cards')
  for (const card of HOW_CARDS) {
    const paragraph = document.createElement('p')
    paragraph.textContent = card.body
    cardRow.append(createPanel({
      as: 'article',
      eyebrow: card.eyebrow,
      title: card.title,
      interactive: true,
      className: 'reveal landing-how__card',
      children: paragraph,
    }))
  }
  howInner.append(cardRow)

  const footer = createSiteFooter({
    columns: [
      {
        heading: 'Explore',
        links: [
          { label: 'The Hunt', href: '#how' },
          { label: 'Team access', href: '#team-access' },
        ],
      },
      {
        heading: 'The club',
        links: [
          { label: 'IBAC — Astronomy Club', href: '#how' },
          { label: 'Join the hunt', href: '#team-access' },
        ],
      },
    ],
  })
  root.append(footer)
  // Footer anchors to the old inline panel now open the modal instead.
  footer.querySelectorAll('a[href="#team-access"]').forEach((link) => {
    bindAuthTrigger(link, 'login')
  })

  heroField = createHeroField({
    hero,
    canvas,
    titleBox,
    video,
    header,
    ghost,
    revealScope: main,
    reducedMotion,
  })
  heroField.start()

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    panelDisposed = true
    if (heroField) heroField.stop()
    if (header.menuButton) header.menuButton.removeEventListener('click', syncGhostMenu)
    loginForm.removeEventListener('submit', onLoginSubmit)
    registerForm.removeEventListener('submit', onRegisterSubmit)
    for (const [element, handler] of authTriggerBindings) {
      element.removeEventListener('click', handler)
    }
    // Close (removes the dialog's document keydown listener + restores
    // focus) and detach the scrim so nothing outlives the landing.
    try { authDialog.hide() } catch { /* already closed */ }
    authDialog.remove()
    header.destroy()
  }
}
