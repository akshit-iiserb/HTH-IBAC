# HTH 2027 - Milestones

Living tracker. Non-normative; acceptance details live in `ACCEPTANCE.md`.

Last updated: 2026-12-10

Status legend: **Not started** | **In progress** | **Blocked** | **Done**

## M0 - Specification (Done)

Goal: agree on scope and constraints before code.

- [x] PRD reviewed
- [x] Scope questions resolved (phases, auth, answer checking, map, realtime, scoring)
- [x] `SPEC.md`, `DATA_MODEL.md`, `DESIGN.md`, `ACCEPTANCE.md` written
- [x] Spec files moved to `specs/` and cross-references updated
- [x] `overview.md` and `milestone.md` created

Exit criteria: spec set reviewed by the club. Visual design later supplied as the club `frontend/` folder and implemented in the redo.

## M1 - Foundation (Done)

Goal: runnable skeleton with the data layer and auth.

- [x] Vite scaffold with `npm run dev`, `npm run build`, `npm test`
- [x] Router for `/` and `/admin`
- [x] API interface + Supabase adapter + mock adapter with fixtures
- [x] `game-logic.js` pure rules + unit tests
- [x] `supabase_schema.sql` applies cleanly
- [x] `supabase/seed.sql` and optional `supabase/seed-demo.sql`
- [x] Edge Functions: `register-team`, `admin-login`, `admin-team-reset`
- [x] `.env.example`, `vercel.json`, README

Exit criteria: ACCEPTANCE section 1 passes.

## M2 - Contestant experience (Done)

Goal: a team can play all three sections.

- [x] Menu, section intro and puzzle views for sections 1-3
- [x] Attempts, locking, pending review feedback
- [x] Pointing requests
- [x] Map overlay with revealed points and constellation lines
- [x] Realtime section unlocks and review updates
- [x] 360 px mobile pass

Exit criteria: ACCEPTANCE section 2 passes.

## M3 - Admin core (Done)

Goal: organizers can run the event.

- [x] Admin login
- [x] Overview statistics
- [x] Team progress, reset password/session, unlock section, reset question
- [x] Verification feed with realtime updates
- [x] Admin action history

Exit criteria: ACCEPTANCE section 3 passes.

## M4 - Content editor (Done)

Goal: organizers can change everything without a redeploy.

- [x] CRUD for sections, questions, story pages, accepted answers and media
- [x] Ordering and activation validation
- [x] Image upload with required alt text
- [x] Join code rotation and game config editing

Exit criteria: ACCEPTANCE section 4 passes.

## M5 - Event readiness (In progress - live deploy pending operator)

Goal: deploy and rehearse the real event.

- [x] `ui-design.md` implemented as CSS tokens
- [ ] Supabase and Vercel projects configured
- [ ] Real puzzle content loaded and proofread
- [ ] Campus map uploaded and coordinates calibrated
- [x] Dry run with a test team (manual scripts A-D)
- [ ] Join code and admin access key rotated for the event
- [x] Backup and reset plan documented

Exit criteria: all ACCEPTANCE sections pass on the event deployment. Implementation + mock/PGlite verification complete 2026-12-10; live re-verification (scripts A-D, Edge/Storage/Realtime) remains.

## Progress log

| Date | Milestone | Change | Next |
|---|---|---|---|
| 2026-12-09 | M0 | Spec set written, checked against the PRD, moved to `specs/` | Author `ui-design.md`; start M1 |

## Blockers and open questions

| Item | Owner | Status |
|---|---|---|
| `ui-design.md` | Club | Open (frontend/ folder used instead) |
| Supabase project | Club | Open |
| Vercel project | Club | Open |
| Real puzzle content and map image | Club | Open |

| 2026-12-10 | M1-M4 | Full implementation + frontend redo (RF01-RF17, T19-T22) integrated; T23 deploy readiness + T24 rehearsal done; V1-V4 independent verification, defects fixed (649 tests) | Operator: provision Supabase/Vercel per README.md, live-verify, enter real content |
