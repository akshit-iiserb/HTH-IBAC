/**
 * Game settings (T21, SPEC 4.1/5.4/7, ACCEPTANCE 4): event name,
 * registration open/closed, campus-map image + dimensions, and join-code
 * rotation.
 *
 * Reads and writes go only through the admin adapter (`admin.getConfig` /
 * `admin.setConfig` / `admin.rotateJoinCode` in `../lib/api/index.js`) —
 * Supabase mode writes through the T13 RPCs, never direct `game_config`
 * writes; mock mode writes the shared config store the contestant reads.
 *
 * The current join code is never displayed, fetched for display, or kept
 * after submit: the rotation panel only collects a *new* code (twice),
 * confirms with a dialog stating the old code stops working immediately,
 * clears both fields on success, and announces without the code anywhere
 * in status text, toasts, or the audit detail (the adapter logs key names
 * only).
 *
 * Load/save patterns copy RF15–RF20: skeleton / error+retry / empty
 * states, dual aria-live (visible status + screen-reader region), inline
 * field errors from the shared input primitive, busy-guarded saves that
 * write only changed keys one at a time, and a destructive confirm dialog
 * whose Escape/scrim close is blocked while a rotation is in flight.
 *
 * RF12 realtime (T22): debounced `admin:overview` hints call
 * `refetchSettingsSilent()` (hints only — the refetch re-reads through the
 * adapter). The silent refetch skips while a save/rotation is in flight,
 * the confirm dialog is open, or the form holds unsaved edits (including a
 * typed new join code), so a background refresh can never clobber work.
 * The 30s interval + focus fallback always runs alongside realtime via
 * `wireRealtimeRefetch`, matching the other admin screens.
 */
import { admin, realtime } from '../lib/api/index.js'
import { ADMIN_OVERVIEW_CHANNEL, wireRealtimeRefetch } from '../lib/api/realtime.js'
import { createButton } from '../components/button.js'
import { createDialog } from '../components/dialog.js'
import { createIcon } from '../components/icon.js'
import { createInput } from '../components/input.js'
import { createSkeleton } from '../components/skeleton.js'
import { showToast } from '../components/toast.js'

/** Fallback period; realtime (RF12) makes updates instant alongside it. */
export const SETTINGS_REFRESH_MS = 30_000

const CONFIG_LOAD_ERROR = 'Could not load game settings. Check your connection and retry.'
const CONFIG_SAVE_ERROR = 'Could not save these settings. Check the details and try again.'
const ROTATE_ERROR = 'Could not rotate the join code. Check the new code and try again.'

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.setAttribute('class', className)
  if (text != null) node.textContent = String(text)
  return node
}

/* ------------------------------------------------------------------ */
/* Validation (mirrors the adapter/SQL whitelist rules in the screen)  */
/* ------------------------------------------------------------------ */

function pick(values, snake, camel) {
  if (!values || typeof values !== 'object') return undefined
  if (snake in values) return values[snake]
  if (camel && camel in values) return values[camel]
  return undefined
}

function positiveIntegerError(raw, label) {
  const text = String(raw ?? '').trim()
  if (!text) return `${label} must be a positive whole number.`
  if (!/^\d+$/.test(text) || Number(text) <= 0) return `${label} must be a positive whole number.`
  return ''
}

/**
 * Inline errors for the settings form, keyed by config key ('' = valid).
 * @param {object} values snake_case or camelCase settings values
 */
export function validateSettingsValues(values = {}) {
  const eventName = String(pick(values, 'event_name', 'eventName') ?? '').trim()
  const mapUrl = String(pick(values, 'map_image_url', 'mapImageUrl') ?? '').trim()
  return {
    event_name: eventName ? '' : 'Give the event a name.',
    registration_open: '',
    map_image_url: !mapUrl
      ? 'Give the map an image URL.'
      : /\s/.test(mapUrl)
        ? 'The map image URL must not contain spaces.'
        : '',
    map_width: positiveIntegerError(pick(values, 'map_width', 'mapWidth'), 'Map width'),
    map_height: positiveIntegerError(pick(values, 'map_height', 'mapHeight'), 'Map height'),
  }
}

/**
 * Inline errors for join-code rotation, keyed by form field ('' = valid).
 * Accepts `{ newCode, confirmCode }` (also `join_code`/`confirm_join_code`).
 */
export function validateJoinCodeRotation(values = {}) {
  const next = String(pick(values, 'new_code', 'newCode') ?? pick(values, 'join_code', 'joinCode') ?? '').trim()
  const confirm = String(
    pick(values, 'confirm_code', 'confirmCode') ?? pick(values, 'confirm_join_code', 'confirmJoinCode') ?? '',
  ).trim()
  return {
    join_code:
      next.length < 6
        ? 'The new join code needs at least 6 characters.'
        : next.length > 128
          ? 'The new join code is too long.'
          : '',
    confirm_join_code: !confirm
      ? 'Confirm the new join code.'
      : confirm !== next
        ? 'The codes do not match.'
        : '',
  }
}

/**
 * Normalize an adapter config payload (snake_case contract, camelCase
 * tolerated) to typed settings values; missing keys become null.
 */
export function normalizeSettingsConfig(payload) {
  if (!payload || typeof payload !== 'object') return null
  const textOrNull = (value) => {
    if (value == null) return null
    const text = String(value).trim()
    return text ? text : null
  }
  const intOrNull = (value) => {
    if (value == null || value === '') return null
    const number = Number(value)
    return Number.isInteger(number) && number > 0 ? number : null
  }
  const registrationRaw = pick(payload, 'registration_open', 'registrationOpen')
  return {
    event_name: textOrNull(pick(payload, 'event_name', 'eventName')),
    registration_open:
      registrationRaw == null ? null : registrationRaw === true || registrationRaw === 'true',
    map_image_url: textOrNull(pick(payload, 'map_image_url', 'mapImageUrl')),
    map_width: intOrNull(pick(payload, 'map_width', 'mapWidth')),
    map_height: intOrNull(pick(payload, 'map_height', 'mapHeight')),
  }
}

function isEmptyConfig(config) {
  return (
    !config ||
    (config.event_name == null &&
      config.registration_open == null &&
      config.map_image_url == null &&
      config.map_width == null &&
      config.map_height == null)
  )
}

/* ------------------------------------------------------------------ */
/* Screen                                                              */
/* ------------------------------------------------------------------ */

export function renderSettings(container) {
  let disposed = false
  let loadVersion = 0
  let inFlight = null
  let hasLoaded = false
  let saved = null
  let saveBusy = false
  let rotateBusy = false
  let dialog = null
  let dialogOpen = false
  let busyBlockers = null

  // Live form controls (rebuilt by renderForm; handlers close over these).
  let form = null
  let eventField = null
  let mapUrlField = null
  let mapWidthField = null
  let mapHeightField = null
  let registrationInput = null
  let registrationHint = null
  let registrationState = null
  let mapPreviewWrap = null
  let mapPreviewImg = null
  let mapFileField = null
  let mapUploadButton = null
  let mapUploadBusy = false
  let saveButton = null
  let formError = null
  let newCodeField = null
  let confirmCodeField = null
  let rotateButton = null

  container.replaceChildren()

  const section = el('section', 'admin-settings')
  section.setAttribute('data-admin-settings', '')
  section.setAttribute('aria-busy', 'false')
  container.append(section)

  const live = el('p', 'sr-only')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('data-settings-live', '')

  const head = el('div', 'admin-settings__head')
  const headings = el('div', 'admin-settings__headings')
  headings.append(el('p', 'admin-settings__eyebrow', 'Control Room'))
  const heading = el('h1', 'admin-settings__title', 'Game settings')
  heading.setAttribute('tabindex', '-1')
  headings.append(heading)
  headings.append(
    el(
      'p',
      'admin-settings__lead',
      'The event name, registration and campus map teams see — saved live, no redeploy. The join code itself is never shown here.',
    ),
  )
  head.append(headings)

  const refreshButton = createButton({
    label: 'Refresh',
    variant: 'secondary',
    attrs: { 'data-action': 'refresh-settings' },
    onClick: () => { void load() },
  })
  const headActions = el('div', 'admin-settings__actions')
  headActions.append(refreshButton)
  head.append(headActions)

  const status = el('p', 'admin-settings__status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('data-settings-status', '')
  status.hidden = true

  const body = el('div', 'admin-settings__body')
  body.setAttribute('data-settings-body', '')

  section.append(live, head, status, body)

  function setLive(message) {
    live.textContent = message || ''
  }

  function setStatus(message, { error = false } = {}) {
    status.textContent = message || ''
    status.hidden = !message
    status.classList.toggle('is-error', error)
  }

  function setBusyLoad(next) {
    refreshButton.disabled = next
    refreshButton.textContent = next ? 'Refreshing…' : 'Refresh'
    section.setAttribute('aria-busy', String(next))
  }

  /* ------------------------------ states ------------------------------ */

  function renderLoading() {
    body.replaceChildren()
    const wrap = el('div', 'admin-settings__loading')
    wrap.setAttribute('data-settings-loading', '')
    wrap.setAttribute('aria-busy', 'true')
    const label = el('p', 'admin-settings__loading-label', 'Acquiring signal…')
    label.setAttribute('role', 'status')
    wrap.append(
      label,
      createSkeleton({
        lines: 3,
        count: 2,
        label: 'Loading game settings',
        className: 'admin-settings__skeleton',
      }),
    )
    body.append(wrap)
    setLive('Loading game settings…')
  }

  function renderError() {
    body.replaceChildren()
    const panel = el('article', 'hth-panel admin-settings__error')
    panel.setAttribute('data-settings-error', '')
    const glyph = el('span', 'admin-settings__error-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('info'))
    panel.append(glyph, el('h2', 'admin-settings__error-title', 'Signal lost'))
    panel.append(
      el('p', 'admin-settings__error-body', 'Signal lost. Check your connection and retry.'),
    )
    const row = el('div', 'admin-settings__error-actions')
    row.append(createButton({
      label: 'Retry',
      variant: 'primary',
      attrs: { 'data-action': 'retry-settings' },
      onClick: () => { void load() },
    }))
    panel.append(row)
    body.append(panel)
    setStatus(CONFIG_LOAD_ERROR, { error: true })
    setLive('Signal lost. Check your connection and retry.')
  }

  function renderEmpty() {
    hasLoaded = true
    body.replaceChildren()
    const panel = el('article', 'hth-panel admin-settings__empty')
    panel.setAttribute('data-settings-empty', '')
    const glyph = el('span', 'admin-settings__empty-glyph')
    glyph.setAttribute('aria-hidden', 'true')
    glyph.append(createIcon('star'))
    panel.append(glyph, el('h2', 'admin-settings__empty-title', 'No settings yet'))
    panel.append(
      el(
        'p',
        'admin-settings__empty-body',
        'No game settings were found. Reload to try again — settings appear here once the hunt is seeded.',
      ),
    )
    const row = el('div', 'admin-settings__error-actions')
    row.append(createButton({
      label: 'Reload settings',
      variant: 'primary',
      attrs: { 'data-action': 'retry-settings' },
      onClick: () => { void load() },
    }))
    panel.append(row)
    body.append(panel)
    setStatus('No game settings found.')
    setLive('No game settings found.')
  }

  /* --------------------------- form helpers --------------------------- */

  function updateRegistrationCopy() {
    if (!registrationInput) return
    const open = registrationInput.checked
    if (registrationHint) {
      registrationHint.textContent = open
        ? 'Registration is open. New teams can join with the join code.'
        : 'Registration is closed. New teams cannot register until you reopen it; existing teams can still sign in.'
    }
    if (registrationState) registrationState.textContent = open ? 'Open' : 'Closed'
  }

  function updateMapPreview() {
    if (!mapPreviewWrap || !mapPreviewImg || !mapUrlField) return
    const url = String(mapUrlField.input.value ?? '').trim()
    const width = Number(String(mapWidthField?.input.value ?? '').trim())
    const height = Number(String(mapHeightField?.input.value ?? '').trim())
    mapPreviewWrap.hidden = !url
    if (url) mapPreviewImg.setAttribute('src', url)
    else mapPreviewImg.removeAttribute('src')
    const ratio =
      Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0
        ? `${width} / ${height}`
        : ''
    if (ratio) mapPreviewWrap.style.aspectRatio = ratio
    else mapPreviewWrap.style.removeProperty('aspect-ratio')
  }

  function detectImageDimensions(file) {
    return new Promise((resolve) => {
      try {
        if (
          typeof URL === 'undefined'
          || typeof URL.createObjectURL !== 'function'
          || typeof Image === 'undefined'
          || !file
        ) {
          resolve(null)
          return
        }
        const objectUrl = URL.createObjectURL(file)
        const img = new Image()
        const cleanup = () => {
          clearTimeout(timer)
          try { URL.revokeObjectURL(objectUrl) } catch { /* already gone */ }
        }
        const timer = setTimeout(() => { cleanup(); resolve(null) }, 1500)
        img.onload = () => {
          const dims =
            img.naturalWidth > 0 && img.naturalHeight > 0
              ? { width: img.naturalWidth, height: img.naturalHeight }
              : null
          cleanup()
          resolve(dims)
        }
        img.onerror = () => { cleanup(); resolve(null) }
        img.src = objectUrl
      } catch {
        resolve(null)
      }
    })
  }

  function setMapUploadBusy(next) {
    mapUploadBusy = next
    if (mapFileField?.input) mapFileField.input.disabled = next
    if (mapUploadButton) {
      mapUploadButton.disabled = next
      mapUploadButton.textContent = next ? 'Uploading…' : 'Upload map image'
    }
    if (form) form.setAttribute('aria-busy', String(next))
  }

  async function onUploadMap() {
    if (disposed || mapUploadBusy || saveBusy) return
    const file = mapFileField?.input?.files?.[0] ?? null
    if (!file) {
      const message = 'Choose a map image file first.'
      mapFileField?.setError(message)
      setLive(message)
      try { mapFileField?.input?.focus() } catch { /* detached control */ }
      return
    }
    mapFileField.clearError()
    if (formError) {
      formError.textContent = ''
      formError.hidden = true
    }
    setMapUploadBusy(true)
    try {
      const result = await admin.uploadMedia({ ownerKind: 'map', file })
      const url = String(result?.url ?? '').trim()
      if (!url) throw new Error('upload returned no URL')
      if (disposed) return
      mapUrlField.input.value = url
      mapUrlField.clearError()
      const dims = await detectImageDimensions(file)
      if (disposed) return
      if (dims) {
        mapWidthField.input.value = String(dims.width)
        mapHeightField.input.value = String(dims.height)
      }
      updateMapPreview()
      const message = 'Map uploaded. Click Save settings to publish it.'
      setStatus(message)
      setLive(message)
      showToast('Map image uploaded.')
    } catch (error) {
      if (disposed) return
      const message = 'Could not upload this map image. Check the file and try again.'
      if (formError) {
        formError.textContent = message
        formError.hidden = false
      }
      setStatus(message, { error: true })
      setLive(message)
    } finally {
      if (!disposed) setMapUploadBusy(false)
    }
  }

  function setSaveBusy(next) {
    saveBusy = next
    for (const control of [eventField, mapUrlField, mapWidthField, mapHeightField]) {
      if (control?.input) control.input.disabled = next
    }
    if (registrationInput) registrationInput.disabled = next
    if (saveButton) {
      saveButton.disabled = next
      saveButton.textContent = next ? 'Saving…' : 'Save settings'
    }
    if (rotateButton) rotateButton.disabled = next
    if (mapFileField?.input) mapFileField.input.disabled = next
    if (mapUploadButton) mapUploadButton.disabled = next
    if (form) form.setAttribute('aria-busy', String(next))
  }

  function setRotateBusy(next) {
    rotateBusy = next
    if (newCodeField?.input) newCodeField.input.disabled = next
    if (confirmCodeField?.input) confirmCodeField.input.disabled = next
    if (rotateButton) rotateButton.disabled = next
  }

  function fieldForKey(key) {
    if (key === 'event_name') return eventField
    if (key === 'map_image_url') return mapUrlField
    if (key === 'map_width') return mapWidthField
    if (key === 'map_height') return mapHeightField
    return null
  }

  function focusFirstInvalid(errors) {
    const order = [
      ['event_name', eventField],
      ['map_image_url', mapUrlField],
      ['map_width', mapWidthField],
      ['map_height', mapHeightField],
      ['join_code', newCodeField],
      ['confirm_join_code', confirmCodeField],
    ]
    for (const [key, field] of order) {
      if (errors?.[key] && field?.input) {
        try { field.input.focus() } catch { /* detached control */ }
        return
      }
    }
  }

  /* ------------------------------ save flow ------------------------------ */

  async function onSave(event) {
    event.preventDefault()
    if (disposed || saveBusy) return

    const raw = {
      event_name: String(eventField.input.value ?? '').trim(),
      registration_open: Boolean(registrationInput.checked),
      map_image_url: String(mapUrlField.input.value ?? '').trim(),
      map_width: String(mapWidthField.input.value ?? '').trim(),
      map_height: String(mapHeightField.input.value ?? '').trim(),
    }
    const errors = validateSettingsValues(raw)
    for (const key of ['event_name', 'map_image_url', 'map_width', 'map_height']) {
      fieldForKey(key)?.setError(errors[key] || '')
    }
    if (formError) {
      formError.textContent = ''
      formError.hidden = true
    }
    if (Object.values(errors).some(Boolean)) {
      setStatus('Check the highlighted fields, then save again.', { error: true })
      setLive('Check the highlighted fields, then save again.')
      focusFirstInvalid(errors)
      return
    }

    const values = {
      event_name: raw.event_name,
      registration_open: raw.registration_open,
      map_image_url: raw.map_image_url,
      map_width: Number(raw.map_width),
      map_height: Number(raw.map_height),
    }
    const changedKeys = ['event_name', 'registration_open', 'map_image_url', 'map_width', 'map_height'].filter(
      (key) => !saved || saved[key] !== values[key],
    )

    setSaveBusy(true)
    try {
      // One whitelisted key per RPC call; the snapshot advances per success
      // so a mid-save failure never re-sends already-saved keys.
      for (const key of changedKeys) {
        await admin.setConfig(key, values[key])
        if (disposed) return
        saved = { ...(saved ?? {}), [key]: values[key] }
      }
    } catch (error) {
      if (disposed) return
      setSaveBusy(false)
      const field = error?.field ? fieldForKey(String(error.field)) : null
      const message = field ? String(error.message || CONFIG_SAVE_ERROR) : CONFIG_SAVE_ERROR
      if (field) field.setError(message)
      else if (formError) {
        formError.textContent = message
        formError.hidden = false
      }
      setStatus(message, { error: true })
      setLive(message)
      if (field?.input) {
        try { field.input.focus() } catch { /* detached control */ }
      }
      return
    }
    if (disposed) return
    setSaveBusy(false)
    setStatus('Game settings saved.')
    setLive('Game settings saved.')
    showToast('Game settings saved.')

    // Refetch so the form (and map preview) reflect what the store holds.
    try {
      const fresh = normalizeSettingsConfig(await admin.getConfig())
      if (disposed || !fresh || isEmptyConfig(fresh)) return
      saved = fresh
      if (eventField) eventField.input.value = fresh.event_name ?? ''
      if (registrationInput) registrationInput.checked = fresh.registration_open === true
      if (mapUrlField) mapUrlField.input.value = fresh.map_image_url ?? ''
      if (mapWidthField) mapWidthField.input.value = fresh.map_width == null ? '' : String(fresh.map_width)
      if (mapHeightField) mapHeightField.input.value = fresh.map_height == null ? '' : String(fresh.map_height)
      updateRegistrationCopy()
      updateMapPreview()
    } catch { /* the save itself already succeeded */ }
  }

  /* --------------------------- rotation flow --------------------------- */

  function removeBusyBlockers() {
    if (!busyBlockers) return
    document.removeEventListener('keydown', busyBlockers.onKeydown, true)
    busyBlockers.dialog.removeEventListener('click', busyBlockers.onClick, true)
    busyBlockers = null
  }

  function installBusyBlockers(currentDialog) {
    if (busyBlockers) return
    const onKeydown = (clickEvent) => {
      if (rotateBusy && clickEvent.key === 'Escape') {
        clickEvent.preventDefault()
        clickEvent.stopPropagation()
      }
    }
    const onClick = (clickEvent) => {
      if (rotateBusy) {
        clickEvent.preventDefault()
        clickEvent.stopPropagation()
      }
    }
    document.addEventListener('keydown', onKeydown, true)
    currentDialog.addEventListener('click', onClick, true)
    busyBlockers = { dialog: currentDialog, onKeydown, onClick }
  }

  function openRotateDialog() {
    if (disposed || saveBusy || rotateBusy || dialogOpen) return

    const errors = validateJoinCodeRotation({
      newCode: String(newCodeField.input.value ?? ''),
      confirmCode: String(confirmCodeField.input.value ?? ''),
    })
    newCodeField.setError(errors.join_code || '')
    confirmCodeField.setError(errors.confirm_join_code || '')
    if (errors.join_code || errors.confirm_join_code) {
      setStatus('Check the highlighted fields, then try again.', { error: true })
      setLive('Check the highlighted fields, then try again.')
      focusFirstInvalid(errors)
      return
    }

    const wrap = el('div', 'admin-settings-rotate')
    wrap.append(
      el(
        'p',
        'admin-settings-rotate__consequence',
        'Rotating replaces the join code immediately: the old code stops working right away and only the new code will register teams. The current code is never shown here.',
      ),
    )
    wrap.append(
      el(
        'p',
        'admin-settings-rotate__note',
        'Share the new code with teams through your usual channel. Existing teams stay signed in.',
      ),
    )

    const rotateError = el('p', 'admin-settings-rotate__error')
    rotateError.setAttribute('role', 'alert')
    rotateError.setAttribute('data-settings-rotate-error', '')
    rotateError.hidden = true
    wrap.append(rotateError)

    let confirmButton = null
    let cancelButton = null

    function setDialogBusy(next) {
      if (confirmButton) {
        confirmButton.disabled = next
        confirmButton.textContent = next ? 'Rotating…' : 'Rotate code'
      }
      if (cancelButton) cancelButton.disabled = next
      const current = dialog
      if (current) {
        try { current.closeButton.disabled = next } catch { /* detached control */ }
        try { current.panel.setAttribute('aria-busy', String(next)) } catch { /* detached panel */ }
      }
      if (next && current) installBusyBlockers(current)
      else removeBusyBlockers()
    }

    async function confirmRotate() {
      if (disposed || rotateBusy || !dialog) return
      const code = String(newCodeField?.input.value ?? '').trim()
      const again = validateJoinCodeRotation({
        newCode: code,
        confirmCode: String(confirmCodeField?.input.value ?? ''),
      })
      newCodeField?.setError(again.join_code || '')
      confirmCodeField?.setError(again.confirm_join_code || '')
      if (again.join_code || again.confirm_join_code) {
        focusFirstInvalid(again)
        return
      }

      const currentDialog = dialog
      rotateError.textContent = ''
      rotateError.hidden = true
      setRotateBusy(true)
      setDialogBusy(true)

      try {
        await admin.rotateJoinCode(code)
      } catch {
        if (disposed) return
        setRotateBusy(false)
        setDialogBusy(false)
        rotateError.textContent = ROTATE_ERROR
        rotateError.hidden = false
        setStatus(ROTATE_ERROR, { error: true })
        setLive(ROTATE_ERROR)
        try { confirmButton?.focus() } catch { /* detached control */ }
        return
      }

      // The code's only job is done: clear both fields before anything
      // else renders, so it cannot linger in DOM, state or a screenshot.
      if (newCodeField) newCodeField.input.value = ''
      if (confirmCodeField) confirmCodeField.input.value = ''
      setRotateBusy(false)
      setDialogBusy(false)
      if (disposed) return
      try { currentDialog.hide() } catch { /* dialog already gone */ }
      const message = 'Join code rotated. The old code no longer works.'
      setStatus(message)
      setLive(message)
      showToast(message)
      try { heading.focus() } catch { /* detached control */ }
    }

    cancelButton = createButton({
      label: 'Cancel',
      variant: 'secondary',
      attrs: { 'data-action': 'cancel-rotate-join-code' },
      onClick: () => {
        if (rotateBusy) return
        dialog?.hide()
      },
    })
    confirmButton = createButton({
      label: 'Rotate code',
      variant: 'destructive',
      className: 'admin-settings-rotate__confirm',
      attrs: { 'data-action': 'confirm-rotate-join-code' },
      onClick: () => { void confirmRotate() },
    })
    const actions = el('div', 'admin-settings-rotate__actions')
    actions.append(cancelButton, confirmButton)
    wrap.append(actions)

    const created = createDialog({
      title: 'Rotate join code',
      children: wrap,
      className: 'admin-settings-dialog-scrim',
      panelClassName: 'admin-settings-dialog',
      onClose: () => {
        dialogOpen = false
        if (dialog === created) dialog = null
        removeBusyBlockers()
      },
    })
    created.setAttribute('data-settings-rotate-dialog', '')
    dialog = created

    section.append(created)
    dialogOpen = true
    created.show()
    try { cancelButton.focus() } catch { /* detached control */ }
  }

  /* ------------------------------ form ------------------------------ */

  function renderForm(config) {
    hasLoaded = true
    saved = config
    body.replaceChildren()

    const panel = el('article', 'hth-panel admin-settings__panel')
    panel.setAttribute('data-settings-panel', '')

    form = el('form', 'admin-settings__form')
    form.setAttribute('data-settings-form', '')
    form.setAttribute('novalidate', '')
    form.setAttribute('aria-busy', 'false')

    eventField = createInput({
      label: 'Event name',
      name: 'eventName',
      type: 'text',
      value: config.event_name ?? '',
      placeholder: 'Hunting the Heavens 2027',
      hint: 'Shown to teams as the hunt name.',
      attrs: { 'data-settings-event-name': '' },
    })
    eventField.input.addEventListener('input', () => {
      if (!disposed) eventField.clearError()
    })

    // Registration toggle (checkbox + consequence copy that follows it).
    const registrationField = el('div', 'admin-settings__check-field')
    const registrationLabel = el('label', 'admin-settings__check')
    registrationInput = el('input', 'admin-settings__check-input')
    registrationInput.setAttribute('type', 'checkbox')
    registrationInput.setAttribute('name', 'registrationOpen')
    registrationInput.setAttribute('data-settings-registration-open', '')
    registrationInput.checked = config.registration_open === true
    registrationLabel.append(
      registrationInput,
      el('span', 'admin-settings__check-label', 'Registration open'),
    )
    registrationState = el('span', 'admin-settings__check-state', '')
    registrationState.setAttribute('data-settings-registration-state', '')
    registrationHint = el('p', 'admin-settings__field-hint', '')
    registrationHint.setAttribute('id', 'admin-settings-registration-hint')
    registrationInput.setAttribute('aria-describedby', 'admin-settings-registration-hint')
    registrationHint.setAttribute('data-settings-registration-hint', '')
    registrationInput.addEventListener('change', () => {
      if (!disposed) updateRegistrationCopy()
    })
    registrationField.append(registrationLabel, registrationState, registrationHint)

    mapUrlField = createInput({
      label: 'Map image URL',
      name: 'mapImageUrl',
      type: 'text',
      value: config.map_image_url ?? '',
      placeholder: '/map-placeholder.svg or https://…',
      hint: 'The campus map image teams see in the constellation overlay.',
      attrs: { 'data-settings-map-image-url': '' },
    })
    mapUrlField.input.addEventListener('input', () => {
      if (disposed) return
      mapUrlField.clearError()
      updateMapPreview()
    })

    mapPreviewWrap = el('div', 'admin-settings__map-preview')
    mapPreviewWrap.setAttribute('data-settings-map-preview-wrap', '')
    mapPreviewImg = document.createElement('img')
    mapPreviewImg.setAttribute('class', 'admin-settings__map-preview-img')
    mapPreviewImg.setAttribute('data-settings-map-preview', '')
    mapPreviewImg.setAttribute('alt', 'Current map preview')
    mapPreviewImg.setAttribute('loading', 'lazy')
    mapPreviewImg.addEventListener('error', () => {
      if (mapPreviewWrap) mapPreviewWrap.hidden = true
    })
    mapPreviewWrap.append(mapPreviewImg)

    mapFileField = createInput({
      label: 'Upload map image',
      name: 'mapImageFile',
      type: 'file',
      hint: 'Uploads to storage, then fills the URL and dimensions below — click Save settings to publish.',
      attrs: { 'data-settings-map-file': '', accept: 'image/*' },
    })
    mapFileField.input.addEventListener('change', () => {
      if (!disposed) mapFileField.clearError()
    })
    mapUploadButton = createButton({
      label: 'Upload map image',
      variant: 'secondary',
      type: 'button',
      className: 'admin-settings__map-upload-btn',
      attrs: { 'data-action': 'upload-map' },
      onClick: () => { void onUploadMap() },
    })
    const mapUploadRow = el('div', 'admin-settings__map-upload')
    mapUploadRow.append(mapFileField, mapUploadButton)

    mapWidthField = createInput({
      label: 'Map width',
      name: 'mapWidth',
      type: 'number',
      value: config.map_width == null ? '' : String(config.map_width),
      placeholder: '1600',
      hint: 'Image width in pixels — a positive whole number.',
      className: 'admin-settings__dimension-field',
      attrs: { 'data-settings-map-width': '', min: '1', step: '1', inputmode: 'numeric' },
    })
    mapHeightField = createInput({
      label: 'Map height',
      name: 'mapHeight',
      type: 'number',
      value: config.map_height == null ? '' : String(config.map_height),
      placeholder: '1000',
      hint: 'Image height in pixels — a positive whole number.',
      className: 'admin-settings__dimension-field',
      attrs: { 'data-settings-map-height': '', min: '1', step: '1', inputmode: 'numeric' },
    })
    for (const dimensionField of [mapWidthField, mapHeightField]) {
      dimensionField.input.addEventListener('input', () => {
        if (disposed) return
        dimensionField.clearError()
        updateMapPreview()
      })
    }
    const dimensions = el('div', 'admin-settings__dimensions')
    dimensions.append(mapWidthField, mapHeightField)

    formError = el('p', 'admin-settings__form-error')
    formError.setAttribute('role', 'alert')
    formError.setAttribute('data-settings-form-error', '')
    formError.hidden = true

    saveButton = createButton({
      label: 'Save settings',
      variant: 'primary',
      type: 'submit',
      className: 'admin-settings__save',
      attrs: { 'data-action': 'save-settings' },
    })
    const formActions = el('div', 'admin-settings__form-actions')
    formActions.append(saveButton)

    form.append(eventField, registrationField, mapUrlField, mapUploadRow, mapPreviewWrap, dimensions, formError, formActions)
    form.addEventListener('submit', (submitEvent) => { void onSave(submitEvent) })

    panel.append(
      el('h2', 'admin-settings__panel-title', 'Hunt and map'),
    )
    panel.append(form)
    body.append(panel)

    updateRegistrationCopy()
    updateMapPreview()

    // Join-code rotation: a separate danger-adjacent panel/form. The
    // fields only ever hold a *new* code someone is typing right now.
    const rotatePanel = el('article', 'hth-panel admin-settings__panel admin-settings__danger')
    rotatePanel.setAttribute('data-settings-rotate-panel', '')
    rotatePanel.append(el('h2', 'admin-settings__panel-title', 'Join code'))
    rotatePanel.append(
      el(
        'p',
        'admin-settings__panel-note',
        'Teams register with this code. The current code is never shown here — rotating stops the old code immediately, so share the new one with teams yourself afterwards.',
      ),
    )

    const rotateForm = el('form', 'admin-settings__form')
    rotateForm.setAttribute('data-settings-rotate-form', '')
    rotateForm.setAttribute('novalidate', '')

    newCodeField = createInput({
      label: 'New join code',
      name: 'newJoinCode',
      type: 'password',
      autocomplete: 'new-password',
      required: true,
      placeholder: 'At least 6 characters',
      hint: 'At least 6 characters. Share it with teams after rotating.',
      attrs: { 'data-settings-new-join-code': '' },
    })
    confirmCodeField = createInput({
      label: 'Confirm new join code',
      name: 'confirmJoinCode',
      type: 'password',
      autocomplete: 'new-password',
      required: true,
      attrs: { 'data-settings-confirm-join-code': '' },
    })
    function syncJoinCodeMismatch({ showIfMismatched = false } = {}) {
      if (disposed) return
      const next = String(newCodeField.input.value ?? '').trim()
      const confirm = String(confirmCodeField.input.value ?? '').trim()
      const hadConfirmError = confirmCodeField.input.getAttribute('aria-invalid') === 'true'
      if (!confirm) {
        if (hadConfirmError) confirmCodeField.clearError()
        return
      }
      if (confirm === next) {
        confirmCodeField.clearError()
      } else if (showIfMismatched || hadConfirmError) {
        confirmCodeField.setError('The codes do not match.')
      }
    }

    newCodeField.input.addEventListener('input', () => {
      if (disposed) return
      newCodeField.clearError()
      syncJoinCodeMismatch()
    })
    confirmCodeField.input.addEventListener('input', () => {
      if (disposed) return
      syncJoinCodeMismatch()
    })
    confirmCodeField.input.addEventListener('blur', () => {
      syncJoinCodeMismatch({ showIfMismatched: true })
    })

    rotateButton = createButton({
      label: 'Rotate join code',
      variant: 'destructive',
      type: 'submit',
      className: 'admin-settings__rotate-open',
      attrs: { 'data-action': 'open-rotate-join-code' },
    })
    const rotateActions = el('div', 'admin-settings__form-actions')
    rotateActions.append(rotateButton)

    rotateForm.append(newCodeField, confirmCodeField, rotateActions)
    rotateForm.addEventListener('submit', (submitEvent) => {
      submitEvent.preventDefault()
      openRotateDialog()
    })
    rotatePanel.append(rotateForm)
    body.append(rotatePanel)
  }

  /* ------------------------------ loading ------------------------------ */

  async function load({ silent = false, force = false } = {}) {
    if (disposed) return false
    if (inFlight && !force) return inFlight

    const version = ++loadVersion
    if (!silent && !hasLoaded) renderLoading()
    setBusyLoad(true)

    inFlight = (async () => {
      try {
        const payload = await admin.getConfig()
        if (disposed || version !== loadVersion) return false
        const config = normalizeSettingsConfig(payload)
        if (isEmptyConfig(config)) {
          renderEmpty()
          return true
        }
        renderForm(config)
        setStatus('Game settings loaded.')
        setLive('Game settings loaded.')
        return true
      } catch {
        if (disposed || version !== loadVersion) return false
        if (hasLoaded && saved) {
          setStatus('Refresh failed. Showing the last reading.', { error: true })
          setLive('Refresh failed. Showing the last reading.')
        } else {
          renderError()
        }
        return false
      } finally {
        if (version === loadVersion) {
          inFlight = null
          setBusyLoad(false)
        }
      }
    })()
    return inFlight
  }

  /* RF12 realtime: hints are debounced and call the silent refetch, which
   * re-reads through the adapter. It skips while a save/rotation is in
   * flight, the confirm dialog is open, or the form holds unsaved edits —
   * a typed new join code counts as an edit, since re-rendering the rotate
   * panel would clear it. */
  function isSettingsDirty() {
    if (newCodeField?.input?.value || confirmCodeField?.input?.value) return true
    if (mapFileField?.input?.files?.length) return true
    if (!saved || !eventField || !mapUrlField || !mapWidthField || !mapHeightField || !registrationInput) {
      return false
    }
    return (
      String(eventField.input.value ?? '').trim() !== (saved.event_name ?? '')
      || Boolean(registrationInput.checked) !== (saved.registration_open === true)
      || String(mapUrlField.input.value ?? '').trim() !== (saved.map_image_url ?? '')
      || String(mapWidthField.input.value ?? '').trim() !== (saved.map_width == null ? '' : String(saved.map_width))
      || String(mapHeightField.input.value ?? '').trim() !== (saved.map_height == null ? '' : String(saved.map_height))
    )
  }

  function refetchSettingsSilent() {
    if (
      disposed
      || (typeof document !== 'undefined' && document.hidden)
      || dialogOpen
      || saveBusy
      || rotateBusy
      || isSettingsDirty()
    ) {
      return Promise.resolve(false)
    }
    return load({ silent: true })
  }
  container.refetchSettingsSilent = refetchSettingsSilent

  const disposeRealtime = wireRealtimeRefetch({
    // `realtime` is accessed inside the closure so a partial facade
    // degrades to fallback-only (the helper catches) instead of throwing.
    subscribe: (handlers) =>
      typeof realtime?.subscribeAdmin === 'function'
        ? realtime.subscribeAdmin(ADMIN_OVERVIEW_CHANNEL, handlers)
        : null,
    refetch: () => refetchSettingsSilent(),
    fallbackIntervalMs: SETTINGS_REFRESH_MS,
    fallbackWhileDisconnectedOnly: false,
  })

  void load()

  return () => {
    if (disposed) return
    disposed = true
    loadVersion += 1
    try { disposeRealtime() } catch { /* subscription already gone */ }
    removeBusyBlockers()
    rotateBusy = false
    dialogOpen = false
    if (dialog) {
      const current = dialog
      dialog = null
      try { current.hide() } catch { /* dialog already gone */ }
      try { current.remove() } catch { /* dialog already gone */ }
    }
  }
}

export const renderSettingsScreen = renderSettings
