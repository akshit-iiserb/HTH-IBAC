# HTH 2027 - Agent State

Read this first. Then `AGENTS.md`, then the active ticket in `specs/IMPLEMENTATION_PLAN.md`.
This file is the handoff between chat sessions: keep it current, keep it short.

Last updated: 2026-12-10
Active ticket: T07 (contestant content) + T02 rework (hero)
Phase: A. Foundation - implementation started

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
| `specs/ui-design.md` | not present; `specs/DESIGN.md` is the visual source |
| Mock mode (`VITE_USE_MOCKS`) | planned in T00 |
| Join code / admin key | not set for the event; seed uses `HTH2027` |

## Ticket status

| ID | Ticket | Type | Status | Notes |
|---|---|---|---|---|
| T00 | Scaffold and project structure | Foundation | REVIEW | build/test pass; router / + /admin; tokens in :root |
| T01 | Design system primitives and shells | FE | REVIEW | 28 tests; token audit clean |
| T02 | Hero and landing composition | FE | REVIEW | reworked omarchy-style pixel hero per user request; 360/1280 screenshots checked |
| T03 | Database schema, RLS, seed skeleton | BE | REVIEW | applies on PGlite; anon denied on all tables/views |
| T04 | Team auth backend | BE | REVIEW | SQL verified on PGlite; Edge Function not runnable here (no Deno/Supabase) |
| T05 | Team auth frontend | FE | REVIEW | 68 tests; mock-mode Brave smoke at 360px |
| T06 | Game read model backend | BE | REVIEW | 117 assertions on PGlite |
| T07 | Contestant content frontend | FE | REVIEW | menu + section intro/play + mock/Supabase adapters; 108 tests; 360px screenshots |
| T08 | Answer engine backend | BE | REVIEW | 144 assertions on PGlite |
| T09 | Puzzle interaction frontend | FE | REVIEW | 190 tests at merge; answer engine wired in mock + Supabase adapters |
| T10 | Map overlay frontend | FE | REVIEW | 156 tests; overlay verified in Brave at 360/1280 |
| T11 | Realtime backend | BE | REVIEW | 47 assertions on PGlite |
| T12 | Realtime frontend | FE | REVIEW | merged + T15 preserved; 253 tests pass; cross-browser needs Supabase |
| T13 | Admin access and actions backend | BE | REVIEW | 94 assertions on PGlite; Edge Functions not runnable here |
| T14 | Admin login, shell, overview | FE | REVIEW | Brave-verified counts 02/05/01/01; key never stored |
| T15 | Verification feed frontend | FE | REVIEW | 230 tests at merge; dialogs + required reject note |
| T16 | Team progress and overrides | FE | IN PROGRESS | prior agent made no progress; relaunched |
| T17 | History frontend | FE | TODO | Blocked by T14 |
| T18 | Content and storage backend | BE | TODO | Blocked by T13 |
| T19 | Content editor: sections and questions | FE | TODO | Blocked by T14, T18 |
| T20 | Content editor: story, answers, media | FE | TODO | Blocked by T19 |
| T21 | Game config and join code | FE | TODO | Blocked by T16, T20 |
| T22 | Responsive, accessibility, state polish | FE | TODO | Blocked by T12, T17, T21 |
| T23 | Deployment and security readiness | OPS | TODO | Blocked by T22 |
| T24 | End-to-end rehearsal | QA | TODO | Blocked by T23 |

## Current blockers

- Spec set is complete (M0). No code exists yet: `src/` and `supabase/` are created by T00/T03.
- External dependencies: Supabase project, Vercel project, real puzzle content, club UI theme.

## Session handoff

- Last session: 2026-12-09 - spec set, design system and implementation plan written.
- What changed: `specs/IMPLEMENTATION_PLAN.md` and `state.md` added; `specs/Frontend_skills.md` integrated into AGENTS.md, the plan and DESIGN.md; no app code.
- Verified: spec files reviewed against the PRD; nothing to build yet.
- Next action: start T00 (scaffold), then T01.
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
