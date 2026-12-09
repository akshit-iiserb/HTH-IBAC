# HTH 2027 - Acceptance Criteria

Definition of done is per phase. Criteria marked **[mock]** can be checked with
`VITE_USE_MOCKS=1`; **[supabase]** requires a Supabase project with `supabase_schema.sql`
and `supabase/seed.sql` applied. Build and tests must pass at every phase.

## 1. Foundation

- [ ] `npm install && npm run build` succeeds on a clean checkout.
- [ ] `npm test` runs and covers answer normalization, attempt/lock transitions, section unlocks and scoring.
- [ ] The app runs with `VITE_USE_MOCKS=1` and no Supabase env vars. **[mock]**
- [ ] `/` renders the contestant shell, `/admin` the admin shell, unknown routes redirect to `/`; direct URL loads work with the Vercel rewrite config.
- [ ] `supabase_schema.sql` applies cleanly to a fresh database, then `supabase/seed.sql` applies. **[supabase]**
- [ ] Every table has RLS enabled. With the anon key, `select`, `insert`, `update` and `delete` fail on every table. **[supabase]**
- [ ] No service-role key, admin key or accepted answer appears in `dist/` after a production build.
- [ ] `.env.example` lists only the three public env vars; no real secret is committed.

## 2. Contestant

### Auth
- [ ] Register with a valid join code signs in and shows section 1 unlocked. **[mock] [supabase]**
- [ ] Wrong join code, duplicate username, short password or bad username characters are rejected with field-level errors and no account created.
- [ ] Login and logout work; a reload keeps the session. **[supabase]**
- [ ] Registration is blocked when `registration_open` is false.

### Section 1
- [ ] The section shows 3-4 questions in a carousel, one card at a time.
- [ ] A submission enters "pending", disables the input, and consumes one attempt.
- [ ] Admin approval marks it solved, awards points, shows the time/place/object summary and locks the input.
- [ ] Admin rejection shows the note; a second wrong attempt locks it as failed.
- [ ] Attempts are enforced when the RPC is called directly, not only in the UI. **[supabase]**
- [ ] The pointing CTA appears only after solving a pointing question; a request appears in the admin feed; approval adds the bonus once.

### Section 2
- [ ] A hop is visible only after the previous hop is solved; solved hops stay readable.
- [ ] A correct auto-checked answer unlocks the next hop; a wrong answer shows attempts left.
- [ ] The second wrong answer locks the hop as failed.
- [ ] A no-answer hop completes with Continue.
- [ ] The breadcrumb lists visited hops.

### Section 3
- [ ] Sub-questions unlock one at a time; only the next unsolved one is active.
- [ ] The map icon opens the overlay; solving a sub-question reveals its point; lines connect revealed points in order.
- [ ] The main answer input appears only after all sub-questions are solved.
- [ ] Wrong answers do not lock (unlimited attempts).
- [ ] Solving all 3 main questions completes the section.

### Unlocks and realtime
- [ ] Section 2 stays locked until every main question in Section 1 is solved.
- [ ] Section 2 unlocks without a page refresh in a second browser session. **[supabase]**
- [ ] An admin override unlocks or locks a section immediately for that team.
- [ ] A team cannot read another team's progress by changing an id in a request. **[supabase]**

## 3. Admin core

- [ ] The correct access key signs in; a wrong key is rejected with a generic error.
- [ ] The key is not present in the frontend bundle or network requests after login.
- [ ] Overview counts match the database: teams, solves, pending verifications, active teams.
- [ ] The verification feed lists pending answers and pointing requests, updates in realtime, and approves/rejects with notes.
- [ ] Rejecting an answer with no attempts left marks the question failed; with attempts left it returns to available.
- [ ] Team progress shows current section, solved count, attempts, points and session state.
- [ ] Admin can reset a team's password, revoke its sessions, unlock/lock a section and reset a stuck question.
- [ ] Every admin action appears in History with actor, action, target and timestamp.

## 4. Content editor

- [ ] Sections, questions, accepted answers and story pages can be created, edited, reordered and deactivated.
- [ ] Images can be uploaded, previewed, reordered and removed; alt text is required.
- [ ] Activation is blocked for an auto-checked question with no accepted answers, a pointing task with no bonus, or an S3 main question without 5-7 sub-questions.
- [ ] New content appears in the contestant app without a redeploy. **[supabase]**
- [ ] Deactivating content keeps existing progress and history; nothing is hard-deleted while progress exists.
- [ ] The join code can be rotated; the old code stops working and the new one works.
- [ ] `map_image_url`, `map_width` and `map_height` are editable from the admin content settings.

## 5. Cross-cutting

- [ ] Every main flow is usable at 360 px with no horizontal scroll.
- [ ] Forms and dialogs are keyboard operable; the map overlay traps focus and closes on Escape.
- [ ] Inputs have labels; submission results are announced via `aria-live`; states are not color-only.
- [ ] Loading, empty, error and retry states exist on every data screen.
- [ ] The same scenario passes in mock mode and against Supabase (same statuses, attempts and points).
- [ ] No console errors on the main flows.

## 6. Manual end-to-end scripts

**A - Section 1 with verification**
1. Register team A with join code `HTH2027`. Open section 1.
2. Submit a wrong answer (attempt 1). Reject it as admin with a note.
3. Submit the correct answer (attempt 2). Approve it as admin.
4. Team sees solved, points and the solution summary; pointing CTA appears on the pointing question.

**B - Wiki hop chain**
1. Register team B. Section 2 is locked.
2. As admin, unlock section 2 for team B (override).
3. Solve hop 1 and hop 2; wrong answers twice on hop 3 -> failed.
4. Admin resets hop 3; team retries and finishes the chain.

**C - Constellation map**
1. Enter section 3. Solve sub-question 1; open the map; one point is visible.
2. Solve sub-question 2; a line now connects the two points.
3. Solve all sub-questions; the main input appears; answer the constellation; the section completes.

**D - Security**
1. With the anon key only, attempt to read `questions`, `accepted_answers`, `game_config` and another team's `progress` - all must fail.
2. Call `submit_answer` for a locked section or exhausted question - must return locked/failed, never award points.
3. Call an admin RPC with a team session - must be denied.

## 7. Definition of done

- All criteria for the current phase are checked.
- `npm run build` and `npm test` pass.
- The manual scripts A-D pass in the environment available for that phase.
- `specs/SPEC.md`, `specs/DATA_MODEL.md` and this file stay in sync with the implementation.
