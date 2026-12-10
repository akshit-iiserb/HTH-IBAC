/* Hunting the Heavens — IBAC hero field.
 *
 * A faithful recreation of the omarchy.org hero engine, rebranded:
 *  - a pixel field aligned to a bitmap of the event name (painted live on canvas)
 *  - value-noise twinkle gated by an 8x8 Bayer dither threshold
 *  - cursor light with quadratic falloff, calmed near interactive ("quiet") zones
 *  - a wandering auto-cursor (Lissajous) that periodically fires star ripples
 *  - press-and-release anywhere in the sky fires an expanding star;
 *    press-and-release on the name itself replays a random "etch" effect on it
 *  - elements marked data-px-snap are translated onto the title's pixel grid
 *  - the black-hole film runs behind the name, inside the field
 */
"use strict";

/* EDIT ME: point this at the real registration form when it exists. */
const CONFIG = {
  registerUrl: "#register",
};

const THEME_ORDER = ["heavens", "midnight", "nebula"];
const THEME_LABELS = { heavens: "Event Horizon", midnight: "Midnight (mono)", nebula: "Nebula" };
/* Must mirror the [data-theme] blocks in styles.css */
const PALETTES = {
  heavens:  { dim:"#8a5570", fieldDim:"#46203a", mid:"#e07f4e", lit:"#f6a45c", hover:"#ffd9a3", crest:"#fff6d8" },
  midnight: { dim:"#8a8a8a", fieldDim:"#2c2c2c", mid:"#5f5f5f", lit:"#9a9a9a", hover:"#d4d4d4", crest:"#ffffff" },
  nebula:   { dim:"#7a5fc0", fieldDim:"#33255c", mid:"#6d4bd8", lit:"#9a6bff", hover:"#c4a6ff", crest:"#e9dcff" },
};

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const rand = (a, b) => a + Math.random() * (b - a);

/* Omarchy hero constants, decompiled from HeroPixelField */
const BAYER = [0,32,8,40,2,34,10,42,48,16,56,24,50,18,58,26,12,44,4,36,14,46,6,38,60,28,52,20,62,30,54,22,3,35,11,43,1,33,9,41,51,19,59,27,49,17,57,25,15,47,7,39,13,45,5,37,63,31,55,23,61,29,53,21];
const STAR = [
  "000000010000000","000000010000000","000000010000000","000000111000000","000000111000000",
  "011111111111110","001111111111100","000011111110000","000001111100000","000011111110000",
  "000011101110000","000011000110000","000110000011000","000100000001000","000000000000000",
];
const STAR_SIZE = 15;
const CELL_REACH = 12;          /* cursor light reach, in cells */
const QUIET_LINK = 96;          /* px: cursor calms within this of a link/button */
const QUIET_FIELD = 150;        /* px: ambient field calms within this of a link/button */
const CHARGE_TIME = 1.1;        /* s to full charge */
const STAR_FROM = 0.45, STAR_GROW = 1.6;
const BAND_STOPS = [ ["crest",0.26316], ["hover",0.36842], ["lit",0.57895], ["mid",0.73684], ["dim",1.00001] ];
const ETCH_EFFECTS = ["decrypt","fireworks","rings","rain","swarm","burn"];

/* ---------- deterministic noise (value noise + hash table) ---------- */
function makeNoise(seed) {
  const S = 128;
  let n = seed >>> 0;
  const rnd = () => (n = (n * 1664525 + 1013904223) >>> 0) / 4294967296;
  let field = new Float32Array(S * S);
  for (let i = 0; i < field.length; i++) field[i] = rnd();
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      let a = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
        a += field[(((y + dy) % S + S) % S) * S + (((x + dx) % S + S) % S)];
      out[y * S + x] = a / 9;
    }
    field = out;
  }
  let mn = Infinity, mx = -Infinity;
  for (const v of field) { if (v < mn) mn = v; if (v > mx) mx = v; }
  const range = (mx - mn) || 1;
  for (let i = 0; i < field.length; i++) field[i] = (field[i] - mn) / range;
  return field;
}
function makeHash(seed) {
  let n = seed >>> 0;
  const t = new Float32Array(4096);
  for (let i = 0; i < 4096; i++) t[i] = ((n = (n * 1664525 + 1013904223) >>> 0) / 4294967296);
  return t;
}
const NOISE = makeNoise(10407530);
const HASH = makeHash(663316);
function sampleNoise(x, y) {
  const S = 128;
  const i = Math.floor(x), j = Math.floor(y);
  const fx = x - i, fy = y - j;
  const c0 = ((j % S) + S) % S, c1 = (c0 + 1) % S, r0 = ((i % S) + S) % S, r1 = (r0 + 1) % S;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = NOISE[c0 * S + r0], b = NOISE[c0 * S + r1], c = NOISE[c1 * S + r0], d = NOISE[c1 * S + r1];
  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}
const cellHash = (col, row) => HASH[((row * 37 + col * 11) % 4096 + 4096) % 4096];

/* ---------- colour helpers ---------- */
const rgbCache = new Map();
function rgb(hex) {
  let c = rgbCache.get(hex);
  if (c) return c;
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (m) { const n = parseInt(m[1], 16); c = [n >> 16, (n >> 8) & 255, n & 255]; }
  else c = null;
  rgbCache.set(hex, c);
  return c;
}
function mix(hexA, hexB, t) {
  if (t <= 0) return hexA;
  if (t >= 1) return hexB;
  const a = rgb(hexA), b = rgb(hexB);
  if (!a || !b) return t < .5 ? hexA : hexB;
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
}

/* ---------- state ---------- */
const heroEl = $("#home");
const canvas = $("#heroCanvas");
const ctx = canvas.getContext("2d", { alpha: true });
const titleBox = $("#heroTitleBox");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;

let palette = PALETTES.heavens;
let bitmap = null;              /* { rows:[string], W, H } */
let geom = null;                /* geometry in device px */
let raf = 0, lastFrame = 0, inView = true;
const userCursor = { x: -1e4, y: -1e4, strength: 0, target: 0 };
const autoCursor = { x: -1e4, y: -1e4, strength: 0 };
let autoCharge = null, nextAutoAt = Infinity;
let userCharge = null, titleDown = false;
let ripples = [];
let etch = null;
const geomKey = { v: "" };

/* ---------- title bitmap generation ---------- */
function drawSpaced(c, text, cx, baseline, px, spacing) {
  c.font = `800 ${px}px Geist, "Arial Black", Arial, sans-serif`;
  const chars = [...text];
  const widths = chars.map((ch) => c.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1);
  let x = cx - total / 2;
  c.textAlign = "left"; c.textBaseline = "alphabetic";
  chars.forEach((ch, i) => { c.fillText(ch, x, baseline); x += widths[i] + spacing; });
}
async function buildBitmap() {
  try {
    await Promise.race([
      Promise.all([
        document.fonts.load('800 100px Geist'),
        document.fonts.load('500 20px Geist'),
      ]),
      new Promise((r) => setTimeout(r, 1800)),
    ]);
  } catch { /* fallback stack still renders */ }

  const src = document.createElement("canvas");
  src.width = 960; src.height = 400;
  const c = src.getContext("2d");
  c.fillStyle = "#000"; c.fillRect(0, 0, 960, 400);
  c.fillStyle = "#fff";
  drawSpaced(c, "HUNTING THE", 480, 142, 104, 10);
  drawSpaced(c, "HEAVENS", 480, 352, 168, 10);

  const data = c.getImageData(0, 0, 960, 400).data;
  let x0 = 960, x1 = 0, y0 = 400, y1 = 0;
  for (let y = 0; y < 400; y += 2) for (let x = 0; x < 960; x += 2) {
    if (data[(y * 960 + x) * 4] > 40) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  x0 = Math.max(0, x0 - 8); y0 = Math.max(0, y0 - 8);
  x1 = Math.min(959, x1 + 8); y1 = Math.min(399, y1 + 8);
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const W = 96, H = Math.max(18, Math.round((W * bh) / bw));
  const rows = [];
  for (let r = 0; r < H; r++) {
    let line = "";
    const sy0 = y0 + Math.floor((r * bh) / H), sy1 = y0 + Math.max(sy0 - y0 + 1, Math.floor(((r + 1) * bh) / H));
    for (let col = 0; col < W; col++) {
      const sx0 = x0 + Math.floor((col * bw) / W), sx1 = x0 + Math.max(sx0 - x0 + 1, Math.floor(((col + 1) * bw) / W));
      let mx = 0, sum = 0, cnt = 0;
      for (let y = sy0; y < sy1; y += 2) for (let x = sx0; x < sx1; x += 2) {
        const v = data[(y * 960 + x) * 4];
        if (v > mx) mx = v;
        sum += v; cnt++;
      }
      const avg = cnt ? sum / cnt : 0;
      line += (avg > 76 || (mx > 150 && avg > 42)) ? "1" : "0";
    }
    rows.push(line);
  }
  const halo = [];
  for (let r = 0; r < H; r++) {
    let hline = "";
    for (let col = 0; col < W; col++) {
      const near = rows[r][col] === "1"
        || (r > 0 && rows[r - 1][col] === "1") || (r < H - 1 && rows[r + 1][col] === "1")
        || (col > 0 && rows[r][col - 1] === "1") || (col < W - 1 && rows[r][col + 1] === "1");
      hline += near ? "1" : "0";
    }
    halo.push(hline);
  }
  bitmap = { rows, W, H, halo };
  titleBox.style.aspectRatio = `${W} / ${H}`;
}

/* ---------- geometry + ambient field strength ---------- */
function quietRects(dpr) {
  const heroRect = heroEl.getBoundingClientRect();
  const els = [
    ...$$("header a, header button"),
    ...$$("[data-hero-quiet]").flatMap((e) => [...e.querySelectorAll(":scope > *"), ...(e.matches("a,button") ? [e] : [])]),
  ];
  const seen = new Set();
  return els.filter((e) => {
    if (seen.has(e) || !e.isConnected || e.closest(".nav-ghost")) return false;
    seen.add(e); return true;
  }).map((e) => e.getBoundingClientRect())
    .filter((r) => r.width >= 1 && r.height >= 1)
    .map((r) => ({
      l: (r.left - heroRect.left) * dpr, t: (r.top - heroRect.top) * dpr,
      rr: (r.right - heroRect.left) * dpr, b: (r.bottom - heroRect.top) * dpr,
    }));
}
function distToRects(rects, x, y) {
  let best = Infinity;
  for (const r of rects) {
    const dx = Math.max(r.l - x, 0, x - r.rr), dy = Math.max(r.t - y, 0, y - r.b);
    const d = Math.hypot(dx, dy);
    if (d < best) best = d;
  }
  return best;
}
const quietLinks = (rects, x, y) => {
  if (!rects.length) return 1;
  const d = distToRects(rects, x, y);
  return d >= QUIET_LINK ? 1 : Math.pow(d / QUIET_LINK, 3);
};

function geometry() {
  if (!bitmap) return false;
  const wrapRect = heroEl.getBoundingClientRect();
  if (wrapRect.width < 1 || wrapRect.height < 1) return false;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const Wpx = Math.round(wrapRect.width * dpr), Hpx = Math.round(wrapRect.height * dpr);
  if (canvas.width !== Wpx) canvas.width = Wpx;
  if (canvas.height !== Hpx) canvas.height = Hpx;

  const tr = titleBox.getBoundingClientRect();
  const F = (tr.left - wrapRect.left) * dpr;
  const I = (tr.top - wrapRect.top) * dpr;
  const L = (tr.width * dpr) / bitmap.W;
  const R = (tr.height * dpr) / bitmap.H;
  const z0 = -Math.ceil(F / L) - 1, b0 = -Math.ceil(I / R) - 1;
  const cols = Math.ceil((Wpx - F) / L) - z0 + 1;
  const rowsN = Math.ceil((Hpx - I) / R) - b0 + 1;
  const quiet = quietRects(dpr);

  const field = new Float32Array(cols * rowsN);
  for (let gy = 0; gy < rowsN; gy++) {
    const cy = I + (b0 + gy + 0.5) * R;
    const ny = (cy / Hpx) * 2 - 1;
    const vert = reducedMotion ? 1 : clamp01((cy / dpr - 24) / 130) * .84 + .16;
    for (let gx = 0; gx < cols; gx++) {
      const cx = F + (z0 + gx + 0.5) * L;
      const nx = (cx / Wpx) * 2 - 1;
      const s = Math.hypot(nx, ny * Math.sqrt(.82));
      const radial = Math.pow(clamp01((s - .42) / .85), 2);
      let q = 1;
      if (quiet.length) {
        const d = distToRects(quiet, cx, cy);
        q = d >= QUIET_FIELD ? 1 : Math.pow(d / QUIET_FIELD, 3);
      }
      field[gy * cols + gx] = radial * vert * q;
    }
  }
  geom = { Wpx, Hpx, dpr, F, I, L, R, z0, b0, cols, rowsN, field, quiet };
  /* publish the cell size for --pxc units across the pixel containers */
  const cellCss = `${L / dpr}px`;
  $$(".pixel-container").forEach((el) => el.style.setProperty("--pxc", cellCss));
  return true;
}

/* ---------- pixel snap ---------- */
function pixelSnap() {
  if (!geom) return;
  const { F, I, L, R, dpr } = geom;
  const heroRect = heroEl.getBoundingClientRect();
  const ox = heroRect.left + F / dpr, oy = heroRect.top + I / dpr;
  const cw = L / dpr, ch = R / dpr;
  const els = $$("[data-px-snap]");
  for (const el of els) { el.style.transition = "none"; el.style.transform = ""; }
  for (const el of els) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1) continue;
    const mode = el.dataset.pxSnap || "both";
    const dx = mode.includes("x") ? Math.round((rect.left - ox) / cw) * cw + ox - rect.left : 0;
    const dy = (mode === "both" || mode === "y") ? Math.round((rect.top - oy) / ch) * ch + oy - rect.top : 0;
    el.style.transform = `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px)`;
  }
  requestAnimationFrame(() => els.forEach((el) => { el.style.transition = ""; }));
}

/* ---------- stars & ripples ---------- */
const chargeAmount = (t, start) => clamp01((t - start) / 1000 / CHARGE_TIME);
function spawnRipple(x, y, charge, t) {
  const from = STAR_FROM + STAR_GROW * charge;
  const spread = .92 + Math.random() * .16;
  ripples = [...ripples.slice(-3), {
    x, y, born: t,
    from, to: (from + 1 + 3.2 * charge) * spread,
    life: (.65 + .55 * charge) * spread,
  }];
}
function starSources(t) {
  const srcs = [];
  ripples = ripples.filter((r) => (t - r.born) / 1000 < r.life);
  for (const r of ripples) {
    const n = (t - r.born) / 1000 / r.life;
    const eased = 1 - Math.pow(1 - n, 3);
    srcs.push({ x: r.x, y: r.y, cellPx: geom.L * (r.from + (r.to - r.from) * eased), amp: Math.pow(1 - n, 1.7) });
  }
  if (userCharge) srcs.push({ x: userCharge.x, y: userCharge.y, cellPx: geom.L * (STAR_FROM + STAR_GROW * chargeAmount(t, userCharge.start)), amp: .9 });
  if (autoCharge) srcs.push({ x: autoCharge.x, y: autoCharge.y, cellPx: geom.L * (STAR_FROM + STAR_GROW * chargeAmount(t, autoCharge.start)), amp: .9 });
  return srcs;
}
function starAt(srcs, cx, cy) {
  let best = 0;
  for (const s of srcs) {
    const i = Math.floor((cx - s.x) / s.cellPx + STAR_SIZE / 2);
    const j = Math.floor((cy - s.y) / s.cellPx + STAR_SIZE / 2);
    if (i < 0 || j < 0 || i >= STAR_SIZE || j >= STAR_SIZE) continue;
    if (STAR[j][i] === "1" && s.amp > best) best = s.amp;
  }
  return best;
}

/* ---------- etch effects on the title ---------- */
function startEtch(name, ox, oy, intro = false) {
  etch = { name, ox, oy, intro, start: performance.now() + 30, dur: name === "decrypt" ? 1350 : 1150 };
}
function etchApply(col, row, base, t) {
  const e = etch;
  const p = clamp01((t - e.start) / e.dur);
  const settle = clamp01((t - (e.start + e.dur - 220)) / 220);
  const P = palette;
  const finish = (color) => (settle > 0 ? { color: mix(color, base, settle) } : { color });
  const blend = (color, amt) => finish(mix(base, color, amt * (1 - settle)));

  switch (e.name) {
    case "decrypt": {
      const d = cellHash(col, row);
      if (p < d * .82) {
        if (e.intro) return { skip: true };
        const choices = [P.crest, P.lit, P.hover, P.mid, P.dim];
        const idx = Math.floor(cellHash(col * 3 + 7, row * 5 + 1) * 5 + Math.floor(t / 45)) % 5;
        return finish(choices[Math.abs(idx)]);
      }
      return { color: base };
    }
    case "fireworks": {
      const dx = col - e.ox, dy = (row - e.oy) * 1.5;
      const dist = Math.hypot(dx, dy);
      const wave = p * 92;
      if (dist > wave) return { color: base };
      if (cellHash(col, row) < .22 && dist < wave - 6) return { skip: true };
      const near = Math.abs(dist - wave) < 3;
      return blend(near ? P.crest : mix(P.lit, P.crest, cellHash(col, row)), .95);
    }
    case "rings": {
      const dist = Math.hypot(col - e.ox, row - e.oy);
      const v = Math.sin(dist * .55 - p * 22);
      if (v > .55) return blend(P.crest, .9 * (1 - p * .4));
      if (v > 0) return blend(P.lit, .5 * (1 - p));
      return { color: base };
    }
    case "rain": {
      const head = (p * 1.6 - cellHash(col, 0)) * (bitmap.H + 6) - 2;
      const d = row - head;
      if (d >= 0 && d < 4) return blend(d < 1.5 ? P.crest : P.lit, (1 - d / 4) * (1 - p * .45));
      return blend(P.dim, .3 * (1 - p));
    }
    case "swarm": {
      const nv = .6 * sampleNoise(col * .09 + t * .0011, row * .09 + t * .0004)
               + .4 * sampleNoise(col * .045 - t * .0007, row * .045 - t * .0009);
      if (nv > .78 - p * .34) return blend(nv > .9 ? P.crest : P.lit, .9);
      return blend(P.dim, .45 * (1 - p));
    }
    case "burn": {
      const fromBottom = (bitmap.H - 1 - row) / bitmap.H;
      if (fromBottom < p * 1.3 - cellHash(col, row) * .18) {
        const flick = .5 + .5 * Math.sin(t * .02 + cellHash(col, row) * 40);
        return blend(flick > .35 ? P.crest : P.lit, .95);
      }
      return { color: base };
    }
    default: return { color: base };
  }
}

/* ---------- frame render ---------- */
const bandForRow = (row) => {
  const f = (row + .5) / bitmap.H;
  for (const [name, stop] of BAND_STOPS) if (f < stop) return palette[name];
  return palette.dim;
};
const inTitle = (col, row) => col >= 0 && row >= 0 && col < bitmap.W && row < bitmap.H && bitmap.rows[row][col] === "1";

function draw(t) {
  if (!geom || !bitmap) return;
  const { Wpx, Hpx, F, I, L, R, z0, b0, cols, rowsN, field } = geom;
  const ts = reducedMotion ? 0 : t / 1000;

  ctx.clearRect(0, 0, Wpx, Hpx);

  /* wandering auto-cursor (Lissajous), calmed near links */
  if (!reducedMotion) {
    autoCursor.x = Wpx * (.5 + .44 * (1 + .1 * Math.sin(ts * .11)) * Math.sin(ts * .65));
    autoCursor.y = Hpx * (.48 + .38 * (1 + .1 * Math.sin(ts * .09 + 2)) * Math.sin(ts * .39 + 1.1));
    const heroRect = heroEl.getBoundingClientRect();
    const target = quietLinks(geom.quiet, autoCursor.x, autoCursor.y) * .7;
    autoCursor.strength += (target - autoCursor.strength) * .08;
    void heroRect;

    if (!etch && t >= nextAutoAt) autoCharge = { x: autoCursor.x, y: autoCursor.y, start: t, charge: rand(0, .2) };
    if (autoCharge) {
      autoCharge.x = autoCursor.x; autoCharge.y = autoCursor.y;
      if (chargeAmount(t, autoCharge.start) >= autoCharge.charge) {
        spawnRipple(autoCharge.x, autoCharge.y, autoCharge.charge, t);
        autoCharge = null;
        nextAutoAt = t + rand(1, 2) * 1000;
      }
    }
  }
  userCursor.strength += (userCursor.target - userCursor.strength) * .3;

  const lights = [];
  if (userCursor.strength > .01) lights.push({ x: userCursor.x, y: userCursor.y, strength: userCursor.strength, reach: CELL_REACH * L * (.45 + .55 * userCursor.strength) });
  if (autoCursor.strength > .01) lights.push({ x: autoCursor.x, y: autoCursor.y, strength: autoCursor.strength, reach: CELL_REACH * L * (.45 + .55 * autoCursor.strength) });
  const lightAt = (cx, cy) => {
    let best = 0;
    for (const li of lights) {
      const d = Math.hypot(cx - li.x, cy - li.y);
      if (d < li.reach) { const v = Math.pow(1 - d / li.reach, 2) * li.strength; if (v > best) best = v; }
    }
    return best;
  };

  const srcs = reducedMotion ? [] : starSources(t);
  const hasStars = srcs.length > 0;
  const etchActive = !!etch && t >= etch.start && t <= etch.start + etch.dur;
  if (etch && t > etch.start + etch.dur) etch = null;

  /* ambient field */
  for (let gy = 0; gy < rowsN; gy++) {
    const row = b0 + gy;
    const cy = I + (row + .5) * R;
    const top = Math.round(I + row * R);
    const hgt = Math.round(I + (row + 1) * R) - top;
    for (let gx = 0; gx < cols; gx++) {
      const col = z0 + gx;
      if (inTitle(col, row)) continue;
      const f = field[gy * cols + gx];
      let h = 0;
      if (f > .002) {
        const cxN = col / 9, cyN = row / 9;
        const nv = .6 * sampleNoise(cxN + ts * .14, cyN - ts * .055)
                 + .4 * sampleNoise(cxN * .55 - ts * .08, cyN * .55 + ts * .06);
        const tw = .5 + .5 * Math.sin(ts * 1.1 + cellHash(col, row) * 6.283);
        h = f * (.3 + .52 * nv * nv + .18 * tw) * .44;
      }
      const cx = F + (col + .5) * L;
      const yInt = lightAt(cx, cy);
      h += yInt * .6;
      const bInt = hasStars ? starAt(srcs, cx, cy) : 0;
      h += bInt * 1.15;
      const threshold = .78 * ((BAYER[(row & 7) * 8 + (col & 7)] + .5) / 64) + .22 * HASH[(row & 63) * 64 + (col & 63)];
      if (h <= threshold) continue;
      const se = Math.max(yInt, bInt);
      ctx.fillStyle = se > .34 ? palette.lit : se > .1 ? palette.mid : (palette.fieldDim || palette.dim);
      const left = Math.round(F + col * L);
      ctx.fillRect(left, top, Math.round(F + (col + 1) * L) - left, hgt);
    }
  }

  /* the name itself — first a 1-cell shadow halo so the letters stay legible
     over the brightest part of the accretion disk */
  if (bitmap.halo) {
    ctx.fillStyle = "rgba(10,2,22,.5)";
    for (let row = 0; row < bitmap.H; row++) {
      const top = Math.round(I + row * R);
      const hgt = Math.round(I + (row + 1) * R) - top;
      const hRow = bitmap.halo[row], tRow = bitmap.rows[row];
      let runStart = -1;
      for (let col = 0; col <= bitmap.W; col++) {
        const on = col < bitmap.W && hRow[col] === "1";
        if (on) { if (runStart < 0) runStart = col; continue; }
        if (runStart >= 0) {
          const left = Math.round(F + runStart * L);
          ctx.fillRect(left, top, Math.round(F + col * L) - left, hgt);
          runStart = -1;
        }
        void tRow;
      }
    }
  }
  const anyLightNearTitle = lights.some((li) => li.x > F - li.reach && li.x < F + bitmap.W * L + li.reach && li.y > I - li.reach && li.y < I + bitmap.H * R + li.reach);
  for (let row = 0; row < bitmap.H; row++) {
    const top = Math.round(I + row * R);
    const hgt = Math.round(I + (row + 1) * R) - top;
    const rowStr = bitmap.rows[row];
    if (!hasStars && !anyLightNearTitle && !etchActive) {
      /* idle: merge runs of the same band colour */
      const base = bandForRow(row);
      let runStart = -1;
      for (let col = 0; col <= bitmap.W; col++) {
        if (col < bitmap.W && rowStr[col] === "1") { if (runStart < 0) runStart = col; continue; }
        if (runStart >= 0) {
          ctx.fillStyle = base;
          const left = Math.round(F + runStart * L);
          ctx.fillRect(left, top, Math.round(F + col * L) - left, hgt);
          runStart = -1;
        }
      }
      continue;
    }
    for (let col = 0; col < bitmap.W; col++) {
      if (rowStr[col] !== "1") continue;
      const cx = F + (col + .5) * L, cy = I + (row + .5) * R;
      const inten = Math.max(lightAt(cx, cy), hasStars ? starAt(srcs, cx, cy) : 0);
      let color = inten > .45 ? palette.crest : inten > .12 ? palette.hover : bandForRow(row);
      if (etchActive) {
        const res = etchApply(col, row, color, t);
        if (res.skip) continue;
        color = res.color;
      }
      const left = Math.round(F + col * L);
      ctx.fillStyle = color;
      ctx.fillRect(left, top, Math.round(F + (col + 1) * L) - left, hgt);
    }
  }
}

function loop(t) {
  raf = requestAnimationFrame(loop);
  if (t - lastFrame < 25) return;   /* ~40fps, like the original */
  lastFrame = t;
  draw(t);
}
function startLoop() {
  if (reducedMotion) { draw(0); return; }
  if (!raf) raf = requestAnimationFrame(loop);
}

/* ---------- pointer choreography ---------- */
const toField = (e) => {
  const r = heroEl.getBoundingClientRect();
  const dpr = geom ? geom.dpr : Math.min(devicePixelRatio || 1, 2);
  return {
    inside: e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom,
    x: (e.clientX - r.left) * dpr, y: (e.clientY - r.top) * dpr,
    cx: e.clientX, cy: e.clientY,
  };
};
const insideTitle = (x, y) => {
  if (!geom) return false;
  const { F, I, L, R } = geom;
  return x >= F && y >= I && x < F + bitmap.W * L && y < I + bitmap.H * R;
};
const onInteractive = (target) =>
  target instanceof Element && target.closest("a, button, input, select, textarea, label, [role='button'], header") !== null;

window.addEventListener("pointermove", (e) => {
  if (!geom || reducedMotion) return;
  const p = toField(e);
  if (!userCharge) userCursor.target = p.inside ? quietLinks(geom.quiet, p.x, p.y) : 0;
  if (p.inside) { userCursor.x = p.x; userCursor.y = p.y; }
  if (finePointer && p.inside) heroEl.style.cursor = insideTitle(p.x, p.y) ? "pointer" : "";
  else if (p.inside) heroEl.style.cursor = "";
}, { passive: true });

heroEl.addEventListener("pointerdown", (e) => {
  if (!geom || reducedMotion) return;
  const p = toField(e);
  if (!p.inside) return;
  userCursor.x = p.x; userCursor.y = p.y;
  if (insideTitle(p.x, p.y)) { titleDown = true; return; }
  if (!onInteractive(e.target)) userCharge = { x: p.x, y: p.y, start: performance.now() };
});
window.addEventListener("pointerup", (e) => {
  if (!geom || reducedMotion) { titleDown = false; userCharge = null; return; }
  const p = toField(e);
  if (titleDown) {
    titleDown = false;
    if (p.inside && insideTitle(p.x, p.y)) {
      const { F, I, L, R } = geom;
      const ox = Math.round((p.x - F) / L), oy = Math.round((p.y - I) / R);
      startEtch(ETCH_EFFECTS[Math.floor(Math.random() * ETCH_EFFECTS.length)], ox, oy);
    }
    return;
  }
  if (userCharge) {
    spawnRipple(userCharge.x, userCharge.y, chargeAmount(performance.now(), userCharge.start), performance.now());
    userCharge = null;
  }
});
const cancelCharges = () => { userCharge = null; titleDown = false; autoCharge = null; };
window.addEventListener("pointercancel", cancelCharges, { passive: true });
window.addEventListener("contextmenu", cancelCharges, { passive: true });

/* pause when the hero is off screen */
new IntersectionObserver(([entry]) => {
  inView = entry.isIntersecting;
  if (reducedMotion) return;
  if (inView && !raf) { lastFrame = 0; raf = requestAnimationFrame(loop); }
  if (!inView && raf) { cancelAnimationFrame(raf); raf = 0; }
}, { rootMargin: "64px" }).observe(heroEl);

/* ---------- theme ---------- */
function applyTheme(name) {
  if (!PALETTES[name]) name = "heavens";
  document.documentElement.dataset.theme = name;
  palette = PALETTES[name];
  try { localStorage.setItem("hunting-heavens-theme", name); } catch {}
  $("#themeBtn").setAttribute("aria-label", `Change theme — ${THEME_LABELS[name]} (T)`);
  if (reducedMotion) draw(0);
}
function cycleTheme() {
  const cur = document.documentElement.dataset.theme || "heavens";
  applyTheme(THEME_ORDER[(THEME_ORDER.indexOf(cur) + 1) % THEME_ORDER.length]);
}
$("#themeBtn").addEventListener("click", cycleTheme);
window.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t instanceof Element && (t.closest("input, textarea, select, [contenteditable]"))) return;
  if (e.key === "t" || e.key === "T") cycleTheme();
});

/* ---------- nav ground + ghost fade ---------- */
const navBar = $("#navBar"), navGhost = $("#navGhost");
let scrollQueued = false;
function updateNav() {
  scrollQueued = false;
  const heroH = heroEl.offsetHeight, navH = 56;
  const start = Math.max(0, heroH - navH - 260);
  const p = clamp01((window.scrollY - start) / 260);
  const smooth = p * p * (3 - 2 * p);
  navBar.style.setProperty("--nav-surface", smooth.toFixed(3));
  navBar.classList.toggle("past-hero", window.scrollY > heroH - navH - 10);
  navGhost.style.opacity = String(1 - smooth);
  navGhost.style.visibility = smooth >= 1 ? "hidden" : "visible";
}
window.addEventListener("scroll", () => {
  if (!scrollQueued) { scrollQueued = true; requestAnimationFrame(updateNav); }
}, { passive: true });

/* ---------- mobile menu ---------- */
const navToggle = $("#navToggle"), siteMenu = $("#siteMenu");
function setMenu(open) {
  navToggle.setAttribute("aria-expanded", String(open));
  siteMenu.hidden = !open;
  navGhost.classList.toggle("menu-open", open);
}
navToggle.addEventListener("click", () => setMenu(navToggle.getAttribute("aria-expanded") !== "true"));
siteMenu.addEventListener("click", (e) => { if (e.target.closest("a")) setMenu(false); });

/* ---------- stagger elements: hand transform back to pixel-snap when done ---------- */
$$("[data-hero-stagger][data-px-snap]").forEach((el) => {
  el.addEventListener("animationend", () => { el.style.animation = "none"; pixelSnap(); }, { once: true });
});

/* ---------- scroll reveal ---------- */
const revealIO = new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) { en.target.classList.add("in"); revealIO.unobserve(en.target); }
}, { threshold: .12 });
$$(".reveal").forEach((el) => revealIO.observe(el));

/* ---------- resize ---------- */
let resizeTimer = 0;
const ro = new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (geometry()) { pixelSnap(); if (reducedMotion) draw(0); }
    updateNav();
  }, 60);
});
ro.observe(heroEl);
ro.observe(titleBox);

/* ---------- boot ---------- */
$$("[data-register-link]").forEach((a) => {
  if (CONFIG.registerUrl && CONFIG.registerUrl !== "#register") {
    a.href = CONFIG.registerUrl;
    if (/^https?:\/\//.test(CONFIG.registerUrl)) { a.target = "_blank"; a.rel = "noopener"; }
  }
});

const video = $("#bhVideo");
if (video) {
  video.playbackRate = .85;
  if (reducedMotion) { video.removeAttribute("autoplay"); video.pause(); }
  else video.play().catch(() => {});
}

(async () => {
  let saved = "heavens";
  try { saved = localStorage.getItem("hunting-heavens-theme") || "heavens"; } catch {}
  document.documentElement.dataset.theme = PALETTES[saved] ? saved : "heavens";
  palette = PALETTES[document.documentElement.dataset.theme];

  await buildBitmap();
  if (geometry()) {
    pixelSnap();
    startLoop();
    if (!reducedMotion) {
      nextAutoAt = performance.now() + rand(900, 1700);
      /* the name etches itself in on arrival, like omarchy.org */
      setTimeout(() => startEtch("decrypt", Math.round(bitmap.W / 2), Math.round(bitmap.H / 2), true), 300);
    } else {
      draw(0);
    }
  }
  updateNav();
})();
