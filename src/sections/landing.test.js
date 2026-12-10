// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const authMock = vi.hoisted(() => ({
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  getSession: vi.fn(),
  onChange: vi.fn(),
}))

vi.mock('../lib/api/index.js', () => ({
  auth: authMock,
  isMockMode: () => true,
}))

import {
  renderLanding,
  validateLogin,
  validateRegistration,
} from './landing.js'

function mountLanding(options) {
  document.body.innerHTML = '<div id="app"></div>'
  renderLanding(document.getElementById('app'), options)
}

function fill(selector, value) {
  document.querySelector(selector).value = value
}

function submit(selector) {
  document.querySelector(selector).dispatchEvent(
    new Event('submit', { bubbles: true, cancelable: true }),
  )
}

function field(selector) {
  return document.querySelector(selector).closest('.field')
}

beforeEach(() => {
  vi.clearAllMocks()
  authMock.login.mockResolvedValue({ user: { displayName: 'Team Andromeda' } })
  authMock.register.mockResolvedValue({ user: { displayName: 'Team Andromeda' } })
})

describe('landing composition', () => {
  beforeEach(() => {
    mountLanding()
  })

  it('renders the stage, the wordmark and the team-access slot', () => {
    expect(document.querySelector('.site-header')).not.toBeNull()
    expect(document.querySelector('.site-footer')).not.toBeNull()
    expect(document.querySelectorAll('h1')).toHaveLength(1)

    const title = document.querySelector('h1')
    expect(title.textContent).toBe('Hunting the Heavens')
    const wordmark = title.querySelector('.landing__wordmark-canvas')
    expect(wordmark).not.toBeNull()
    expect(wordmark.getAttribute('aria-hidden')).toBe('true')
    expect(document.querySelector('.landing__field').getAttribute('aria-hidden')).toBe('true')

    expect(document.querySelector('.landing__tagline').textContent).toBe('a campus puzzle hunt')
    expect(document.querySelector('.landing__eyebrow').textContent).toBe('IBAC - 2027')

    expect(document.querySelector('#team-access')).not.toBeNull()
    expect(document.querySelector('#team-access .panel__title').textContent).toBe('Team access')
    expect(document.querySelector('#login-username')).not.toBeNull()
    expect(document.querySelector('#login-password').getAttribute('type')).toBe('password')
    expect(document.querySelector('#login-form .btn--primary').textContent).toBe('Enter')
    expect(document.querySelector('.landing__register-prompt').textContent).toBe('NEW TEAM?')
  })

  it('places the login panel before the register action in DOM order', () => {
    const login = document.querySelector('#login-form')
    const register = document.querySelector('[data-auth-action="register"]')
    expect(login).not.toBeNull()
    expect(register).not.toBeNull()
    expect(login.compareDocumentPosition(register) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('expands register in the same panel and returns to login', () => {
    const loginForm = document.querySelector('#login-form')
    const registerForm = document.querySelector('#register-form')
    const registerRow = document.querySelector('.landing__register')
    expect(registerForm.hidden).toBe(true)

    document.querySelector('[data-auth-action="register"]').click()

    expect(loginForm.hidden).toBe(true)
    expect(registerForm.hidden).toBe(false)
    expect(registerRow.hidden).toBe(true)
    expect(document.activeElement).toBe(document.querySelector('#register-join-code'))

    for (const name of ['joinCode', 'teamName', 'username', 'password', 'confirmPassword']) {
      expect(registerForm.querySelector(`[name="${name}"]`)).not.toBeNull()
    }
    const passwords = [...registerForm.querySelectorAll('input[type="password"]')]
    expect(passwords).toHaveLength(2)

    document.querySelector('[data-auth-action="login"]').click()

    expect(loginForm.hidden).toBe(false)
    expect(registerForm.hidden).toBe(true)
    expect(registerRow.hidden).toBe(false)
    expect(document.activeElement).toBe(document.querySelector('#login-username'))
  })

  it('mounts a static hero under reduced motion without failing', () => {
    const media = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    try {
      mountLanding()
      expect(document.querySelector('.landing__field')).not.toBeNull()
      expect(document.querySelector('.landing__wordmark-canvas')).not.toBeNull()
    } finally {
      media.mockRestore()
    }
  })
})

describe('auth validation', () => {
  it('accepts a well-formed registration and normalizes the username', () => {
    const result = validateRegistration({
      joinCode: ' HTH2027 ',
      teamName: ' Team Andromeda ',
      username: ' Demo-Team_1 ',
      password: 'password-1',
      confirmPassword: 'password-1',
    })
    expect(result).toEqual({ valid: true, errors: {} })
  })

  it('rejects bad usernames, short passwords and a mismatched confirmation', () => {
    const result = validateRegistration({
      joinCode: 'HTH2027',
      teamName: 'Team Andromeda',
      username: 'Bad Name!',
      password: 'short',
      confirmPassword: 'different',
    })
    expect(result.valid).toBe(false)
    expect(result.errors.username).toMatch(/a-z, 0-9/)
    expect(result.errors.password).toMatch(/8 characters/)
    expect(result.errors.confirmPassword).toBe('Passwords do not match.')
  })

  it('requires both login fields', () => {
    expect(validateLogin({ username: ' ', password: '' }).errors).toEqual({
      username: 'Enter your username.',
      password: 'Enter your password.',
    })
  })
})

describe('team auth forms', () => {
  beforeEach(() => {
    mountLanding()
  })

  it('rejects a bad username without calling the API', () => {
    document.querySelector('[data-auth-action="register"]').click()
    fill('#register-join-code', 'HTH2027')
    fill('#register-team-name', 'Team Andromeda')
    fill('#register-username', 'no spaces!')
    fill('#register-password', 'password-1')
    fill('#register-confirm-password', 'password-1')

    submit('#register-form')

    expect(authMock.register).not.toHaveBeenCalled()
    expect(field('#register-username').classList.contains('field--error')).toBe(true)
    expect(field('#register-username').querySelector('.field__error').textContent).toMatch(/3-32/)
    expect(document.querySelector('#register-username').getAttribute('aria-invalid')).toBe('true')
  })

  it('rejects a short password without calling the API', () => {
    document.querySelector('[data-auth-action="register"]').click()
    fill('#register-join-code', 'HTH2027')
    fill('#register-team-name', 'Team Andromeda')
    fill('#register-username', 'team-andromeda')
    fill('#register-password', 'short')
    fill('#register-confirm-password', 'short')

    submit('#register-form')

    expect(authMock.register).not.toHaveBeenCalled()
    expect(field('#register-password').querySelector('.field__error').textContent).toMatch(/8/)
  })

  it('rejects a mismatched confirmation without calling the API', () => {
    document.querySelector('[data-auth-action="register"]').click()
    fill('#register-join-code', 'HTH2027')
    fill('#register-team-name', 'Team Andromeda')
    fill('#register-username', 'team-andromeda')
    fill('#register-password', 'password-1')
    fill('#register-confirm-password', 'password-2')

    submit('#register-form')

    expect(authMock.register).not.toHaveBeenCalled()
    expect(field('#register-confirm-password').querySelector('.field__error').textContent).toBe(
      'Passwords do not match.',
    )
  })

  it('does not call login when the fields are empty', () => {
    submit('#login-form')
    expect(authMock.login).not.toHaveBeenCalled()
    expect(field('#login-username').classList.contains('field--error')).toBe(true)
    expect(field('#login-password').classList.contains('field--error')).toBe(true)
  })

  it('registers with normalized values and reports the session', async () => {
    const onAuthenticated = vi.fn()
    mountLanding({ onAuthenticated })
    document.querySelector('[data-auth-action="register"]').click()
    fill('#register-join-code', ' HTH2027 ')
    fill('#register-team-name', ' Team Andromeda ')
    fill('#register-username', ' Demo-Team ')
    fill('#register-password', 'password-1')
    fill('#register-confirm-password', 'password-1')

    submit('#register-form')

    await vi.waitFor(() => expect(authMock.register).toHaveBeenCalledOnce())
    expect(authMock.register).toHaveBeenCalledWith({
      joinCode: 'HTH2027',
      teamName: 'Team Andromeda',
      username: 'demo-team',
      password: 'password-1',
    })
    await vi.waitFor(() => expect(onAuthenticated).toHaveBeenCalledOnce())
  })

  it('disables the form while a request is in flight', async () => {
    let resolveLogin
    authMock.login.mockReturnValueOnce(new Promise((resolve) => { resolveLogin = resolve }))
    fill('#login-username', 'demo-andromeda')
    fill('#login-password', 'demo-password-1')

    submit('#login-form')

    const form = document.querySelector('#login-form')
    expect(form.getAttribute('aria-busy')).toBe('true')
    expect(document.querySelector('#login-username').disabled).toBe(true)
    expect(form.querySelector('.btn--primary').disabled).toBe(true)

    resolveLogin({ user: { displayName: 'Team Andromeda' } })
    await vi.waitFor(() => expect(form.getAttribute('aria-busy')).toBe('false'))
    expect(document.querySelector('#login-username').disabled).toBe(false)
  })

  it('announces a server error in the live region and re-enables the form', async () => {
    authMock.login.mockRejectedValueOnce(new Error('raw supabase message'))
    fill('#login-username', 'demo-andromeda')
    fill('#login-password', 'wrong-password')

    submit('#login-form')

    const status = document.querySelector('.landing__status')
    await vi.waitFor(() => expect(status.textContent).toContain('Could not sign in'))
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.textContent).not.toContain('raw supabase message')
    expect(status.dataset.tone).toBe('error')
    expect(document.querySelector('#login-form .btn--primary').disabled).toBe(false)
  })
})
