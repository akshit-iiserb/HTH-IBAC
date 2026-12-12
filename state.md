# HTH 2027 - Agent State

Read this first. Then `AGENTS.md`, then the active ticket in `specs/IMPLEMENTATION_PLAN.md`.
This file is the handoff between chat sessions: keep it current, keep it short.

Last updated: 2026-12-12
Active ticket: none - implementation complete; live Supabase/Vercel verification pending (operator)
Phase: Complete (mock + PGlite verified). 654 tests passing; V1-V4 independent verification done, defects fixed

## How to use this file

- Read it at the start of every session; update it before ending one.
- Work one ticket at a time. Set it to `IN PROGRESS` with your session id or name.
- Never mark a ticket `DONE` unless its acceptance criteria pass and the build/tests pass.
- Record the verification command or evidence in the notes, not just "works".
- Append to the decisions log; never rewrite past entries.
- If the plan changes, edit `specs/IMPLEMENTATION_PLAN.md` and note it here.
- Keep this under ~120 lines. Details belong in the ticket or commit message.

Statuses: `TODO` | `IN PROGRESS` | `BLOCKED` | `REVIEW` | `DONE`

## Environment

| Item | Status |
|---|---|
| Supabase project | NOT provisioned - operator checklist in README.md (T23) |
| Vercel project | NOT provisioned - operator checklist in README.md (T23) |
| `specs/ui-design.md` | not present; `frontend/` folder was the redo visual source (club-provided) |
| Mock mode (`VITE_USE_MOCKS`) | works with zero env vars; production bundle excludes mock (code-split, T23) |
| Join code / admin key | seed `HTH2027` placeholder - MUST rotate before the event |

## Ticket status

| ID | Ticket | Type | Status | Notes |
|---|---|---|---|---|
| T00 | Scaffold and project structure | Foundation | DONE | Vite scaffold, router, tokens, Vitest; checkpoint c26bb45 |
| T01 | Design system primitives and shells | FE | DONE | REDONE as RF01: design system v2 + shells + theme module (heavens/midnight/nebula) |
| T02 | Hero and landing composition | FE | DONE | REDONE as RF02: pixel-field hero over black-hole film, twinkle pass, auth modal pop (RF05), Geist hero text |
| T03 | Database schema, RLS, seed skeleton | BE | DONE | Schema+RLS+seed on PGlite still applies (apply-sql 34/34) — live apply pending operator |
| T04 | Team auth backend | BE | REVIEW | SQL verified on PGlite (28/28); Edge Function never executed (no Deno/Supabase here) — live curl smoke pending |
| T05 | Team auth frontend | FE | DONE | REDONE as RF05: wired auth modal, validation, session gate; heartbeat caller added post-V1 |
| T06 | Game read model backend | BE | DONE | Read model SQL 117/117 on PGlite |
| T07 | Contestant content frontend | FE | DONE | REDONE as RF07: menu/intro/play views on new system |
| T08 | Answer engine backend | BE | DONE | Answer engine SQL 144/144 on PGlite; V3 fixes: empty-normalizing answers + broader Mn strip/folds JS≡SQL |
| T09 | Puzzle interaction frontend | FE | DONE | REDONE as RF09: puzzle interaction wired, mock-parity tests |
| T10 | Map overlay frontend | FE | DONE | REDONE as RF10: constellation overlay v2, Brave-verified alignment |
| T11 | Realtime backend | BE | DONE | Realtime SQL 47/47 on PGlite |
| T12 | Realtime frontend | FE | REVIEW | REDONE as RF12: team+admin channels wired, mock-proven live updates; cross-browser live delivery unproven (no Supabase) |
| T13 | Admin access and actions backend | BE | REVIEW | Admin SQL 94/94 on PGlite; Edge Functions static-audited (V4), never executed live |
| T14 | Admin login, shell, overview | FE | DONE | REDONE as RF14: admin login/shell/overview |
| T15 | Verification feed frontend | FE | DONE | REDONE as RF15: verification feed |
| T16 | Team progress and overrides | FE | DONE | REDONE as RF16: team progress/overrides (adapters ported from discarded pre-redo T16) |
| T17 | History frontend | FE | DONE | REDONE as RF17: history + listHistory adapters, sanitized details |
| T18 | Content and storage backend | BE | REVIEW | Content/storage SQL 115/115 on PGlite; live Storage behavior unproven (stubbed storage schema) |
| T19 | Content editor: sections and questions | FE | DONE | Content editor sections+questions; edits live in contestant app (mock-proven) |
| T20 | Content editor: story, answers, media | FE | DONE | Story/answers/media editor; upload+alt proven in Brave (mock) |
| T21 | Game config and join code | FE | DONE | Game settings + join-code rotation (old dies/new works proven in mock) |
| T22 | Responsive, accessibility, state polish | FE | DONE | Responsive/a11y/state polish; 768px table + badge + target fixes from V2 also applied |
| T23 | Deployment and security readiness | OPS | REVIEW | Bundle hygiene proven (prod grep clean, mock code-split); live deploy steps are operator checklist in README |
| T24 | End-to-end rehearsal | QA | REVIEW | Scripts A-D pass in mock/PGlite (B adapted per seed); 1 dialog defect fixed; live re-run required before DONE |

## Current blockers

- NOTHING live-verified: no Supabase/Vercel project exists. All [supabase] acceptance criteria rest on PGlite (stubbed auth/storage), mocked-client adapter tests, mock-mode Brave drives, and static Edge Function review. Operator must execute README.md T23 checklist + re-run scripts A-D live (T24).
- Pre-event operator actions: rotate join code off seed `HTH2027`, replace placeholder content + campus map, set ADMIN_ACCESS_KEY (16+ chars) + ALLOWED_ORIGINS, decide platform rate-limiting for auth Edge Functions (V4 medium), pg_dump backup.
- Known residuals (non-blocking): story/media/answers hard-delete in editor (no is_active in model; SQL FK protects progress), media delete orphans storage object, no CSP yet (Report-Only first), V2 cosmetic items (hero <=768 composition improved; Geist hero trio is user-directed).

## Session handoff

- Last session: 2026-12-12 - header map button made obvious: icon-only button replaced with labelled MAP button (icon+word, secondary/nav, aria-label `Open campus map`); verified `npm test` 654 passed, `npm run build` pass, Brave mock screenshots at 360px + 1280px (`/tmp/opencode/map-{360,1280}.png`). Prior: 2026-12-10 full frontend redo (RF01-RF17, T19-T24) + V1-V4 defects fixed.
- Verified: npm test 649 passed (4 consecutive full runs); prod+mock builds pass; all PGlite harnesses pass (apply 34, t04 28, t06 117, t08 144, t11 47, t13 94, t18 115); prod dist grep clean (no demo creds/answers/secrets); Brave drives of scripts A-D + spot checks pass. Evidence: /tmp/opencode/{t24-shots,t22-shots,rf02-shots,v2-shots}, /tmp/opencode/pgtest harnesses (local only, not in repo).
- Next action: OPERATOR provisions Supabase + Vercel per README.md, runs live verification (supabase/README ss1-4, Edge curl smokes, scripts A-D live), rotates join code + admin key, enters real content. Then mark T04/T12/T13/T18/T23/T24 DONE.
- Gotchas:
  - Source art lives in `design-inspo/` and must stay untouched; derived assets go to `src/assets/`.
  - The black hole loop is dark-field; the supplied still is a light-field variant.
  - Never put frontend and backend work in one ticket.

## Decisions log

| Date | Decision | Why |
|---|---|---|
| 2026-12-09 | Join-code registration with username/password; Supabase Auth under the hood | Teams need a simple on-site signup, no email |
| 2026-12-09 | Admin access key verified by an Edge Function | The key must never reach the static bundle |
| 2026-12-09 | S1 answers are admin-verified; S2/S3 are auto-checked | Matches the PRD and the event's staffing |
| 2026-12-09 | Normalized alias matching, no fuzzy matching | Deterministic and explainable to teams |
| 2026-12-09 | Hero uses the supplied video loop, dark field, radial mask | Real motion beats a CSS imitation |
| 2026-12-09 | One vertical epic, with BE and FE tickets split | Follows the club's ticket rules |
| 2026-12-09 | `specs/Frontend_skills.md` is required for every FE ticket | Club-provided frontend design process |
| 2026-12-10 | Hero rebuilt omarchy.org-style: canvas pixel field + pixel wordmark + etch reveal, black hole video dropped from the hero | User reviewed the first hero and asked for the omarchy look and animation |
| 2026-12-10 | SQL verified with a PGlite harness (`pgcrypto`/`citext` contrib) since no Postgres server/Supabase project exists here | Real Postgres execution without Docker |
| 2026-12-10 | Frontend completely redone from scratch from club-provided `frontend/` (omarchy pixel-field hero, black-hole film behind canvas title, Geist+JetBrains Mono, heavens/midnight/nebula themes); all FE tickets reset, backend/API kept | User rejected the previous frontend and supplied the new reference folder |
| 2026-12-10 | V1-V4 independent verification: heartbeat wiring, V3 adversarial defect fixes (empty-normalizing answers/aliases, broad combining-mark strip + Latin folds in JS and SQL, config/int type gates, mock session gating, map dedupe, emitter row filter) | Fresh agents found real defects the build agents missed; all fixed with parity tests (649 passing) |
| 2026-12-10 | Implementation complete pending live verification | All T00-T24 built; remaining risk is entirely live-environment (Supabase/Vercel) behavior |
| 2026-12-12 | Header map control is a labelled MAP button (icon + word), never icon-only | User found the icon-only map button easy to miss; contestants on phones must spot it at a glance beside theme/menu icons |
