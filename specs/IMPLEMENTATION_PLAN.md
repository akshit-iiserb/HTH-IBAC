# HTH 2027 - Implementation Plan

Ticket order and briefs for the build. Status lives in `../state.md`.
The specs are authoritative; this plan only sequences them.

## 1. Ground rules

From the club's ticket rules:

1. Every ticket is a vertical slice, not a horizontal slice.
2. Every ticket can be implemented by a fresh new agent.
3. Build a few, but deep modules with small interfaces.
4. Frontend and backend never share a ticket.
5. Frontend tickets always use the reference images, the design spec and `specs/Frontend_skills.md`.
6. Every ticket lists its blockers and the spec files to read first.
7. Start with scaffolding and a clean project structure.
8. Every ticket defines acceptance criteria.

**Reconciliation of 1 and 4:** the vertical slice is the *epic* - the user-visible
outcome. Inside an epic, the server contract (`BE`) and the UI (`FE`) are separate
tickets. A ticket is never both. A fresh agent can pick up either half from its brief.

## 2. Reading a ticket

| Field | Meaning |
|---|---|
| `BE` / `FE` / `OPS` / `QA` | Ticket type. Never mixed. |
| **Blockers** | Tickets that must be `DONE` in `state.md` first. |
| **Read first** | Spec files and references needed before writing code. |
| **Build** | Scope of this ticket. |
| **Out** | Explicitly not this ticket. |
| **Done when** | Acceptance criteria. All must pass before `DONE`. |

Every `FE` ticket additionally reads `specs/Frontend_skills.md`. `DESIGN.md` records this
project's confirmed direction, so apply the principles without re-asking the intent
questions.

A ticket is `DONE` only when its criteria pass, `npm run build` and `npm test` pass
(for frontend tickets), and `state.md` is updated.

## 3. Module map

Few, deep modules with small interfaces:

| Module | Owns | Public interface |
|---|---|---|
| `supabase_schema.sql` - auth | teams, sessions, registration | `validate_join_code`, `provision_team`; Edge `register-team` |
| `supabase_schema.sql` - game | content delivery, progress, submissions | `get_team_state`, `get_section_content`, `submit_answer`, `complete_story_hop`, `request_pointing`, `heartbeat` |
| `supabase_schema.sql` - admin | review, overrides, config, audit | `admin_review_submission`, `admin_set_section_unlock`, `admin_reset_question`, `admin_rotate_join_code`, `admin_set_config`; Edge `admin-login`, `admin-team-reset` |
| `src/lib/api/` | One data contract, two adapters | `auth.*`, `game.*`, `admin.*`, `realtime.*` |
| `src/lib/game-logic.js` | Pure rules shared by mock and tests | `normalizeAnswer`, `nextAttemptState`, `isSectionComplete`, `pointsFor` |
| `src/components/` | Design-system primitives | button, input, badge, panel, dialog, toast, skeleton, table |
| `src/sections/` | Contestant screens | landing, menu, section intro, puzzle view, map overlay |
| `src/admin/` | Admin screens | login, overview, feed, teams, content, history |
| `supabase/functions/` | Privileged operations only | `register-team`, `admin-login`, `admin-team-reset` |

Rules of the modules: callers use the interface, never the internals. Frontend code
imports `src/lib/api/index.js`, never Supabase directly (except `src/lib/supabase.js`).
SQL business rules live in RPCs, not in the UI.

## 4. Phases

| Phase | Epics | Tickets | Exit |
|---|---|---|---|
| A. Foundation | Scaffold, design system, DB, auth | T00-T05 | ACCEPTANCE 1 + team can sign in |
| B. Contestant | Play, map, realtime | T06-T12 | ACCEPTANCE 2 |
| C. Admin | Access, overview, feed, teams, history | T13-T17 | ACCEPTANCE 3 |
| D. Content | Editor and config | T18-T21 | ACCEPTANCE 4 |
| E. Readiness | Polish, deploy, rehearsal | T22-T24 | ACCEPTANCE 5-7 |

Phase A tickets T00-T03 are the scaffolding exception required by rule 7; from T04 on,
every ticket belongs to a vertical epic.

---

## Phase A - Foundation

### T00 - Scaffold and project structure
`Foundation` | **Blockers:** M0 complete
**Read first:** `AGENTS.md`, `state.md`, `specs/DESIGN.md` (13-14), `specs/DATA_MODEL.md` (1), `specs/ACCEPTANCE.md` (1)
**Build:** Vite + vanilla JS project: `package.json`, `index.html`, `vite.config.js`, `vercel.json`, `.env.example`, `.gitignore`, `src/main.js`, `src/app.js` (router with `/` and `/admin` placeholders), `src/styles.css` (DESIGN tokens only), folder skeleton (`components/`, `sections/`, `admin/`, `lib/api/mock/`), `src/lib/api/index.js` (documented interface, unimplemented), `src/lib/game-logic.js` (exports with `TODO`), Vitest setup with one placeholder test, `@supabase/supabase-js` installed with a client factory in `src/lib/supabase.js`.
**Out:** any product screen, any database code.
**Done when:**
- [ ] `npm install`, `npm run dev`, `npm run build`, `npm test` pass on a clean checkout.
- [ ] The tree matches `AGENTS.md`; `src/` exists with the documented folders.
- [ ] `/` and `/admin` render placeholders; unknown routes redirect to `/`.
- [ ] `vercel.json` rewrites all paths to `index.html`.
- [ ] Tokens from `DESIGN.md` section 13 are in `:root`; no raw hex outside `:root`.
- [ ] `.env.example` lists only the three public variables; no secrets committed.

### T01 - Design system primitives and app shells
`FE` | **Blockers:** T00
**Read first:** `specs/DESIGN.md` (2, 3, 5, 9, 10, 12), `design-inspo/website_core_theme.png`, `design-inspo/IBAC_logo.png`, `specs/ACCEPTANCE.md` (5)
**Build:** `src/components/` primitives (button, input, panel, badge, dialog, toast, skeleton, table shell), contestant header/footer, admin sidebar/topbar shells, mobile-first layout. Wire the shells into the `/` and `/admin` placeholders.
**Out:** the landing hero (T02), real forms (T05), game and admin screens.
**Done when:**
- [ ] Every primitive renders at 360 px with no horizontal scroll.
- [ ] Keyboard focus is visible on every interactive element; labels are present.
- [ ] No border radius (except images), no shadows, tokens only.
- [ ] IBAC mark renders crisp (`image-rendering: pixelated`) at 24 px and 64 px.
- [ ] `npm run build` passes.

### T02 - Hero and landing composition
`FE` | **Blockers:** T01
**Read first:** `specs/DESIGN.md` (0, 4.1, 6, 7, 8.1, 14), `design-inspo/website_core_theme.png`, `design-inspo/blaxk_hole_inspo.mp4`, `design-inspo/animation_inspo.mp4`, `design-inspo/moving_animition_behind_name.png`
**Build:** The Omarchy-inspired landing stage: IBAC header, black hole video loop behind the `HUNTING / THE HEAVENS` wordmark, tagline, auth panel slot with login form and a register action below it, footer. Derive compressed hero assets under `src/assets/hero/` (WebM + MP4 + poster frame 0). Radial edge mask, pause off-screen/hidden, reduced-motion poster.
**Out:** real authentication (T05).
**Done when:**
- [ ] The loop autoplays muted, loops and pauses off-screen or when the tab is hidden.
- [ ] Reduced motion shows the poster; a failed video falls back to the poster.
- [ ] Login appears first, register below it, per the design.
- [ ] No horizontal scroll at 360 px; the wordmark is legible over the art.
- [ ] Source files in `design-inspo/` are untouched.

### T03 - Database schema, RLS baseline and seed skeleton
`BE` | **Blockers:** T00
**Read first:** `specs/DATA_MODEL.md` (1, 3, 4, 7), `specs/SPEC.md` (6), `specs/ACCEPTANCE.md` (1)
**Build:** `supabase_schema.sql`: extensions, all tables and constraints, indexes, views, `is_admin()`, RLS enabled with the deny-by-default policy matrix. `supabase/seed.sql`: sample 3-section content (S1, S2 hops, S3 main/sub with map points), accepted answers, game config with join code `HTH2027` hashed. `supabase/seed-demo.sql` optional demo teams.
**Out:** RPC business logic, Edge Functions.
**Done when:**
- [ ] Schema applies cleanly to a fresh database, then the seed applies.
- [ ] Every table has RLS enabled; the anon key cannot select/insert/update/delete any table.
- [ ] Views do not expose rows to anon.
- [ ] Seed contains all three sections plus map coordinates and a bcrypt join code.
- [ ] No service-role key in the repo.

### T04 - Team auth backend
`BE` | **Blockers:** T03
**Read first:** `specs/DATA_MODEL.md` (2, 5, 11), `specs/SPEC.md` (4.1-4.2), `specs/ACCEPTANCE.md` (2 Auth)
**Build:** `supabase/functions/register-team/` with join-code validation, auth user creation, cleanup on failure, automatic sign-in and session return; SQL `validate_join_code` and `provision_team` (team row + section 1 unlock); documented synthetic email mapping; generic errors with delay; `supabase/config.toml` for the function.
**Out:** any UI; admin login (T13).
**Done when:**
- [ ] A valid code creates exactly one auth user, one team and one section unlock; the client receives a session.
- [ ] Wrong code, duplicate username, bad password or closed registration create nothing and return a generic error.
- [ ] The join code is never returned; the service-role key exists only in function secrets.
- [ ] `validate_join_code` / `provision_team` are callable by service role only.
- [ ] A curl test script is documented in the function README.

### T05 - Team auth frontend
`FE` | **Blockers:** T02, T04
**Read first:** `specs/DESIGN.md` (4.1 auth, 5, 9), `specs/SPEC.md` (4.1-4.2), `specs/DATA_MODEL.md` (2), `specs/ACCEPTANCE.md` (2 Auth)
**Build:** Login and register screens on the landing stage, form validation, login/register toggle, session persistence, logout, error and loading states. Supabase adapter auth methods plus mock auth with demo teams.
**Out:** password reset (admin only, T16).
**Done when:**
- [ ] Register with a valid code signs in and reaches the menu placeholder.
- [ ] Invalid fields show inline errors and create nothing.
- [ ] Login, logout and reload-persistence work against Supabase; mock mode works with no env vars.
- [ ] Fully usable at 360 px; labelled inputs; results announced.

---

## Phase B - Contestant experience

### T06 - Game read model backend
`BE` | **Blockers:** T04
**Read first:** `specs/DATA_MODEL.md` (5-6), `specs/SPEC.md` (5, 6.1, 6.4-6.5), `specs/ACCEPTANCE.md` (2)
**Build:** SQL `get_team_state`, `get_section_content`, `heartbeat`, visibility helpers (open vs sequential, S3 child sequence, main-after-children), map payload (image, size, revealed points, constellation lines), progress row creation.
**Out:** answer submission (T08).
**Done when:**
- [ ] Locked sections are denied; S2/S3 reveal only the next unsolved item.
- [ ] `solution_meta` is returned only for solved questions; accepted answers never appear.
- [ ] Map data contains only solved points and ordered lines.
- [ ] RPCs derive the team from `auth.uid()`; there is no `team_id` parameter.
- [ ] SQL verification queries are documented.

### T07 - Contestant content frontend
`FE` | **Blockers:** T05, T06
**Read first:** `specs/DESIGN.md` (4.2, 5, 9), `specs/SPEC.md` (5), `specs/ACCEPTANCE.md` (2)
**Build:** Menu with three section cards and lock states, section intro, story viewer, question card rendering for S1 carousel / S2 breadcrumb / S3 sequence. Mock fixtures mirror the SQL seed. Loading, empty, error and locked states.
**Out:** submitting answers, map overlay, realtime.
**Done when:**
- [ ] All three section views render from mock fixtures and from Supabase with identical shapes.
- [ ] No puzzle text is hardcoded in the frontend.
- [ ] Locked cards are not navigable and explain the unlock rule.
- [ ] 360 px layout passes; no console errors.

### T08 - Answer engine backend
`BE` | **Blockers:** T06
**Read first:** `specs/DATA_MODEL.md` (5-6), `specs/SPEC.md` (6.1-6.5), `specs/ACCEPTANCE.md` (2)
**Build:** `submit_answer`, `complete_story_hop`, `request_pointing`, SQL normalization, attempt state machine, auto-check for S2/S3, pending submissions for S1, rejection notes, failed state, pointing bonus, section completion and next unlock, points.
**Out:** admin review (T13).
**Done when:**
- [ ] Every state transition in `SPEC.md` 6.1 is enforced when the RPC is called directly.
- [ ] Wrong/correct/exhausted/pending/locked/invisible cases return the documented results.
- [ ] Normalization fixtures match the JS implementation exactly.
- [ ] The last main solve unlocks the next section; pointing cannot precede a solve or duplicate.
- [ ] Attempts and points cannot be forged from the client.

### T09 - Puzzle interaction frontend
`FE` | **Blockers:** T07, T08
**Read first:** `specs/SPEC.md` (6), `specs/DESIGN.md` (5, 9), `specs/ACCEPTANCE.md` (2)
**Build:** Answer submission, attempts meter, pending/solved/failed feedback (`aria-live`), review notes, pointing CTA, story Continue, progress strip. Mock adapter implements the same state machine via `game-logic.js`.
**Out:** map overlay, realtime.
**Done when:**
- [ ] S1 pending flow, rejection note and lock after two attempts work.
- [ ] S2 locks after two wrong answers; S3 never locks; S3 main input appears after all children.
- [ ] No double submit; input disabled while pending.
- [ ] `game-logic.js` unit tests cover normalization, attempts, unlocks and points.
- [ ] The same scenario passes in mock mode and against Supabase.

### T10 - Map overlay frontend
`FE` | **Blockers:** T07
**Read first:** `specs/DESIGN.md` (4.2 map, 6), `specs/SPEC.md` (5.4, 6.4), `specs/DATA_MODEL.md` (5), `specs/ACCEPTANCE.md` (2 S3)
**Build:** Full-screen overlay opened from the map icon: map image, SVG viewBox overlay, revealed points and labels, ordered constellation lines per main question, legend, empty state, focus trap, Escape, text alternative.
**Out:** editing map config (T21).
**Done when:**
- [ ] Points stay aligned to the image at 360 px and desktop.
- [ ] Only solved locations and their connecting lines appear.
- [ ] The icon is hidden when no points are revealed.
- [ ] Keyboard-only open/close works; the legend lists revealed places.

### T11 - Realtime backend
`BE` | **Blockers:** T08
**Read first:** `specs/DATA_MODEL.md` (7, 9), `specs/ACCEPTANCE.md` (2)
**Build:** Add `section_unlocks`, `progress`, `submissions`, `teams` to the realtime publication; confirm select policies scope team vs admin subscriptions; document the channel/filter contract.
**Out:** client subscriptions.
**Done when:**
- [ ] A team session receives only its own rows; an admin session receives all.
- [ ] Anon receives nothing.
- [ ] Payloads contain no accepted answers.

### T12 - Realtime frontend
`FE` | **Blockers:** T09, T11
**Read first:** `specs/DATA_MODEL.md` (9), `specs/DESIGN.md` (9), `specs/ACCEPTANCE.md` (2)
**Build:** `src/lib/api/realtime.js`, team subscriptions for unlock state and review results, cleanup on navigation, mock event emitter, refetch fallback when disconnected.
**Out:** admin live screens (consumed in Phase C).
**Done when:**
- [ ] A second browser sees a section unlock without refresh.
- [ ] Admin approval updates the active question live.
- [ ] No duplicate subscriptions after navigation; reconnect refetches.
- [ ] Mock mode emits the same events.

---

## Phase C - Admin

### T13 - Admin access and actions backend
`BE` | **Blockers:** T04, T08
**Read first:** `specs/DATA_MODEL.md` (2, 5, 11), `specs/SPEC.md` (7), `specs/ACCEPTANCE.md` (3)
**Build:** `admin-login` Edge Function (constant-time key check, hidden admin auth user, session return); `admin-team-reset`; SQL `admin_review_submission`, `admin_set_section_unlock`, `admin_reset_question`, `admin_rotate_join_code`, `admin_set_config`; audit logging.
**Out:** admin UI.
**Done when:**
- [ ] Wrong key fails generically; the key never appears in a response or the bundle.
- [ ] Approve/reject updates progress, points and the failed state exactly per `SPEC.md`.
- [ ] Overrides, reset, rotation and config changes are audited with the admin id.
- [ ] Team sessions are denied on every admin RPC.
- [ ] Password/session reset revokes the team session.

### T14 - Admin login, shell and overview frontend
`FE` | **Blockers:** T05, T13
**Read first:** `specs/DESIGN.md` (4.3, 6), `specs/SPEC.md` (7 overview), `specs/DATA_MODEL.md` (4)
**Build:** Access-key login, admin shell/sidebar, overview stats (teams, solves, pending, active in 5 min), realtime refresh, mobile navigation, mock admin adapter.
**Out:** feed, teams, content, history.
**Done when:**
- [ ] Login/logout work; the access key is never stored after login.
- [ ] Counts match the database (and mock).
- [ ] 360 px layout passes; nav is keyboard operable.

### T15 - Verification feed frontend
`FE` | **Blockers:** T14
**Read first:** `specs/SPEC.md` (7 feed), `specs/DESIGN.md` (6), `specs/ACCEPTANCE.md` (3)
**Build:** Pending answer and pointing list, filters, approve/reject with a required reject note, live updates, empty state, guarded double actions.
**Out:** history.
**Done when:**
- [ ] Approve awards points and solves; reject shows the note to the team and fails when attempts are exhausted.
- [ ] Pointing approval awards the bonus once.
- [ ] Feed updates in realtime; empty state renders.

### T16 - Team progress and overrides frontend
`FE` | **Blockers:** T14
**Read first:** `specs/SPEC.md` (7 teams), `specs/DATA_MODEL.md` (4-5)
**Build:** Team list with search, detail view (section, solved, attempts, points, last seen), unlock/lock section, reset question, reset password/session, confirmation dialogs.
**Out:** content editing.
**Done when:**
- [ ] Each action confirms with its consequence and is reflected for the team.
- [ ] Destructive actions are visually distinct and cancellable.
- [ ] List and detail work at 360 px.

### T17 - History frontend
`FE` | **Blockers:** T14
**Read first:** `specs/SPEC.md` (7 history), `specs/DATA_MODEL.md` (3 admin_actions)
**Build:** Paginated audit log, filter by action/admin/date, expandable details, empty state.
**Done when:**
- [ ] Newest first with working pagination.
- [ ] Every admin action from T13/T15/T16 appears.
- [ ] No sensitive values (keys, passwords) are shown.

---

## Phase D - Content editor

### T18 - Content and storage backend
`BE` | **Blockers:** T13
**Read first:** `specs/DATA_MODEL.md` (3, 7, 8), `specs/SPEC.md` (7 content editor), `specs/ACCEPTANCE.md` (4)
**Build:** Storage bucket and admin write policy (public read, UUID paths, no listing); validation triggers (S3 main needs 5-7 children, auto-check needs accepted answers, pointing bonus only with a task); `updated_at` and audit triggers.
**Out:** editor UI.
**Done when:**
- [ ] Admin can CRUD content via RLS; teams cannot read or write it directly.
- [ ] Only admins upload; alt text is required by the schema/validation.
- [ ] Invalid activation is blocked with a clear error.
- [ ] Deactivation preserves progress and history.

### T19 - Content editor: sections and questions
`FE` | **Blockers:** T14, T18
**Read first:** `specs/DESIGN.md` (6 admin), `specs/SPEC.md` (7 content editor), `specs/DATA_MODEL.md` (3)
**Build:** Section list, question tree, create/edit/deactivate, ordering, S3 parent/child, check mode, attempts, points, pointing, solution meta, map coordinates, active toggle, inline validation.
**Out:** story pages, answers, media, config.
**Done when:**
- [ ] CRUD and reordering persist; S3 children are ordered.
- [ ] Validation blocks invalid activation with inline messages.
- [ ] A change appears in the contestant app without redeploy.
- [ ] Editor works at 360 px.

### T20 - Content editor: story, answers and media
`FE` | **Blockers:** T19
**Read first:** `specs/DATA_MODEL.md` (3, 8), `specs/DESIGN.md` (6)
**Build:** Story page editor (markdown, order), accepted-answer chips, media upload with preview, required alt text, ordering and removal.
**Done when:**
- [ ] Uploads land in storage under the documented path and render in the app.
- [ ] Alt text is required; removal confirms.
- [ ] Auto-checked questions require at least one accepted answer.

### T21 - Game config and join code
`FE` | **Blockers:** T16, T20
**Read first:** `specs/DATA_MODEL.md` (3, 5), `specs/SPEC.md` (7)
**Build:** Settings screen: event name, registration open, map image/width/height, join code rotation with confirmation. The current code is never displayed.
**Done when:**
- [ ] Rotating the code invalidates the old one and accepts the new one.
- [ ] New map settings update the overlay.
- [ ] Saved values are reflected without redeploy; no code is shown after saving.

---

## Phase E - Readiness

### T22 - Responsive, accessibility and state polish
`FE` | **Blockers:** T12, T17, T21
**Read first:** `specs/DESIGN.md` (10, 12), `specs/ACCEPTANCE.md` (5)
**Build:** Cross-cutting fixes: 360 px audit, focus traps, `aria-live`, reduced motion, loading/empty/error/retry everywhere, contrast, 44 px targets, console cleanup.
**Done when:**
- [ ] ACCEPTANCE section 5 passes.
- [ ] Screenshots at 360/768/1280 for landing, menu, question, map and admin table.
- [ ] No console errors on the main flows.

### T23 - Deployment and security readiness
`OPS` | **Blockers:** T22
**Read first:** `AGENTS.md` (environment), `specs/DATA_MODEL.md` (2, 7, 11), `specs/ACCEPTANCE.md` (5)
**Build:** Deploy instructions, function secrets checklist, Vercel config verification, anon RLS audit, bundle grep for secrets and accepted answers, backup/reset runbook in `README.md`.
**Done when:**
- [ ] No service key, admin key or accepted answer appears in `dist/`.
- [ ] Anon access fails on every table.
- [ ] Edge Functions deploy with the documented secrets.
- [ ] The SPA loads direct URLs on Vercel.
- [ ] The runbook covers backup, reset and key rotation.

### T24 - End-to-end rehearsal
`QA` | **Blockers:** T23
**Read first:** `specs/ACCEPTANCE.md` (6-7)
**Build:** Run manual scripts A-D with two teams and an admin, on a phone-sized viewport and a desktop; smoke-test real content; file defects as new tickets; update `state.md`.
**Done when:**
- [ ] Scripts A-D pass.
- [ ] All ACCEPTANCE sections are checked or have a filed defect.
- [ ] The test evidence and next steps are recorded in `state.md`.

## 5. Definition of done

A phase is done when every ticket in it is `DONE` in `state.md`, its acceptance criteria
pass, and `npm run build` / `npm test` pass. A ticket is never closed on "works on my
machine": record the verification command or evidence in the ticket notes.

## 6. Change control

- Never renumber tickets. Append new ones (T25+) at the end of the relevant phase.
- If scope changes, edit this file and log the decision in `state.md`.
- If a ticket grows past a day of work, split it into a new pair (BE/FE), keeping rule 4.
