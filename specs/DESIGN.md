# HTH 2027 - Design System & UX

**Design language: "Pixel Nocturne"** - a 1-bit observatory print rendered on a dark terminal.
Visual language lives here. `specs/ui-design.md`, if the club adds one later, is a theme
appendix that may override tokens. Structural UX rules in this file still apply.

## 0. References

| Source | What it contributes |
|---|---|
| `design-inspo/website_core_theme.png` (Omarchy site) | Composition: tiny chrome, centered hero, huge negative space, pixel-dithered orb, serif wordmark + mono tagline, sharp edges, one warm accent on a near-black field |
| `design-inspo/moving_animition_behind_name.png` (980x980) | Hero black hole still: dithered pixel ring, orange/cream/rust on a light field. Light-field variant; alternate art, not the poster |
| `design-inspo/blaxk_hole_inspo.mp4` (1024x1024, 1.92 s) | The animated black hole loop: 25 fps, silent, seamless. Primary hero animation |
| `design-inspo/animation_inspo.mp4` (1888x966, 25 s) | Motion reference: ambient, slow, continuous movement with no cuts or bounce |
| `design-inspo/IBAC_logo.png` (447x447) | Club mark: pixel "IBAC" lettering, white on an opaque black square. Use as-is with screen blending |
| omarchy.org | Inspiration only: dark themeable surface, pixel-container rhythm, mono utility type, minimal nav, dither/pixel art as the hero image |

We borrow Omarchy's *attitude* (quiet, dark, pixel-art hero, mono chrome, sharp geometry),
not its layout or content. HTH owns the black hole, the IBAC mark and the puzzle-app structure.

## 1. Design language

Three ideas held together:

1. **Observatory instrument** - dark field, thin measuring lines, small caps labels, coordinates.
2. **1-bit astronomy print** - dithered imagery, cream ink on night, no smooth gradients.
3. **Terminal utility** - monospace for everything operational; serif for voice.

Mood: quiet, nocturnal, precise, slightly mysterious. Never cute, never neon, never glossy.
The interface should feel like a printed star chart viewed on an old terminal.

## 2. Color palette

Sampled from the reference images. Use tokens only - no raw hex in components.

| Token | Hex | Role |
|---|---|---|
| `--void` | `#030D18` | Page background, overlay backdrop |
| `--ink` | `#071320` | App background behind panels |
| `--panel` | `#0B1724` | Cards, forms, tables |
| `--panel-2` | `#101E2C` | Hover / raised rows |
| `--slate` | `#343853` | Secondary surface, map frame |
| `--line` | `#223042` | Default 1px borders and rules |
| `--line-strong` | `#3A4759` | Active border, table header rule |
| `--text` | `#FDDEC6` | Primary text, wordmark |
| `--text-dim` | `#C8B692` | Secondary text, prose captions |
| `--text-muted` | `#958D89` | Metadata, disabled, locked |
| `--accent` | `#F9A968` | The single accent: focus, active, constellation lines, pointing |
| `--accent-soft` | `#F9CB9C` | Solved highlights, hover text on accent |
| `--ember` | `#9C6D49` | Deep accent, pressed states, story rules |
| `--bonus` | `#F6A21A` | Pointing bonus, star markers |
| `--danger` | `#BC4525` | Errors, destructive actions, failed state |
| `--ok` | `#C8B692` | Success text (keep success restrained; no green) |

Rules:

- One accent hue per view. Amber is for interaction and astronomy; rust only for danger.
- No pure black (`#000`) or pure white (`#fff`). Use `--void` and `--text`.
- No smooth multi-color gradients. Texture comes from dithering, not gradients.
- Large art may use its own orange/cream/rust palette; UI chrome stays within tokens.

## 3. Typography

| Role | Family | Fallback |
|---|---|---|
| Display / voice | **Instrument Serif** | `"Iowan Old Style", Georgia, serif` |
| UI / utility / mono | **JetBrains Mono** | `ui-monospace, "SFMono-Regular", Menlo, monospace` |
| Pixel accent | **Silkscreen** | `"VT323", monospace` |

Self-host the fonts in `src/assets/fonts/` (woff2) or load from the club's chosen CDN. If a
font is unavailable, fall back - never substitute a novelty display face.

| Token | Size | Use |
|---|---|---|
| `--fs-hero` | `clamp(3.5rem, 13vw, 10.5rem)` | Landing wordmark |
| `--fs-h1` | `clamp(2.25rem, 6vw, 3.75rem)` | Section intro, page titles |
| `--fs-h2` | `clamp(1.5rem, 3.5vw, 2.25rem)` | Card and story titles |
| `--fs-prose` | `clamp(1.125rem, 2.5vw, 1.25rem)` | Story and guidelines (serif, 1.65 line-height) |
| `--fs-body` | `0.9375rem` | UI text (mono, 1.5) |
| `--fs-label` | `0.6875rem` | Uppercase mono labels, tracking `0.14em` |
| `--fs-micro` | `0.625rem` | Badges, footnotes, tracking `0.12em` |

Rules:

- Hero and section titles: Instrument Serif, weight 400, uppercase for the hero only,
  `line-height: 0.85`, tracking `-0.01em`.
- Prose uses the serif at a comfortable measure (62ch max). UI copy uses mono.
- Mono labels are uppercase with wide tracking. Never uppercase a sentence of body copy.
- Pixel font only for numerals, tiny stamps and the "2027" marker. Never body text.

## 4. Layout

Breakpoints: base 360-767, `md` 768-1023, `lg` 1024+.
Page gutter: 16 px base, 24 px `md`, 32 px `lg`. Content max: 1120 px; prose max 62ch.

### 4.1 Landing (`/`, signed out)

The Omarchy composition, translated:

```
+--------------------------------------------------------------+
| [IBAC mark]                              2027      ADMIN       |  header, 56px
+--------------------------------------------------------------+
|                                                              |
|                    (black hole loop)                         |
|                                                              |
|                       H U N T I N G                          |
|                       T H E   H E A V E N S                  |
|                                                              |
|              a campus puzzle hunt (serif tagline)            |
|                     IBAC - 2027 (mono label)                 |
|                                                              |
|                  +------------------------+                  |
|                  |      TEAM ACCESS       |                  |
|                  |  USERNAME  [________]  |                  |
|                  |  PASSWORD  [________]  |                  |
|                  |  [      ENTER       ]  |                  |
|                  +------------------------+                  |
|                      new team?              |
|                  [      REGISTER       ]                     |
|                                                              |
|  IBAC mark        Hunting the Heavens 2027        EST. 2027   |
+--------------------------------------------------------------+
```

- Hero: centered, `min-height: calc(100svh - 56px)` on `md+`, generous padding on mobile.
- The black hole sits **behind** the wordmark, centered, 60-90vw wide, never above it.
  It is the looping video from section 8.1, with frame 0 as poster.
- Wordmark breaks as `HUNTING` / `THE HEAVENS` (two lines) at every size.
- Below the tagline: the login panel first, then the register action below it.
- Register expands the same panel (join code, team name, username, password) with a
  "back to login" link. Do not navigate away from the stage.
- The login panel is the only bordered box in the hero; keep everything else airy.

### 4.2 App shell (signed in)

- Header 56 px: small HTH wordmark left; team name, labelled MAP button (icon + word, never icon-only), logout right.
- Content column max 640 px, centered; cards stacked with 16 px gaps.
- Menu: three full-width section cards, each a panel with a pixel numeral, serif title and
  mono status badge. Locked cards are dimmed (`--text-muted`) and not links.
- Puzzle view: sticky progress strip under the header (segmented, one block per question),
  then the active card. Story pages render as prose panels before the prompt.
- Map: full-screen overlay, not a route.

### 4.3 Admin shell

- `lg`: fixed 220 px sidebar with IBAC mark and mono nav (OVERVIEW, TEAMS, CONTENT, FEED,
  HISTORY); content fills the rest.
- Base/`md`: top bar with menu toggle; tables become stacked cards.
- Same palette as the contestant app - admin is denser, not a different theme.
- Forms and tables max-width none; use the full work area.

Spacing scale: `4 8 12 16 24 32 48 64 96`. Use `24`/`32` inside panels, `64`+ between major
blocks. Whitespace is a feature.

## 5. Components

| Component | Anatomy | States |
|---|---|---|
| Button | 1 px border, square, mono 12 px uppercase, tracking .14em, 12x20 padding | default, hover (amber border/text), active (1 px down), disabled (40%), destructive (rust) |
| Primary button | `--text` fill, `--void` text | hover: `--accent-soft` fill |
| Ghost button | transparent, `--line` border | hover: `--panel-2` |
| Input | transparent/`--ink`, 1 px border, mono 16 px on mobile / 14 px desktop, 12 px padding | focus: amber outline offset 2; error: rust border + message |
| Panel | `--panel`, 1 px `--line`, no radius, no shadow | - |
| Badge | mono micro uppercase, 1 px border, 4x8 padding | open (cream), locked (muted), solved (accent-soft), pending (amber), failed (rust) |
| Section card | pixel numeral, serif title, mono status, optional arrow | locked (dim, no hover), open (hover border amber), complete (accent rule) |
| Question card | optional 16:9 image, serif prompt, story pages, input + action, attempts, feedback | available, pending, solved, failed |
| Attempt meter | small square blocks, filled = used | 0-2 or unlimited (`∞`) |
| Breadcrumb | mono micro, `/` separators, last item cream | - |
| Carousel | prev/next square buttons + block dots | - |
| Map overlay | full-screen sheet, 1 px frame, map image, SVG lines/points, legend | empty, partial, complete |
| Dialog | centered panel on `rgba(3,13,24,.9)` backdrop | - |
| Toast | bottom-left panel, mono, 1 px border | info, error |
| Table | mono 12 px, sticky uppercase header, 1 px row rules | hover row `--panel-2` |
| Skeleton | bordered block with dithered shimmer | - |
| Empty / error state | pixel glyph, one serif line, one mono action | - |

Component rules:

- Radius 0 everywhere except the black hole plate and the IBAC mark (images).
- Borders do the work of shadows. No `box-shadow` anywhere.
- Icons: inline SVG, 1.5 px stroke, square line caps, 20 px grid. No emoji as icons.
- Status is always icon + text, never color alone.
- Buttons and links have distinct roles: buttons submit, links navigate.
- Inputs keep their labels visible; placeholders are examples, never labels.

## 6. Illustration

- **Black hole** is the hero illustration and the only large image on the landing page.
  Primary source: `design-inspo/blaxk_hole_inspo.mp4` (silent 1.92 s loop; dark
  purple-black field, black core, red/orange ring). Poster: frame 0 exported from the loop.
  The supplied still `moving_animition_behind_name.png` is a light-field variant - keep it
  as an alternate asset, not as the hero poster. Sources stay untouched; derived files live
  under `src/assets/hero/`.
- The loop already sits on a dark field: feather its edges with a radial mask (opaque to
  ~45% radius, transparent by ~70%) so the square dissolves into `--void`. No keying is
  required for the video. Do not add a light plate behind the wordmark.
- If the light-field still is ever used on a dark surface, key it: alpha 0 for pixels that
  are light and near-neutral (max channel > 0.5 and channel spread < 0.09), keep the ring,
  then fade the outer 20% radially. This was verified against the supplied image. Never use
  `multiply` (it kills the ring); `screen` alone keeps the still's gray field.
- **IBAC mark**: the PNG is white on opaque black. On dark surfaces use
  `mix-blend-mode: screen` and `image-rendering: pixelated`. Keep it at its native aspect;
  never recolor, trace or stretch it. Minimum size 24 px.
- **Campus map**: real map image from storage inside a `--slate` frame. Do not invert it;
  dim to 80% brightness and draw the constellation overlay above it with a dark 3 px
  under-stroke and amber 2 px line, cream 8 px points and mono labels.
- Question images: natural aspect, max height 320 px, 1 px border, no rounding, no captions
  unless the content provides one.
- No stock photography, no generic space clipart, no AI-generated filler art.

## 7. Decoration

- **Dither texture**: 1-bit Bayer/noise tile at 4-8% opacity over large fields; never over
  text. Use a tiny repeating SVG or PNG, not a heavy shader.
- **Star specks**: sparse 1 px dots, max ~20 per viewport, static (drift only in the hero).
- **Rules**: 1 px `--line` horizontal rules between major sections; short 48 px rules as
  labels' prefix.
- **Corner ticks**: 8 px L-shaped marks at panel corners for the "instrument" feel; use on
  the map frame, hero stage and big panels only.
- **Stamps**: tiny outlined mono stamps (`SOLVED`, `2027`, `S3`) rotated 0 degrees - no
  fake rubber-stamp rotation.
- Keep decoration below 10% of the visual weight. If a screen feels busy, remove texture.

## 8. Motion

Motion is slow, mechanical and optional.

### 8.1 Hero black hole

The hero uses the supplied animated loop, not a CSS imitation:
`design-inspo/blaxk_hole_inspo.mp4` (1024x1024, 25 fps, 1.92 s, seamless silent loop).

- Markup: `<video autoplay muted loop playsinline preload="auto" poster="...">`,
  `aria-hidden="true"`, no controls. Poster: frame 0 of the loop.
- Ship a derived, compressed loop: `src/assets/hero/black-hole.webm` (VP9) plus
  `black-hole.mp4` (H.264) fallback, under 2 MB, poster `black-hole.png`.
- The loop's field is dark; feather the edges with a radial mask into `--void`
  (section 6). No color keying for the video.
- Size: 60-90vw, max 720 px, centered behind the wordmark, `pointer-events: none`.
- Opacity 0.85-1.0. The ring is atmosphere; never put body copy over it.
- Pause when the hero leaves the viewport or the tab is hidden
  (`IntersectionObserver` + `visibilitychange`) and resume on return.
- `animation_inspo.mp4` is the motion reference: slow, ambient, continuous, no cuts,
  no bounce. Take the tempo from it; do not copy its content.
- No scroll parallax on base/mobile; at most 4 px on `lg`.
- Fallback: if the video fails to load, show the poster at the same size.

### 8.2 UI motion

| Interaction | Motion |
|---|---|
| Hover / focus color | 120 ms `ease-out` |
| Button press | `translateY(1px)`, 80 ms |
| Page enter | 180 ms fade + 4 px rise |
| Overlay / dialog | 180 ms fade, panel 160 ms rise |
| Toast | 160 ms rise, auto-dismiss 4 s |
| Loading | Block cursor blink `steps(1)` 1 s, or dithered shimmer |
| Map reveal | 400 ms line draw (`stroke-dashoffset`), 200 ms point fade |

Easing: `cubic-bezier(.2, 0, 0, 1)`. No bounce, no spring, no long eases over 400 ms.

### 8.3 Reduced motion

`prefers-reduced-motion: reduce`: show the black hole poster instead of playing the loop,
map lines appear instantly, page transitions become instant, cursor blink stays (it is a
loading affordance) or becomes a static ellipsis. Never hide information behind motion.

## 9. States

| State | Presentation | Copy direction |
|---|---|---|
| Loading | Skeleton panels, mono "ACQUIRING SIGNAL" | - |
| Empty | Pixel glyph, serif line, mono action | "Nothing here yet" |
| Error | Rust rule, serif line, retry button | "Signal lost. Check your connection and retry." |
| Locked | Dim panel, lock glyph, no hover | "Solve the previous section to unlock." |
| Available | Full contrast, amber focus | - |
| Pending | Input disabled, amber badge | "An organizer is checking your answer." |
| Solved | Cream/accent badge, input replaced by summary | "Solved" |
| Failed | Rust badge, no input | "No attempts left. Ask an organizer." |
| Pointing requested | Amber badge on card | "Pointing check requested." |
| Pointing approved | Bonus badge | "+N bonus" |

## 10. Accessibility

- Target WCAG 2.1 AA. Cream `--text` on `--void` passes easily; muted text is for
  metadata only, never for essential instructions.
- Never place body text over the black hole; if the wordmark overlaps, keep a radial scrim
  of `--void` behind it and verify 4.5:1 contrast.
- Visible amber focus outline (2 px offset) on every interactive element.
- Touch targets >= 44x44 px. Mobile inputs >= 16 px font to avoid iOS zoom.
- Semantic landmarks, one `h1` per screen, labelled inputs, `aria-live="polite"` for
  submission results and attempt counts.
- Map overlay traps focus, closes on Escape, and has a text list of revealed points.
- Decorative art uses `alt=""`; IBAC mark uses `alt="IBAC"`.
- Respect `prefers-reduced-motion` and allow zoom.

## 11. Copy

Voice: warm, concise, astronomical without being cryptic. Second person. No spoilers.
Labels are terse; prose can breathe.

- Landing eyebrow: `IBAC - 2027`
- Tagline: `a campus puzzle hunt` (club can edit via `game_config`)
- Auth heading: `TEAM ACCESS`
- Primary action: `ENTER`
- Below login: `NEW TEAM?` + `REGISTER`
- Attempts: `1 ATTEMPT LEFT`
- Wrong: `Not quite. 1 attempt left.`
- Pending: `An organizer is checking your answer.`
- Locked section: `Solve every question in Section 1 to unlock.`
- Pointing: `REQUEST POINTING CHECK`
- Empty feed: `All clear. No submissions waiting.`

Errors say what to do next, never blame the user. No exclamation marks in chrome.

## 12. Design rules

**Do**

- Lead with one big quiet idea per screen; leave space around it.
- Keep the palette to void, cream and one amber accent per view.
- Use serif for voice, mono for utility, pixel only for stamps.
- Use 1 px rules, square corners and alignment to structure the page.
- Use dithered texture and the supplied black hole art for atmosphere.
- Make locked, pending and solved states unmistakable with icon + text.
- Animate slowly and only when it adds meaning.

**Don't**

- No rounded pills, glassmorphism, neon glow, drop shadows or smooth rainbow gradients.
- No emoji as UI icons, no stock photography, no generic planet clipart.
- No more than two type families on a screen (pixel stamps excluded).
- No text over busy art without a scrim.
- No fast, bouncy or looping motion outside the hero.
- No pure black or pure white.
- No recoloring or redrawing the IBAC mark or the black hole.
- No centered long-form prose; center only the hero and short empty states.
- No second accent hue competing with amber.

## 13. Tokens

```css
:root {
  /* color */
  --void: #030D18;      --ink: #071320;       --panel: #0B1724;
  --panel-2: #101E2C;   --slate: #343853;     --line: #223042;
  --line-strong: #3A4759;
  --text: #FDDEC6;      --text-dim: #C8B692;  --text-muted: #958D89;
  --accent: #F9A968;    --accent-soft: #F9CB9C;
  --ember: #9C6D49;     --bonus: #F6A21A;     --danger: #BC4525;
  --ok: #C8B692;

  /* type */
  --font-display: "Instrument Serif", "Iowan Old Style", Georgia, serif;
  --font-mono: "JetBrains Mono", ui-monospace, "SFMono-Regular", Menlo, monospace;
  --font-pixel: "Silkscreen", "VT323", monospace;

  /* space */
  --s-1: 4px;  --s-2: 8px;  --s-3: 12px; --s-4: 16px; --s-5: 24px;
  --s-6: 32px; --s-7: 48px; --s-8: 64px; --s-9: 96px;

  /* structure */
  --radius: 0px;
  --border: 1px solid var(--line);
  --page-max: 1120px;
  --measure: 62ch;

  /* motion */
  --dur-fast: 120ms; --dur: 180ms; --ease: cubic-bezier(.2, 0, 0, 1);

  /* layers */
  --z-nav: 40; --z-overlay: 60; --z-toast: 80;
}
```

## 14. Assets and handoff

| Asset | Location | Notes |
|---|---|---|
| Omarchy reference | `design-inspo/website_core_theme.png` | Inspiration only; do not ship |
| Black hole loop | `design-inspo/blaxk_hole_inspo.mp4` | 1024x1024, 25 fps, 1.92 s; dark field; hero source |
| Black hole still | `design-inspo/moving_animition_behind_name.png` | Light-field variant; alternate art, not the poster |
| Motion reference | `design-inspo/animation_inspo.mp4` | 1888x966, 25 s; inspiration only, do not ship |
| IBAC mark | `design-inspo/IBAC_logo.png` | White on black; screen blend on dark |
| Fonts | `src/assets/fonts/` | Instrument Serif, JetBrains Mono, Silkscreen (woff2) |
| Derived hero loop | `src/assets/hero/black-hole.{webm,mp4}` | Masked, compressed, <2 MB, plus `black-hole.png` poster |

Implementation notes for the agent:

- Put all tokens in `src/styles.css` under `:root`; no component may hardcode a color.
- Build a tiny `components/` layer (button, input, badge, panel, overlay) before screens.
- Verify the landing page at 360 px: the wordmark must not collide with the black hole
  edges, and the login panel must be fully visible without horizontal scroll.
- Add a screenshot check at the end of the foundation phase: landing (mobile + desktop),
  menu, question card, map overlay, admin table.

## 15. Frontend process

`specs/Frontend_skills.md` is required reading for every frontend ticket. `DESIGN.md` is the
confirmed direction, so an agent should not re-ask the intent questions, but must not
diverge silently either.

The skill's required outputs, answered once for this project:

- **Who:** a team of college students on their phones, walking campus mid-hunt; and the
  organizing committee running the event from a laptop.
- **What they must accomplish:** solve the next riddle, reach the place, enter the answer;
  organizers verify submissions, unblock teams and edit content.
- **Feel:** nocturnal, quiet, precise, a little mysterious - a printed star chart read on a
  terminal.

- **Domain (5+):** observatory, star chart, field journal, puzzle hunt, checkpoint,
  dithered print, instrument panel, night walk.
- **Color world (5+):** night sky, aged cream paper, amber instrument light, eclipse rust,
  slate map table, ink.
- **Signature:** the dithered black hole loop behind the serif wordmark, surrounded by mono
  instrument labels.
- **Defaults to reject:** generic dark SaaS dashboard -> observatory instrument; neon space
  gradient -> 1-bit dither with one amber accent; rounded cards and pill buttons -> square
  panels with 1 px rules.

Before showing a screen, run the skill's checks: swap test, squint test, signature test,
token test. Record any deliberate deviation in `state.md`.
