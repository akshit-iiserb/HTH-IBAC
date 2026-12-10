# HTH 2027 - Agent Guide

Web app for **Hunting the Heavens 2027**, a puzzle hunt run by a college astronomy club.
Contestants play in teams; organizers run the event from an admin app.

## Read order

1. `state.md` - where the build is right now; read first, update last.
2. `specs/IMPLEMENTATION_PLAN.md` - ticket order and the active ticket brief.
3. `specs/SPEC.md` - product behavior.
4. `specs/DATA_MODEL.md` - database, RPCs, auth, RLS, realtime.
5. `specs/DESIGN.md` - UX, layout, states, accessibility.
6. `specs/Frontend_skills.md` - frontend design principles; required for every FE ticket.
7. `specs/ACCEPTANCE.md` - testable definition of done.
8. `HTH-2027-PRD.md` - original PRD; background only.

`specs/ui-design.md` is authored by the club for visual style. Read it when present; never create, edit or overwrite it.

Project status is tracked in `specs/overview.md` and `specs/milestone.md`. They are non-normative; update them at the end of each milestone.

If documents disagree: ACCEPTANCE > SPEC > DATA_MODEL > PRD. `ui-design.md` wins for visuals.

## Stack (fixed)

- Vite, HTML, CSS, modern vanilla JavaScript (ES modules). No UI framework, no TypeScript in `src/`.
- Supabase: Postgres, Auth, Storage, Realtime, Edge Functions (TypeScript/Deno).
- Vercel: static hosting of the built frontend.
- Do not add runtime dependencies without a clear need; prefer the platform.

## Project layout

Keep the PRD structure and extend it:

```
index.html
vite.config.js
vercel.json
.env.example
supabase_schema.sql
supabase/seed.sql
supabase/functions/          Edge Functions (register-team, admin-login, admin-team-reset)
src/
  main.js
  app.js                     router and screen mounting
  styles.css
  sections/                  section 1-3 views
  admin/                     admin screens
  components/                shared UI (question card, map overlay, dialogs)
  lib/
    api/index.js             data-access interface
    api/supabase.js          Supabase adapter
    api/mock/                env-gated mock adapter + fixtures
    game-logic.js            pure rules shared with tests
    supabase.js              Supabase client
specs/
```

## Phased build

Build in this order and keep the app runnable after every phase:

1. **Foundation** - Vite scaffold, router, API interface, mock adapter, `supabase_schema.sql`, seed, auth.
2. **Contestant** - sections 1-3, attempts, unlocking, map overlay, realtime unlocks.
3. **Admin core** - login, overview, team progress, verification feed, history.
4. **Content editor** - sections/questions/story/answers/media CRUD, ordering, join code rotation.

## Non-negotiables

- All puzzle content comes from the database. No puzzle text, answers or section order hardcoded in the frontend.
- The admin access key and the Supabase service-role key never appear in the repo or the frontend bundle.
- Teams only see content unlocked for them. Accepted answers are never sent to the client.
- Attempts, locking, unlocking and scoring are enforced server-side. The UI only reflects them.
- Mobile-first. Every contestant screen must be usable at 360 px width.
- Frontend work applies `specs/Frontend_skills.md`; `DESIGN.md` holds the confirmed direction, so do not re-litigate it per screen.
- The mock adapter and the Supabase adapter implement the same interface and the same rules.
- Every table has RLS enabled with deny-by-default policies.
- Soft-delete content (`is_active`) instead of destroying rows that teams have progress on.

## Commands (once scaffolded)

- `npm install`
- `npm run dev`
- `npm run build`
- `npm test`

## Environment

`.env.example` documents `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_USE_MOCKS`.
No real secrets in `.env.example` or git. Edge Function secrets are listed in `specs/DATA_MODEL.md`.

## Definition of done

- The acceptance criteria for the current phase pass, in mock mode and against the SQL schema.
- `npm run build` and `npm test` pass.
- No console errors on the main flows.
