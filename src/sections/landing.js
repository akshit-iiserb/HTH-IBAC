/**
 * Landing placeholder for RF01 (header + placeholder main + footer on
 * the new design system). RF02 replaces the main stage with the full
 * hero (black-hole film + pixel-field title + auth panel) modeled on
 * the club-provided frontend/ folder.
 */
import { createButton } from '../components/button.js'
import { createPanel } from '../components/panel.js'
import { createSiteHeader } from '../components/site-header.js'
import { createSiteFooter } from '../components/site-footer.js'

const CARDS = [
  {
    eyebrow: 'Observe',
    title: 'Out under the real sky',
    body: 'Telescopes up and eyes adjusted. Guided hunts for planets, clusters and faint fuzzies — with IBAC volunteers at every eyepiece.',
  },
  {
    eyebrow: 'Discover',
    title: 'Stories the stars carry',
    body: 'Short talks, sky lore and the science of what you are actually looking at — from stellar nurseries to black holes.',
  },
  {
    eyebrow: 'Belong',
    title: 'Find your people',
    body: 'First-timers and seasoned observers alike. Bring a friend, borrow a telescope, leave with a star chart in your head.',
  },
]

export function renderLanding(root) {
  const skipLink = document.createElement('a')
  skipLink.setAttribute('class', 'skip-link')
  skipLink.setAttribute('href', '#main')
  skipLink.textContent = 'Skip to content'
  root.append(skipLink)

  const header = createSiteHeader({
    navLinks: [
      { label: 'About', href: '#about' },
      { label: 'Admin', href: '/admin', attrs: { 'data-link': '' } },
    ],
    action: { label: 'Register', href: '#register' },
  })
  root.append(header)

  const main = document.createElement('main')
  main.setAttribute('id', 'main')
  main.setAttribute('class', 'landing-stage')
  root.append(main)

  const section = document.createElement('section')
  section.setAttribute('class', 'wrap landing-stage__section')
  main.append(section)

  const eyebrow = document.createElement('p')
  eyebrow.setAttribute('class', 'landing-stage__eyebrow')
  eyebrow.textContent = 'IBAC — 2027'
  section.append(eyebrow)

  const heading = document.createElement('h1')
  heading.setAttribute('class', 'landing-stage__title')
  heading.textContent = 'Hunting the Heavens'
  section.append(heading)

  const lead = document.createElement('p')
  lead.setAttribute('class', 'landing-stage__lead')
  lead.textContent = 'The sky is not above us. It is the one map we all still get lost in — beautifully. Come find your way back, one star at a time. The pixel-field hero and team access arrive with the next stage of the rebuild.'
  section.append(lead)

  const ctaRow = document.createElement('div')
  ctaRow.setAttribute('class', 'landing-stage__ctas')
  ctaRow.setAttribute('id', 'register')
  ctaRow.append(createButton({
    label: 'Register interest',
    variant: 'primary',
    size: 'hero',
    icon: 'arrow-right',
    href: '#register',
  }))
  ctaRow.append(createButton({
    label: 'Admin console',
    variant: 'secondary',
    size: 'hero',
    icon: 'arrow-right',
    href: '/admin',
    attrs: { 'data-link': '' },
  }))
  section.append(ctaRow)

  const cardsSection = document.createElement('section')
  cardsSection.setAttribute('class', 'wrap landing-stage__cards')
  cardsSection.setAttribute('id', 'about')
  main.append(cardsSection)

  const cardRow = document.createElement('div')
  cardRow.setAttribute('class', 'landing-stage__card-row')
  for (const card of CARDS) {
    const paragraph = document.createElement('p')
    paragraph.textContent = card.body
    cardRow.append(createPanel({
      eyebrow: card.eyebrow,
      title: card.title,
      interactive: true,
      children: paragraph,
    }))
  }
  cardsSection.append(cardRow)

  root.append(createSiteFooter())

  return () => header.destroy()
}
