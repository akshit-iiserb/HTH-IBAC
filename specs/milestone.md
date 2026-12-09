# HTH 2027 - Milestones

Living tracker. Non-normative; acceptance details live in `ACCEPTANCE.md`.

Last updated: 2026-12-09

Status legend: **Not started** | **In progress** | **Blocked** | **Done**

## M0 - Specification (Done)

Goal: agree on scope and constraints before code.

- [x] PRD reviewed
- [x] Scope questions resolved (phases, auth, answer checking, map, realtime, scoring)
- [x] `SPEC.md`, `DATA_MODEL.md`, `DESIGN.md`, `ACCEPTANCE.md` written
- [x] Spec files moved to `specs/` and cross-references updated
- [x] `overview.md` and `milestone.md` created

Exit criteria: spec set reviewed by the club. Visual design is intentionally deferred to `ui-design.md`.

## M1 - Foundation (Not started)

Goal: runnable skeleton with the data layer and auth.

- [ ] Vite scaffold with `npm run dev`, `npm run build`, `npm test`
- [ ] Router for `/` and `/admin`
- [ ] API interface + Supabase adapter + mock adapter with fixtures
- [ ] `game-logic.js` pure rules + unit tests
- [ ] `supabase_schema.sql` applies cleanly
- [ ] `supabase/seed.sql` and optional `supabase/seed-demo.sql`
- [ ] Edge Functions: `register-team`, `admin-login`, `admin-team-reset`
- [ ] `.env.example`, `vercel.json`, README

Exit criteria: ACCEPTANCE section 1 passes.

## M2 - Contestant experience (Not started)

Goal: a team can play all three sections.

- [ ] Menu, section intro and puzzle views for sections 1-3
- [ ] Attempts, locking, pending review feedback
- [ ] Pointing requests
- [ ] Map overlay with revealed points and constellation lines
- [ ] Realtime section unlocks and review updates
- [ ] 360 px mobile pass

Exit criteria: ACCEPTANCE section 2 passes.

## M3 - Admin core (Not started)

Goal: organizers can run the event.

- [ ] Admin login
- [ ] Overview statistics
- [ ] Team progress, reset password/session, unlock section, reset question
- [ ] Verification feed with realtime updates
- [ ] Admin action history

Exit criteria: ACCEPTANCE section 3 passes.

## M4 - Content editor (Not started)

Goal: organizers can change everything without a redeploy.

- [ ] CRUD for sections, questions, story pages, accepted answers and media
- [ ] Ordering and activation validation
- [ ] Image upload with required alt text
- [ ] Join code rotation and game config editing

Exit criteria: ACCEPTANCE section 4 passes.

## M5 - Event readiness (Not started)

Goal: deploy and rehearse the real event.

- [ ] `ui-design.md` implemented as CSS tokens
- [ ] Supabase and Vercel projects configured
- [ ] Real puzzle content loaded and proofread
- [ ] Campus map uploaded and coordinates calibrated
- [ ] Dry run with a test team (manual scripts A-D)
- [ ] Join code and admin access key rotated for the event
- [ ] Backup and reset plan documented

Exit criteria: all ACCEPTANCE sections pass on the event deployment.

## Progress log

| Date | Milestone | Change | Next |
|---|---|---|---|
| 2026-12-09 | M0 | Spec set written, checked against the PRD, moved to `specs/` | Author `ui-design.md`; start M1 |

## Blockers and open questions

| Item | Owner | Status |
|---|---|---|
| `ui-design.md` | Club | Open |
| Supabase project | Club | Open |
| Vercel project | Club | Open |
| Real puzzle content and map image | Club | Open |
