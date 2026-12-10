/**
 * Hero pixel-field engine, adapted from the club-provided frontend/app.js
 * hero engine (omarchy.org pixel-field language, rebranded for IBAC):
 *
 *  - a pixel field aligned to a bitmap of the event name, built at runtime
 *    by drawing "HUNTING THE" / "HEAVENS" in Geist 800 on an offscreen
 *    canvas and downsampling to ~96 columns (+ 1-cell halo)
 *  - deterministic value noise + hash, gated by an 8x8 Bayer dither
 *  - cursor light with quadratic falloff, calmed near interactive
 *    ("quiet") zones; a wandering Lissajous auto-cursor that charges and
 *    fires star ripples; press-and-hold in the sky charges a star ripple
 *    on release; press-and-release on the title replays a random etch
 *  - elements marked data-px-snap are translated onto the title grid and
 *    handed their transform back after stagger animations end
 *  - header ground/ghost fade driven by --nav-surface on the RF01 header
 *
 * Colors come ONLY from getFieldPalette() (src/lib/theme.js), re-read on
 * theme change via refreshPalette(). No color literals live here: the
 * offscreen bitmap uses rgb() steps and the halo uses the field-bg token
 * with canvas alpha.
 */
import { getFieldPalette } from '../lib/theme.js'

export const BAYER = [
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
]
export const STAR = [
  '000000010000000', '000000010000000', '000000010000000', '000000111000000', '000000111000000',
  '011111111111110', '001111111111100', '000011111110000', '000001111100000', '000011111110000',
  '000011101110000', '000011000110000', '000110000011000', '000100000001000', '000000000000000',
]
export const STAR_SIZE = 15
export const CELL_REACH = 12
export const QUIET_LINK = 96
export const QUIET_FIELD = 150
export const CHARGE_TIME = 1.1
export const BAND_STOPS = [['crest', 0.26316], ['hover', 0.36842], ['lit', 0.57895], ['mid', 0.73684], ['dim', 1.00001]]
export const ETCH_EFFECTS = ['decrypt', 'fireworks', 'rings', 'rain', 'swarm', 'burn']

/* Ambient twinkle/star tunables (RF02 twinkle pass). The radial field
 * factor still gates everything, so the centre behind the title stays
 * calmer than the sides. */
export const AMBIENT_COEFF = 0.62
export const TWINKLE_AMPLITUDE = 0.42
export const TWINKLE_FREQ_MIN_HZ = 0.6
export const TWINKLE_FREQ_MAX_HZ = 2.0
export const AMBIENT_THRESHOLD_BAYER = 0.68
export const AMBIENT_THRESHOLD_HASH = 0.18
export const STAR_CELL_THRESHOLD = 0.98
export const STAR_AMPLITUDE = 0.95
export const STAR_FREQ_MIN_HZ = 0.35
export const STAR_FREQ_MAX_HZ = 1.25
export const AUTO_RIPPLE_INTERVAL_MIN_MS = 600
export const AUTO_RIPPLE_INTERVAL_MAX_MS = 1400
export const MAX_RIPPLES = 5

export const clamp01 = (v) => Math.max(0, Math.min(1, v))
const rand = (a, b) => a + Math.random() * (b - a)

/* ---------------- deterministic noise (value noise + hash) ---------------- */
export function makeNoise(seed) {
  const S = 128
  let n = seed >>> 0
  const rnd = () => (n = (n * 1664525 + 1013904223) >>> 0) / 4294967296
  let field = new Float32Array(S * S)
  for (let i = 0; i < field.length; i++) field[i] = rnd()
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(S * S)
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        let a = 0
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            a += field[(((y + dy) % S + S) % S) * S + (((x + dx) % S + S) % S)]
          }
        }
        out[y * S + x] = a / 9
      }
    }
    field = out
  }
  let mn = Infinity
  let mx = -Infinity
  for (const v of field) { if (v < mn) mn = v; if (v > mx) mx = v }
  const range = (mx - mn) || 1
  for (let i = 0; i < field.length; i++) field[i] = (field[i] - mn) / range
  return field
}

export function makeHash(seed) {
  let n = seed >>> 0
  const t = new Float32Array(4096)
  for (let i = 0; i < 4096; i++) t[i] = ((n = (n * 1664525 + 1013904223) >>> 0) / 4294967296)
  return t
}

const NOISE = makeNoise(10407530)
const HASH = makeHash(663316)

export function sampleNoise(x, y) {
  const S = 128
  const i = Math.floor(x)
  const j = Math.floor(y)
  const fx = x - i
  const fy = y - j
  const c0 = ((j % S) + S) % S
  const c1 = (c0 + 1) % S
  const r0 = ((i % S) + S) % S
  const r1 = (r0 + 1) % S
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const a = NOISE[c0 * S + r0]
  const b = NOISE[c0 * S + r1]
  const c = NOISE[c1 * S + r0]
  const d = NOISE[c1 * S + r1]
  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy
}

export const cellHash = (col, row) => HASH[(((row * 37 + col * 11) % 4096) + 4096) % 4096]

/* ---------------- per-cell twinkle + persistent stars ----------------
 * All deterministic from cellHash (no Math.random per frame): phase and
 * frequency are derived from independent hash slots per cell, so the
 * same (col, row, ts) always yields the same value. ts is seconds.
 * At ts = 0 (reduced-motion static frame) the phase term alone decides
 * which stars are lit, so the star layer still shows. */
export function twinkleFrequency(col, row) {
  return TWINKLE_FREQ_MIN_HZ
    + (TWINKLE_FREQ_MAX_HZ - TWINKLE_FREQ_MIN_HZ) * cellHash(col * 3 + 17, row * 5 + 29)
}

export function cellTwinkle(col, row, ts) {
  const phase = cellHash(col, row) * Math.PI * 2
  return 0.5 + 0.5 * Math.sin(ts * twinkleFrequency(col, row) * Math.PI * 2 + phase)
}

export function isTwinkleStarCell(col, row) {
  return cellHash(col * 7 + 31, row * 13 + 71) >= STAR_CELL_THRESHOLD
}

export function starPulse(col, row, ts) {
  if (!isTwinkleStarCell(col, row)) return 0
  const phase = cellHash(col, row) * Math.PI * 2
  const freq = STAR_FREQ_MIN_HZ
    + (STAR_FREQ_MAX_HZ - STAR_FREQ_MIN_HZ) * cellHash(col * 5 + 3, row * 11 + 19)
  const wave = 0.5 + 0.5 * Math.sin(ts * freq * Math.PI * 2 + phase)
  return wave * wave
}

/* ---------------- environment probes ---------------- */
export function resolveReducedMotion() {
  try {
    return typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

export function resolveFinePointer() {
  try {
    return typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(hover: hover) and (pointer: fine)').matches
  } catch {
    return false
  }
}

/* ---------------- palette (tokens only) ---------------- */
function normalizePalette(raw) {
  const source = raw || {}
  const dim = source.bandDim || source.dim || ''
  const fieldDim = source.fieldDim || dim
  return {
    crest: source.crest || source.fieldCrest || '',
    hover: source.hover || source.fieldHover || '',
    lit: source.lit || source.fieldLit || '',
    mid: source.mid || source.fieldMid || '',
    dim,
    fieldDim,
    bg: source.bg || source.fieldBg || '',
    brand: source.brand || '',
    text: source.text || '',
  }
}

const rgbCache = new Map()
function parseColor(value) {
  if (!value) return null
  let c = rgbCache.get(value)
  if (c !== undefined) return c
  const hex = /^#([0-9a-f]{6})$/i.exec(value)
  const rgbMatch = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(value)
  if (hex) {
    const n = parseInt(hex[1], 16)
    c = [n >> 16, (n >> 8) & 255, n & 255]
  } else if (rgbMatch) {
    c = [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])]
  } else {
    c = null
  }
  rgbCache.set(value, c)
  return c
}

function mix(hexA, hexB, t) {
  if (t <= 0) return hexA
  if (t >= 1) return hexB
  const a = parseColor(hexA)
  const b = parseColor(hexB)
  if (!a || !b) return t < 0.5 ? hexA : hexB
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`
}

/* ---------------- title bitmap ---------------- */
function drawSpaced(c, text, cx, baseline, px, spacing) {
  c.font = `800 ${px}px Geist, "Arial Black", Arial, sans-serif`
  const chars = [...text]
  const widths = chars.map((ch) => c.measureText(ch).width)
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1)
  let x = cx - total / 2
  c.textAlign = 'left'
  c.textBaseline = 'alphabetic'
  chars.forEach((ch, i) => { c.fillText(ch, x, baseline); x += widths[i] + spacing })
}

/**
 * Build the title bitmap at runtime and reserve its geometry on the title
 * box via aspect-ratio. Returns { rows, halo, W, H } or null when canvas
 * 2d is unavailable (geometry/painting simply stay idle).
 */
export async function buildTitleBitmap({ titleBox = null, doc = null } = {}) {
  const d = doc || (typeof document !== 'undefined' ? document : null)
  if (!d || typeof d.createElement !== 'function') return null
  try {
    if (d.fonts && typeof d.fonts.load === 'function') {
      await Promise.race([
        Promise.all([
          d.fonts.load('800 100px Geist'),
          d.fonts.load('500 20px Geist'),
        ]),
        new Promise((r) => setTimeout(r, 1800)),
      ])
    }
  } catch { /* fallback stack still renders */ }

  const src = d.createElement('canvas')
  src.width = 960
  src.height = 400
  let c = null
  try { c = src.getContext('2d') } catch { c = null }
  if (!c) return null
  c.fillStyle = 'rgb(0,0,0)'
  c.fillRect(0, 0, 960, 400)
  c.fillStyle = 'rgb(255,255,255)'
  drawSpaced(c, 'HUNTING THE', 480, 142, 104, 10)
  drawSpaced(c, 'HEAVENS', 480, 352, 168, 10)

  let data = null
  try { data = c.getImageData(0, 0, 960, 400).data } catch { return null }
  if (!data) return null

  let x0 = 960
  let x1 = 0
  let y0 = 400
  let y1 = 0
  for (let y = 0; y < 400; y += 2) {
    for (let x = 0; x < 960; x += 2) {
      if (data[(y * 960 + x) * 4] > 40) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  if (x1 < x0 || y1 < y0) return null
  x0 = Math.max(0, x0 - 8)
  y0 = Math.max(0, y0 - 8)
  x1 = Math.min(959, x1 + 8)
  y1 = Math.min(399, y1 + 8)
  const bw = x1 - x0 + 1
  const bh = y1 - y0 + 1
  if (bw < 1 || bh < 1) return null
  const W = 96
  const H = Math.max(18, Math.round((W * bh) / bw))
  const rows = []
  for (let r = 0; r < H; r++) {
    let line = ''
    const sy0 = y0 + Math.floor((r * bh) / H)
    const sy1 = y0 + Math.max(sy0 - y0 + 1, Math.floor(((r + 1) * bh) / H))
    for (let col = 0; col < W; col++) {
      const sx0 = x0 + Math.floor((col * bw) / W)
      const sx1 = x0 + Math.max(sx0 - x0 + 1, Math.floor(((col + 1) * bw) / W))
      let mx = 0
      let sum = 0
      let cnt = 0
      for (let y = sy0; y < sy1; y += 2) {
        for (let x = sx0; x < sx1; x += 2) {
          const v = data[(y * 960 + x) * 4]
          if (v > mx) mx = v
          sum += v
          cnt++
        }
      }
      const avg = cnt ? sum / cnt : 0
      line += (avg > 76 || (mx > 150 && avg > 42)) ? '1' : '0'
    }
    rows.push(line)
  }
  const halo = []
  for (let r = 0; r < H; r++) {
    let hline = ''
    for (let col = 0; col < W; col++) {
      const near = rows[r][col] === '1'
        || (r > 0 && rows[r - 1][col] === '1') || (r < H - 1 && rows[r + 1][col] === '1')
        || (col > 0 && rows[r][col - 1] === '1') || (col < W - 1 && rows[r][col + 1] === '1')
      hline += near ? '1' : '0'
    }
    halo.push(hline)
  }
  const bitmap = { rows, W, H, halo }
  if (titleBox && titleBox.style) titleBox.style.aspectRatio = `${W} / ${H}`
  return bitmap
}

/* ---------------- the field ---------------- */
export function createHeroField({
  hero,
  canvas,
  titleBox,
  video = null,
  header = null,
  ghost = null,
  revealScope = null,
  paletteProvider = getFieldPalette,
  reducedMotion = null,
  finePointer = null,
} = {}) {
  const reduced = reducedMotion ?? resolveReducedMotion()
  const fine = finePointer ?? resolveFinePointer()
  const doc = (hero && hero.ownerDocument) || (typeof document !== 'undefined' ? document : null)
  const win = doc ? doc.defaultView || (typeof window !== 'undefined' ? window : null) : null

  let palette = normalizePalette(readPalette())
  let bitmap = null
  let geom = null
  let ctx = null
  try { ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d', { alpha: true }) : null } catch { ctx = null }

  let started = false
  let generation = 0
  let raf = 0
  let snapRaf = 0
  let lastFrame = 0
  let inView = true
  let resizeTimer = 0
  let introTimer = 0
  let scrollQueued = false
  let viewObserver = null
  let resizeObserver = null
  let revealObserver = null
  const snapHandlers = []

  const userCursor = { x: -1e4, y: -1e4, strength: 0, target: 0 }
  const autoCursor = { x: -1e4, y: -1e4, strength: 0 }
  let autoCharge = null
  let nextAutoAt = Infinity
  let userCharge = null
  let titleDown = false
  let ripples = []
  let etch = null

  function requestFrame(cb) {
    const target = win || (typeof globalThis !== 'undefined' ? globalThis : null)
    return target && typeof target.requestAnimationFrame === 'function' ? target.requestAnimationFrame(cb) : 0
  }
  function cancelFrame(id) {
    const target = win || (typeof globalThis !== 'undefined' ? globalThis : null)
    if (id && target && typeof target.cancelAnimationFrame === 'function') target.cancelAnimationFrame(id)
  }

  function readPalette() {
    try { return paletteProvider() } catch { return null }
  }

  function refreshPalette() {
    palette = normalizePalette(readPalette())
    if (reduced && geom) draw(0)
    return { ...palette }
  }

  /* ---------- geometry + ambient field strength ---------- */
  function quietRects(dpr) {
    if (!hero || !doc) return []
    const heroRect = hero.getBoundingClientRect()
    const headerEls = header && typeof header.querySelectorAll === 'function'
      ? [...header.querySelectorAll('a, button')]
      : [...doc.querySelectorAll('header a, header button')]
    const quietEls = [...hero.querySelectorAll('[data-hero-quiet]')]
    const els = [
      ...headerEls,
      ...quietEls.flatMap((e) => [...e.querySelectorAll(':scope > *'), ...(e.matches('a,button') ? [e] : [])]),
    ]
    const seen = new Set()
    return els.filter((e) => {
      if (seen.has(e) || !e.isConnected || (typeof e.closest === 'function' && e.closest('.nav-ghost'))) return false
      seen.add(e)
      return true
    }).map((e) => e.getBoundingClientRect())
      .filter((r) => r.width >= 1 && r.height >= 1)
      .map((r) => ({
        l: (r.left - heroRect.left) * dpr, t: (r.top - heroRect.top) * dpr,
        rr: (r.right - heroRect.left) * dpr, b: (r.bottom - heroRect.top) * dpr,
      }))
  }

  function distToRects(rects, x, y) {
    let best = Infinity
    for (const r of rects) {
      const dx = Math.max(r.l - x, 0, x - r.rr)
      const dy = Math.max(r.t - y, 0, y - r.b)
      const d = Math.hypot(dx, dy)
      if (d < best) best = d
    }
    return best
  }

  const quietLinks = (rects, x, y) => {
    if (!rects.length) return 1
    const d = distToRects(rects, x, y)
    return d >= QUIET_LINK ? 1 : Math.pow(d / QUIET_LINK, 3)
  }

  function geometry() {
    if (!bitmap || !hero || !canvas || !titleBox || !ctx) return false
    const wrapRect = hero.getBoundingClientRect()
    if (wrapRect.width < 1 || wrapRect.height < 1) return false
    const tr = titleBox.getBoundingClientRect()
    if (tr.width < 1 || tr.height < 1) return false
    const dpr = Math.min((win && win.devicePixelRatio) || 1, 2)
    const Wpx = Math.round(wrapRect.width * dpr)
    const Hpx = Math.round(wrapRect.height * dpr)
    if (canvas.width !== Wpx) canvas.width = Wpx
    if (canvas.height !== Hpx) canvas.height = Hpx

    const F = (tr.left - wrapRect.left) * dpr
    const I = (tr.top - wrapRect.top) * dpr
    const L = (tr.width * dpr) / bitmap.W
    const R = (tr.height * dpr) / bitmap.H
    if (!(L > 0) || !(R > 0)) return false
    const z0 = -Math.ceil(F / L) - 1
    const b0 = -Math.ceil(I / R) - 1
    const cols = Math.ceil((Wpx - F) / L) - z0 + 1
    const rowsN = Math.ceil((Hpx - I) / R) - b0 + 1
    const quiet = quietRects(dpr)

    const field = new Float32Array(cols * rowsN)
    for (let gy = 0; gy < rowsN; gy++) {
      const cy = I + (b0 + gy + 0.5) * R
      const ny = (cy / Hpx) * 2 - 1
      const vert = reduced ? 1 : clamp01((cy / dpr - 24) / 130) * 0.84 + 0.16
      for (let gx = 0; gx < cols; gx++) {
        const cx = F + (z0 + gx + 0.5) * L
        const nx = (cx / Wpx) * 2 - 1
        const s = Math.hypot(nx, ny * Math.sqrt(0.82))
        const radial = Math.pow(clamp01((s - 0.42) / 0.85), 2)
        let q = 1
        if (quiet.length) {
          const d = distToRects(quiet, cx, cy)
          q = d >= QUIET_FIELD ? 1 : Math.pow(d / QUIET_FIELD, 3)
        }
        field[gy * cols + gx] = radial * vert * q
      }
    }
    geom = { Wpx, Hpx, dpr, F, I, L, R, z0, b0, cols, rowsN, field, quiet }
    const cellCss = `${L / dpr}px`
    if (doc) {
      doc.querySelectorAll('.pixel-container').forEach((el) => {
        if (el.style && typeof el.style.setProperty === 'function') el.style.setProperty('--pxc', cellCss)
      })
    }
    return true
  }

  /* ---------- pixel snap ---------- */
  function pixelSnap() {
    if (!geom || !hero) return
    const { F, I, L, R, dpr } = geom
    const heroRect = hero.getBoundingClientRect()
    const ox = heroRect.left + F / dpr
    const oy = heroRect.top + I / dpr
    const cw = L / dpr
    const ch = R / dpr
    const els = [...hero.querySelectorAll('[data-px-snap]')]
    for (const el of els) { el.style.transition = 'none'; el.style.transform = '' }
    for (const el of els) {
      const rect = el.getBoundingClientRect()
      if (rect.width < 1) continue
      const mode = el.dataset.pxSnap || 'both'
      const dx = mode.includes('x') ? Math.round((rect.left - ox) / cw) * cw + ox - rect.left : 0
      const dy = (mode === 'both' || mode === 'y') ? Math.round((rect.top - oy) / ch) * ch + oy - rect.top : 0
      el.style.transform = `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px)`
    }
    if (snapRaf) cancelFrame(snapRaf)
    snapRaf = requestFrame(() => { snapRaf = 0; els.forEach((el) => { el.style.transition = '' }) })
  }

  /* ---------- stars & ripples ---------- */
  const chargeAmount = (t, start) => clamp01((t - start) / 1000 / CHARGE_TIME)
  function spawnRipple(x, y, charge, t) {
    const from = 0.45 + 1.6 * charge
    const spread = 0.92 + Math.random() * 0.16
    ripples = [...ripples.slice(-(MAX_RIPPLES - 1)), {
      x, y, born: t,
      from, to: (from + 1 + 3.2 * charge) * spread,
      life: (0.65 + 0.55 * charge) * spread,
    }]
  }
  function starSources(t) {
    const srcs = []
    ripples = ripples.filter((r) => (t - r.born) / 1000 < r.life)
    for (const r of ripples) {
      const n = (t - r.born) / 1000 / r.life
      const eased = 1 - Math.pow(1 - n, 3)
      srcs.push({ x: r.x, y: r.y, cellPx: geom.L * (r.from + (r.to - r.from) * eased), amp: Math.pow(1 - n, 1.7) })
    }
    if (userCharge) srcs.push({ x: userCharge.x, y: userCharge.y, cellPx: geom.L * (0.45 + 1.6 * chargeAmount(t, userCharge.start)), amp: 0.9 })
    if (autoCharge) srcs.push({ x: autoCharge.x, y: autoCharge.y, cellPx: geom.L * (0.45 + 1.6 * chargeAmount(t, autoCharge.start)), amp: 0.9 })
    return srcs
  }
  function starAt(srcs, cx, cy) {
    let best = 0
    for (const s of srcs) {
      const i = Math.floor((cx - s.x) / s.cellPx + STAR_SIZE / 2)
      const j = Math.floor((cy - s.y) / s.cellPx + STAR_SIZE / 2)
      if (i < 0 || j < 0 || i >= STAR_SIZE || j >= STAR_SIZE) continue
      if (STAR[j][i] === '1' && s.amp > best) best = s.amp
    }
    return best
  }

  /* ---------- etch effects on the title ---------- */
  function startEtch(name, ox, oy, intro = false) {
    etch = { name, ox, oy, intro, start: performance.now() + 30, dur: name === 'decrypt' ? 1350 : 1150 }
  }
  function etchApply(col, row, base, t) {
    const e = etch
    const p = clamp01((t - e.start) / e.dur)
    const settle = clamp01((t - (e.start + e.dur - 220)) / 220)
    const P = palette
    const finish = (color) => (settle > 0 ? { color: mix(color, base, settle) } : { color })
    const blend = (color, amt) => finish(mix(base, color, amt * (1 - settle)))

    switch (e.name) {
      case 'decrypt': {
        const d = cellHash(col, row)
        if (p < d * 0.82) {
          if (e.intro) return { skip: true }
          const choices = [P.crest, P.lit, P.hover, P.mid, P.dim]
          const idx = Math.floor(cellHash(col * 3 + 7, row * 5 + 1) * 5 + Math.floor(t / 45)) % 5
          return finish(choices[Math.abs(idx)])
        }
        return { color: base }
      }
      case 'fireworks': {
        const dx = col - e.ox
        const dy = (row - e.oy) * 1.5
        const dist = Math.hypot(dx, dy)
        const wave = p * 92
        if (dist > wave) return { color: base }
        if (cellHash(col, row) < 0.22 && dist < wave - 6) return { skip: true }
        const near = Math.abs(dist - wave) < 3
        return blend(near ? P.crest : mix(P.lit, P.crest, cellHash(col, row)), 0.95)
      }
      case 'rings': {
        const dist = Math.hypot(col - e.ox, row - e.oy)
        const v = Math.sin(dist * 0.55 - p * 22)
        if (v > 0.55) return blend(P.crest, 0.9 * (1 - p * 0.4))
        if (v > 0) return blend(P.lit, 0.5 * (1 - p))
        return { color: base }
      }
      case 'rain': {
        const head = (p * 1.6 - cellHash(col, 0)) * (bitmap.H + 6) - 2
        const d = row - head
        if (d >= 0 && d < 4) return blend(d < 1.5 ? P.crest : P.lit, (1 - d / 4) * (1 - p * 0.45))
        return blend(P.dim, 0.3 * (1 - p))
      }
      case 'swarm': {
        const nv = 0.6 * sampleNoise(col * 0.09 + t * 0.0011, row * 0.09 + t * 0.0004)
          + 0.4 * sampleNoise(col * 0.045 - t * 0.0007, row * 0.045 - t * 0.0009)
        if (nv > 0.78 - p * 0.34) return blend(nv > 0.9 ? P.crest : P.lit, 0.9)
        return blend(P.dim, 0.45 * (1 - p))
      }
      case 'burn': {
        const fromBottom = (bitmap.H - 1 - row) / bitmap.H
        if (fromBottom < p * 1.3 - cellHash(col, row) * 0.18) {
          const flick = 0.5 + 0.5 * Math.sin(t * 0.02 + cellHash(col, row) * 40)
          return blend(flick > 0.35 ? P.crest : P.lit, 0.95)
        }
        return { color: base }
      }
      default: return { color: base }
    }
  }

  /* ---------- frame render ---------- */
  const bandForRow = (row) => {
    const f = (row + 0.5) / bitmap.H
    for (const [name, stop] of BAND_STOPS) if (f < stop) return palette[name]
    return palette.dim
  }
  const inTitle = (col, row) => col >= 0 && row >= 0 && col < bitmap.W && row < bitmap.H && bitmap.rows[row][col] === '1'

  function draw(t) {
    if (!geom || !bitmap || !ctx) return
    const { Wpx, Hpx, F, I, L, R, z0, b0, cols, rowsN, field } = geom
    const ts = reduced ? 0 : t / 1000

    ctx.clearRect(0, 0, Wpx, Hpx)

    if (!reduced) {
      autoCursor.x = Wpx * (0.5 + 0.44 * (1 + 0.1 * Math.sin(ts * 0.11)) * Math.sin(ts * 0.65))
      autoCursor.y = Hpx * (0.48 + 0.38 * (1 + 0.1 * Math.sin(ts * 0.09 + 2)) * Math.sin(ts * 0.39 + 1.1))
      const target = quietLinks(geom.quiet, autoCursor.x, autoCursor.y) * 0.7
      autoCursor.strength += (target - autoCursor.strength) * 0.08

      if (!etch && t >= nextAutoAt) autoCharge = { x: autoCursor.x, y: autoCursor.y, start: t, charge: rand(0, 0.2) }
      if (autoCharge) {
        autoCharge.x = autoCursor.x
        autoCharge.y = autoCursor.y
        if (chargeAmount(t, autoCharge.start) >= autoCharge.charge) {
          spawnRipple(autoCharge.x, autoCharge.y, autoCharge.charge, t)
          autoCharge = null
          nextAutoAt = t + rand(AUTO_RIPPLE_INTERVAL_MIN_MS, AUTO_RIPPLE_INTERVAL_MAX_MS)
        }
      }
    }
    userCursor.strength += (userCursor.target - userCursor.strength) * 0.3

    const lights = []
    if (userCursor.strength > 0.01) lights.push({ x: userCursor.x, y: userCursor.y, strength: userCursor.strength, reach: CELL_REACH * L * (0.45 + 0.55 * userCursor.strength) })
    if (autoCursor.strength > 0.01) lights.push({ x: autoCursor.x, y: autoCursor.y, strength: autoCursor.strength, reach: CELL_REACH * L * (0.45 + 0.55 * autoCursor.strength) })
    const lightAt = (cx, cy) => {
      let best = 0
      for (const li of lights) {
        const d = Math.hypot(cx - li.x, cy - li.y)
        if (d < li.reach) { const v = Math.pow(1 - d / li.reach, 2) * li.strength; if (v > best) best = v }
      }
      return best
    }

    const srcs = reduced ? [] : starSources(t)
    const hasStars = srcs.length > 0
    const etchActive = !!etch && t >= etch.start && t <= etch.start + etch.dur
    if (etch && t > etch.start + etch.dur) etch = null

    for (let gy = 0; gy < rowsN; gy++) {
      const row = b0 + gy
      const cy = I + (row + 0.5) * R
      const top = Math.round(I + row * R)
      const hgt = Math.round(I + (row + 1) * R) - top
      for (let gx = 0; gx < cols; gx++) {
        const col = z0 + gx
        if (inTitle(col, row)) continue
        const f = field[gy * cols + gx]
        let h = 0
        let starInt = 0
        if (f > 0.002) {
          const cxN = col / 9
          const cyN = row / 9
          const nv = 0.6 * sampleNoise(cxN + ts * 0.14, cyN - ts * 0.055)
            + 0.4 * sampleNoise(cxN * 0.55 - ts * 0.08, cyN * 0.55 + ts * 0.06)
          const tw = cellTwinkle(col, row, ts)
          h = f * (0.3 + 0.52 * nv * nv + TWINKLE_AMPLITUDE * tw) * AMBIENT_COEFF
          /* Persistent twinkling stars: independent of the noise value,
           * gated by the radial field factor f (sqrt-softened so stars
           * also read just outside the title on narrow screens, where
           * pure f is near zero across most of the width). Still zero
           * in the centre dead-zone and at quiet zones, denser toward
           * the sides. */
          starInt = starPulse(col, row, ts)
          if (starInt > 0) h += starInt * STAR_AMPLITUDE * Math.sqrt(f)
        }
        const cx = F + (col + 0.5) * L
        const yInt = lightAt(cx, cy)
        h += yInt * 0.6
        const bInt = hasStars ? starAt(srcs, cx, cy) : 0
        h += bInt * 1.15
        const threshold = AMBIENT_THRESHOLD_BAYER * ((BAYER[(row & 7) * 8 + (col & 7)] + 0.5) / 64) + AMBIENT_THRESHOLD_HASH * HASH[(row & 63) * 64 + (col & 63)]
        if (h <= threshold) continue
        const se = Math.max(yInt, bInt)
        ctx.fillStyle = se > 0.34 ? palette.lit
          : se > 0.1 ? palette.mid
            : starInt > 0.78 ? palette.crest
              : starInt > 0.45 ? palette.lit
                : starInt > 0.18 ? palette.mid
                  : (palette.fieldDim || palette.dim)
        const left = Math.round(F + col * L)
        ctx.fillRect(left, top, Math.round(F + (col + 1) * L) - left, hgt)
      }
    }

    /* 1-cell halo in the field-bg token so letters stay legible over the film */
    if (bitmap.halo && palette.bg) {
      ctx.save()
      ctx.globalAlpha = 0.5
      ctx.fillStyle = palette.bg
      for (let row = 0; row < bitmap.H; row++) {
        const top = Math.round(I + row * R)
        const hgt = Math.round(I + (row + 1) * R) - top
        const hRow = bitmap.halo[row]
        let runStart = -1
        for (let col = 0; col <= bitmap.W; col++) {
          const on = col < bitmap.W && hRow[col] === '1'
          if (on) { if (runStart < 0) runStart = col; continue }
          if (runStart >= 0) {
            const left = Math.round(F + runStart * L)
            ctx.fillRect(left, top, Math.round(F + col * L) - left, hgt)
            runStart = -1
          }
        }
      }
      ctx.restore()
    }

    const anyLightNearTitle = lights.some((li) => li.x > F - li.reach && li.x < F + bitmap.W * L + li.reach && li.y > I - li.reach && li.y < I + bitmap.H * R + li.reach)
    for (let row = 0; row < bitmap.H; row++) {
      const top = Math.round(I + row * R)
      const hgt = Math.round(I + (row + 1) * R) - top
      const rowStr = bitmap.rows[row]
      if (!hasStars && !anyLightNearTitle && !etchActive) {
        const base = bandForRow(row)
        let runStart = -1
        for (let col = 0; col <= bitmap.W; col++) {
          if (col < bitmap.W && rowStr[col] === '1') { if (runStart < 0) runStart = col; continue }
          if (runStart >= 0) {
            ctx.fillStyle = base
            const left = Math.round(F + runStart * L)
            ctx.fillRect(left, top, Math.round(F + col * L) - left, hgt)
            runStart = -1
          }
        }
        continue
      }
      for (let col = 0; col < bitmap.W; col++) {
        if (rowStr[col] !== '1') continue
        const cx = F + (col + 0.5) * L
        const cy = I + (row + 0.5) * R
        const inten = Math.max(lightAt(cx, cy), hasStars ? starAt(srcs, cx, cy) : 0)
        let color = inten > 0.45 ? palette.crest : inten > 0.12 ? palette.hover : bandForRow(row)
        if (etchActive) {
          const res = etchApply(col, row, color, t)
          if (res.skip) continue
          color = res.color
        }
        const left = Math.round(F + col * L)
        ctx.fillStyle = color
        ctx.fillRect(left, top, Math.round(F + (col + 1) * L) - left, hgt)
      }
    }
  }

  function loop(t) {
    raf = 0
    if (!started) return
    raf = requestFrame(loop)
    if (t - lastFrame < 25) return
    lastFrame = t
    draw(t)
  }
  function startLoop() {
    if (reduced) { draw(0); return }
    if (!raf) { lastFrame = 0; raf = requestFrame(loop) }
  }
  function pauseLoop() {
    cancelFrame(raf)
    raf = 0
  }

  /* ---------- pointer choreography ---------- */
  const toField = (e) => {
    const r = hero.getBoundingClientRect()
    const dpr = geom ? geom.dpr : Math.min((win && win.devicePixelRatio) || 1, 2)
    return {
      inside: e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom,
      x: (e.clientX - r.left) * dpr, y: (e.clientY - r.top) * dpr,
    }
  }
  const insideTitle = (x, y) => {
    if (!geom || !bitmap) return false
    const { F, I, L, R } = geom
    return x >= F && y >= I && x < F + bitmap.W * L && y < I + bitmap.H * R
  }
  const onInteractive = (target) =>
    target instanceof Element && target.closest("a, button, input, select, textarea, label, [role='button'], header") !== null

  function onPointerMove(e) {
    if (!geom || reduced || !started) return
    const p = toField(e)
    if (!userCharge) userCursor.target = p.inside ? quietLinks(geom.quiet, p.x, p.y) : 0
    if (p.inside) { userCursor.x = p.x; userCursor.y = p.y }
    if (fine && p.inside) hero.style.cursor = insideTitle(p.x, p.y) ? 'pointer' : ''
    else if (p.inside) hero.style.cursor = ''
  }
  function onPointerDown(e) {
    if (!geom || reduced || !started) return
    const p = toField(e)
    if (!p.inside) return
    userCursor.x = p.x
    userCursor.y = p.y
    if (insideTitle(p.x, p.y)) { titleDown = true; return }
    if (!onInteractive(e.target)) userCharge = { x: p.x, y: p.y, start: performance.now() }
  }
  function onPointerUp(e) {
    if (!geom || reduced || !started) { titleDown = false; userCharge = null; return }
    const p = toField(e)
    if (titleDown) {
      titleDown = false
      if (p.inside && insideTitle(p.x, p.y)) {
        const { F, I, L, R } = geom
        const ox = Math.round((p.x - F) / L)
        const oy = Math.round((p.y - I) / R)
        startEtch(ETCH_EFFECTS[Math.floor(Math.random() * ETCH_EFFECTS.length)], ox, oy)
      }
      return
    }
    if (userCharge) {
      spawnRipple(userCharge.x, userCharge.y, chargeAmount(performance.now(), userCharge.start), performance.now())
      userCharge = null
    }
  }
  function cancelCharges() { userCharge = null; titleDown = false; autoCharge = null }
  function onVisibilityChange() {
    if (!started || reduced) return
    if (doc && doc.hidden) pauseLoop()
    else if (inView && geom && !raf) { lastFrame = 0; raf = requestFrame(loop) }
  }

  /* ---------- nav ground + ghost fade ---------- */
  function updateNav() {
    if (!hero) return
    const heroH = hero.offsetHeight || hero.getBoundingClientRect().height || 0
    const navH = 56
    const startScroll = Math.max(0, heroH - navH - 260)
    const scrollY = win ? win.scrollY : 0
    const p = clamp01((scrollY - startScroll) / 260)
    const smooth = p * p * (3 - 2 * p)
    const pastHero = scrollY > heroH - navH - 10
    if (header && header.style && typeof header.style.setProperty === 'function') {
      header.style.setProperty('--nav-surface', smooth.toFixed(3))
    }
    if (header) header.classList.toggle('past-hero', pastHero)
    if (ghost) {
      ghost.style.opacity = String(1 - smooth)
      ghost.style.visibility = smooth >= 1 ? 'hidden' : 'visible'
    }
  }
  function onScroll() {
    if (!started || scrollQueued || !win) return
    scrollQueued = true
    requestFrame(() => { scrollQueued = false; if (started) updateNav() })
  }

  /* ---------- video ---------- */
  function setupVideo() {
    if (!video) return
    try { video.playbackRate = 0.85 } catch { /* decorative film */ }
    if (reduced) {
      video.removeAttribute('autoplay')
      try { video.pause() } catch { /* already paused on the poster */ }
    } else if (typeof video.play === 'function') {
      try {
        const p = video.play()
        if (p && typeof p.catch === 'function') p.catch(() => {})
      } catch { /* poster remains */ }
    }
  }

  /* ---------- lifecycle ---------- */
  async function buildBitmap() {
    const bmp = await buildTitleBitmap({ titleBox })
    if (bmp) bitmap = bmp
    return bmp
  }

  function start() {
    if (started || !hero || !canvas || !titleBox) return api
    started = true
    generation += 1
    const gen = generation
    inView = true

    if (win) {
      win.addEventListener('pointermove', onPointerMove, { passive: true })
      win.addEventListener('pointerup', onPointerUp)
      win.addEventListener('pointercancel', cancelCharges, { passive: true })
      win.addEventListener('contextmenu', cancelCharges)
      win.addEventListener('scroll', onScroll, { passive: true })
    }
    hero.addEventListener('pointerdown', onPointerDown)
    if (doc) doc.addEventListener('visibilitychange', onVisibilityChange)

    hero.querySelectorAll('[data-hero-stagger][data-px-snap]').forEach((el) => {
      const handler = () => { el.style.animation = 'none'; pixelSnap() }
      el.addEventListener('animationend', handler, { once: true })
      snapHandlers.push([el, handler])
    })

    if (typeof IntersectionObserver === 'function') {
      viewObserver = new IntersectionObserver(([entry]) => {
        inView = entry.isIntersecting
        if (reduced || !started) return
        if (inView && !raf && geom && !(doc && doc.hidden)) { lastFrame = 0; raf = requestFrame(loop) }
        if (!inView) pauseLoop()
      }, { rootMargin: '64px' })
      viewObserver.observe(hero)
    }

    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(() => {
        clearTimeout(resizeTimer)
        resizeTimer = setTimeout(() => {
          if (!started) return
          if (geometry()) { pixelSnap(); if (reduced) draw(0) }
          updateNav()
        }, 60)
      })
      resizeObserver.observe(hero)
      resizeObserver.observe(titleBox)
    }

    if (revealScope && typeof IntersectionObserver === 'function') {
      revealObserver = new IntersectionObserver((entries) => {
        for (const en of entries) {
          if (en.isIntersecting) { en.target.classList.add('in'); revealObserver.unobserve(en.target) }
        }
      }, { threshold: 0.12 })
      revealScope.querySelectorAll('.reveal').forEach((el) => revealObserver.observe(el))
    }

    setupVideo()
    updateNav()

    ;(async () => {
      const bmp = await buildTitleBitmap({ titleBox })
      if (!started || gen !== generation) return
      if (bmp) bitmap = bmp
      if (geometry()) {
        pixelSnap()
        if (!reduced) {
          nextAutoAt = performance.now() + rand(900, 1700)
          startLoop()
          introTimer = setTimeout(() => {
            if (started && bitmap) startEtch('decrypt', Math.round(bitmap.W / 2), Math.round(bitmap.H / 2), true)
          }, 300)
        } else {
          draw(0)
        }
      }
      updateNav()
    })()

    return api
  }

  function stop() {
    if (!started) return
    started = false
    generation += 1
    pauseLoop()
    if (snapRaf) cancelFrame(snapRaf)
    snapRaf = 0
    clearTimeout(resizeTimer)
    clearTimeout(introTimer)
    if (win) {
      win.removeEventListener('pointermove', onPointerMove)
      win.removeEventListener('pointerup', onPointerUp)
      win.removeEventListener('pointercancel', cancelCharges)
      win.removeEventListener('contextmenu', cancelCharges)
      win.removeEventListener('scroll', onScroll)
    }
    hero.removeEventListener('pointerdown', onPointerDown)
    if (doc) doc.removeEventListener('visibilitychange', onVisibilityChange)
    for (const [el, handler] of snapHandlers.splice(0)) el.removeEventListener('animationend', handler)
    if (viewObserver) { viewObserver.disconnect(); viewObserver = null }
    if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null }
    if (revealObserver) { revealObserver.disconnect(); revealObserver = null }
    if (video) { try { video.pause() } catch { /* detached film */ } }
    etch = null
    autoCharge = null
    userCharge = null
    titleDown = false
    ripples = []
  }

  const api = {
    start,
    stop,
    destroy: stop,
    buildBitmap,
    refreshPalette,
    pixelSnap,
    updateNav,
    getBitmap: () => bitmap,
    getGeometry: () => geom,
    palette: () => ({ ...palette }),
    isReducedMotion: () => reduced,
  }
  return api
}
