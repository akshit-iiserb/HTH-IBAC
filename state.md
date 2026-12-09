# HTH 2027 - Agent State

Read this first. Then `AGENTS.md`, then the active ticket in `specs/IMPLEMENTATION_PLAN.md`.
This file is the handoff between chat sessions: keep it current, keep it short.

Last updated: 2026-12-09
Active ticket: none - implementation not started
Phase: M1 Foundation (planned)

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
| T00 | Scaffold and project structure | Foundation | TODO | |
| T01 | Design system primitives and shells | FE | TODO | Blocked by T00 |
| T02 | Hero and landing composition | FE | TODO | Blocked by T01 |
| T03 | Database schema, RLS, seed skeleton | BE | TODO | Blocked by T00 |
| T04 | Team auth backend | BE | TODO | Blocked by T03 |
| T05 | Team auth frontend | FE | TODO | Blocked by T02, T04 |
| T06 | Game read model backend | BE | TODO | Blocked by T04 |
| T07 | Contestant content frontend | FE | TODO | Blocked by T05, T06 |
| T08 | Answer engine backend | BE | TODO | Blocked by T06 |
| T09 | Puzzle interaction frontend | FE | TODO | Blocked by T07, T08 |
| T10 | Map overlay frontend | FE | TODO | Blocked by T07 |
| T11 | Realtime backend | BE | TODO | Blocked by T08 |
| T12 | Realtime frontend | FE | TODO | Blocked by T09, T11 |
| T13 | Admin access and actions backend | BE | TODO | Blocked by T04, T08 |
| T14 | Admin login, shell, overview | FE | TODO | Blocked by T05, T13 |
| T15 | Verification feed frontend | FE | TODO | Blocked by T14 |
| T16 | Team progress and overrides | FE | TODO | Blocked by T14 |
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
- What changed: `specs/IMPLEMENTATION_PLAN.md` added; `state.md` added; no app code.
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
