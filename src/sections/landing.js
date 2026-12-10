/**
 * Landing (RF02): the club frontend/ hero adapted to the hunt.
 *
 * Full-viewport hero — black-hole film behind the canvas pixel-field title
 * (src/sections/hero-field.js), hero pill, tagline + CTAs, hint line, and
 * the team-access panel below the hero copy — then a compact #how section.
 * The auth panel is presentation only: forms preventDefault with an
 * `// RF05:` stub so RF05 can wire real authentication onto the stable
 * ids / data-auth-view / data-auth-action hooks without restructuring.
 */
import { createButton } from '../components/button.js'
import { createIcon } from '../components/icon.js'
import { createInput } from '../components/input.js'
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

function onLoginSubmit(event) {
  event.preventDefault()
  // RF05: wire team login (api.login) and surface field errors here.
}

function onRegisterSubmit(event) {
  event.preventDefault()
  // RF05: wire team registration (api.registerTeam) and surface field errors here.
}

export function renderLanding(root) {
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
    action: { label: 'Register', href: '#team-access' },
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

  const sub = document.createElement('p')
  sub.setAttribute('class', 'hero-sub')
  sub.setAttribute('data-hero-stagger', '')
  sub.style.setProperty('--stagger', '1')
  sub.setAttribute('data-px-snap', 'both')
  const tagline = document.createElement('span')
  tagline.setAttribute('class', 'hero-tagline')
  tagline.append(document.createTextNode('Hunting the Heavens by '))
  const byline = document.createElement('a')
  byline.setAttribute('class', 'byline')
  byline.setAttribute('href', '#how')
  byline.textContent = 'IBAC'
  tagline.append(byline)
  sub.append(tagline)
  for (const line of [
    'Tonight the campus becomes a star chart — a puzzle hunt run by IBAC, from first clue to last constellation.',
    'The sky is not above us. It is the one map we all still get lost in — beautifully.',
  ]) {
    const block = document.createElement('span')
    block.setAttribute('class', 'block')
    block.textContent = line
    sub.append(block)
  }
  heroCopy.append(sub)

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
    href: '#team-access',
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

  /* ---------------- team access (presentation only; RF05 wires auth) ---------------- */
  const authPanel = document.createElement('section')
  authPanel.setAttribute('id', 'team-access')
  authPanel.setAttribute('class', 'hero-auth')
  authPanel.setAttribute('aria-labelledby', 'team-access-title')
  authPanel.setAttribute('data-hero-stagger', '')
  authPanel.style.setProperty('--stagger', '4')
  authPanel.setAttribute('data-hero-quiet', '')
  heroBody.append(authPanel)

  const authTitle = document.createElement('h2')
  authTitle.setAttribute('id', 'team-access-title')
  authTitle.setAttribute('class', 'hero-auth__title')
  authTitle.textContent = 'Team access'
  authPanel.append(authTitle)

  const loginForm = document.createElement('form')
  loginForm.setAttribute('id', 'login-form')
  loginForm.setAttribute('data-auth-view', 'login')
  loginForm.setAttribute('class', 'hero-auth__form')
  loginForm.setAttribute('novalidate', '')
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
  loginForm.append(createButton({
    label: 'ENTER',
    variant: 'primary',
    type: 'submit',
    className: 'hero-auth__submit',
  }))
  loginForm.addEventListener('submit', onLoginSubmit)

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
  registerForm.append(createButton({
    label: 'REGISTER TEAM',
    variant: 'primary',
    type: 'submit',
    className: 'hero-auth__submit',
  }))
  registerForm.addEventListener('submit', onRegisterSubmit)

  const registerSwitch = document.createElement('div')
  registerSwitch.setAttribute('class', 'hero-auth__switch')
  registerSwitch.hidden = true
  const haveTeamLabel = document.createElement('span')
  haveTeamLabel.textContent = 'ALREADY HAVE A TEAM?'
  registerSwitch.append(haveTeamLabel)
  authPanel.append(registerSwitch)

  function showRegister() {
    loginForm.hidden = true
    loginSwitch.hidden = true
    registerForm.hidden = false
    registerSwitch.hidden = false
    try { registerJoinCode.input.focus() } catch { /* focus is best-effort */ }
  }

  function showLogin() {
    registerForm.hidden = true
    registerSwitch.hidden = true
    loginForm.hidden = false
    loginSwitch.hidden = false
    try { loginUsername.input.focus() } catch { /* focus is best-effort */ }
  }

  loginSwitch.append(createButton({
    label: 'REGISTER',
    variant: 'ghost',
    className: 'hero-auth__switch-btn',
    attrs: { 'data-auth-action': 'register' },
    onClick: showRegister,
  }))
  registerSwitch.append(createButton({
    label: 'BACK TO LOGIN',
    variant: 'ghost',
    className: 'hero-auth__switch-btn',
    attrs: { 'data-auth-action': 'login' },
    onClick: showLogin,
  }))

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

  root.append(createSiteFooter({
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
  }))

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
    if (heroField) heroField.stop()
    if (header.menuButton) header.menuButton.removeEventListener('click', syncGhostMenu)
    loginForm.removeEventListener('submit', onLoginSubmit)
    registerForm.removeEventListener('submit', onRegisterSubmit)
    header.destroy()
  }
}
