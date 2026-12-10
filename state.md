# HTH 2027 - Agent State

Read this first. Then `AGENTS.md`, then the active ticket in `specs/IMPLEMENTATION_PLAN.md`.
This file is the handoff between chat sessions: keep it current, keep it short.

Last updated: 2026-12-10
Active ticket: Frontend redo RF01 (design system v2) - full UI rebuild from `frontend/` inspiration
Phase: Frontend redo (backend T03/T04/T06/T08/T11/T13/T18 kept; all FE tickets redone)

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
| Supabase project | not provisioned |
| Vercel project | not provisioned |
| `specs/ui-design.md` | not present; `frontend/` folder is the redo visual source (club-provided) |
| Mock mode (`VITE_USE_MOCKS`) | works; API adapters + fixtures kept through the frontend redo |
| Join code / admin key | not set for the event; seed uses `HTH2027` |

## Ticket status

| ID | Ticket | Type | Status | Notes |
|---|---|---|---|---|
| T00 | Scaffold and project structure | Foundation | REVIEW | build/test pass; router / + /admin; tokens in :root |
| T01 | Design system primitives and shells | FE | TODO | REDO from scratch on frontend/ design system |
| T02 | Hero and landing composition | FE | TODO | REDO: black-hole film + pixel-field title hero |
| T03 | Database schema, RLS, seed skeleton | BE | REVIEW | applies on PGlite; anon denied on all tables/views |
| T04 | Team auth backend | BE | REVIEW | SQL verified on PGlite; Edge Function not runnable here (no Deno/Supabase) |
| T05 | Team auth frontend | FE | TODO | REDO on new landing/auth UI; API adapter kept |
| T06 | Game read model backend | BE | REVIEW | 117 assertions on PGlite |
| T07 | Contestant content frontend | FE | TODO | REDO screens on new system; adapters kept |
| T08 | Answer engine backend | BE | REVIEW | 144 assertions on PGlite |
| T09 | Puzzle interaction frontend | FE | TODO | REDO on new system; game-logic + mock engine kept |
| T10 | Map overlay frontend | FE | TODO | REDO overlay on new system |
| T11 | Realtime backend | BE | REVIEW | 47 assertions on PGlite |
| T12 | Realtime frontend | FE | TODO | REDO wiring/hooks on new screens; realtime lib kept |
| T13 | Admin access and actions backend | BE | REVIEW | 94 assertions on PGlite; Edge Functions not runnable here |
| T14 | Admin login, shell, overview | FE | TODO | REDO admin UI on new system |
| T15 | Verification feed frontend | FE | TODO | REDO feed on new system |
| T16 | Team progress and overrides | FE | TODO | REDO (prior attempt discarded uncommitted) |
| T17 | History frontend | FE | TODO | Build on new admin system |
| T18 | Content and storage backend | BE | REVIEW | 115 assertions on PGlite; storage needs real Supabase to verify |
| T19 | Content editor: sections and questions | FE | TODO | Blocked by T14, T18 |
| T20 | Content editor: story, answers, media | FE | TODO | Blocked by T19 |
| T21 | Game config and join code | FE | TODO | Blocked by T16, T20 |
| T22 | Responsive, accessibility, state polish | FE | TODO | Blocked by T12, T17, T21 |
| T23 | Deployment and security readiness | OPS | TODO | Blocked by T22 |
| T24 | End-to-end rehearsal | QA | TODO | Blocked by T23 |

## Current blockers

- Backend is built and verified (schema/RPCs/Edge Functions via PGlite; no Supabase project yet to run them live).
- External dependencies: Supabase project, Vercel project, real puzzle content.
- Frontend redo in progress: all FE tickets reset to TODO against the `frontend/` design; backend/API/game-logic tests kept (99 passing).

## Session handoff

- Last session: 2026-12-10 - T00-T18 built and integrated (253 tests), then user rejected the frontend and ordered a from-scratch redo based on the new `frontend/` folder.
- What changed: old UI deleted (components/sections/admin + hero modules + their tests); new token base in src/styles.css (heavens/midnight/nebula themes from frontend/), Geist + JetBrains Mono self-hosted, alpha IBAC logos, minimal router + placeholders. Backend, src/lib/api/**, game-logic, markdown kept. T18 integrated (115 PGlite assertions).
- Verified: npm run build passes; npm test 99 passed (kept backend/API/logic suites); all SQL harnesses pass incl. t18-check.
- Next action: RF01 design system v2, then RF02 hero (screenshot checkpoint with user before rebuilding every screen).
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
