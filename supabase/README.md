# Supabase database layer

| File | Purpose |
|---|---|
| `../supabase_schema.sql` | Tables, constraints, indexes, views, `is_admin()`, registration RPCs, game read RPCs, answer engine RPCs, admin RPCs and audit, content validation/storage/audit triggers, RLS policies, grants, realtime publication |
| `seed.sql` | Placeholder game content: config, 3 sections, 25 questions, answers, story, map points |
| `seed-demo.sql` | Optional staging-only partial progress for two demo teams |
| `README.md` | This file: how to apply and how to verify |

The schema targets **Supabase Postgres**: it references `auth.users`, `auth.jwt()`
and the `anon` / `authenticated` / `service_role` roles. The game read model
(`get_team_state`, `get_section_content`, `heartbeat`) is in the schema (section 7
below), the answer engine (`submit_answer`, `complete_story_hop`,
`request_pointing`) in section 8, the realtime publication in section 9, the
admin RPCs in section 10 and the content/storage backend in section 11. Edge
Functions live in `functions/`.
Registration RPCs (`validate_join_code`, `provision_team`) are in the schema and
documented in `functions/register-team/README.md`.

## Applying

```bash
# Fresh database, schema first, then the seed:
psql "$SUPABASE_DB_URL" -f supabase_schema.sql
psql "$SUPABASE_DB_URL" -f supabase/seed.sql
```

With the Supabase CLI, `supabase db reset` applies migrations and then runs
`supabase/seed.sql`. Until this schema is packaged as a migration (T23), apply
`supabase_schema.sql` with psql or the SQL editor and run `supabase/seed.sql`
after it. Run `seed-demo.sql` only on staging, after the two demo teams
have registered (see the header of that file). Never run either seed in production.

Everything below can be pasted into the Supabase SQL editor (run as `postgres`)
or into `psql`.

## 1. Structure

```sql
-- Extensions
select extname from pg_extension where extname in ('pgcrypto', 'citext') order by 1;
-- expect pgcrypto, citext

-- Every public table has RLS enabled (expect ZERO rows)
select c.relname
from pg_class c
where c.relnamespace = 'public'::regnamespace
  and c.relkind = 'r'
  and not c.relrowsecurity;

-- Every view is security_invoker (expect ZERO rows)
select c.relname, c.reloptions
from pg_class c
where c.relnamespace = 'public'::regnamespace
  and c.relkind = 'v'
  and coalesce(array_to_string(c.reloptions, ','), '') not like '%security_invoker=true%';

-- updated_at triggers (expect sections, questions, story_pages, game_config, progress)
select c.relname as table_name, t.tgname
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
where not t.tgisinternal and t.tgname like '%set_updated_at'
order by 1;
```

## 2. anon access (RLS)

`anon` has no table privileges at all (defence in depth on top of RLS), so
`select`, `insert`, `update` and `delete` fail on every table. One query proves
all four operations for every table:

```sql
-- Expect ZERO rows.
select c.relname as table_name, p.priv
from pg_class c
cross join (values ('select'), ('insert'), ('update'), ('delete')) p(priv)
where c.relnamespace = 'public'::regnamespace
  and c.relkind = 'r'
  and has_table_privilege('anon', c.oid, p.priv)
order by 1, 2;
```

Runtime spot check (repeat for each table):

```sql
set role anon;
select * from public.teams;             -- ERROR: permission denied for table teams
insert into public.teams default values; -- ERROR: permission denied
update public.teams set is_active = is_active; -- ERROR: permission denied
delete from public.teams;              -- ERROR: permission denied
reset role;
```

Tables: `teams`, `sections`, `questions`, `story_pages`, `media`,
`accepted_answers`, `game_config`, `progress`, `section_unlocks`, `submissions`,
`admin_actions`.

RLS alone (even if a grant is ever added by mistake) hides every row: grant
temporarily inside a transaction, then query as anon.

```sql
begin;
grant select on all tables in schema public to anon;
set local role anon;
select count(*) from public.teams;                -- 0
select count(*) from public.questions;            -- 0
select count(*) from public.progress;             -- 0
select count(*) from public.team_scores;         -- 0 (security_invoker)
select count(*) from public.admin_overview_view; -- 0 (HAVING is_admin())
rollback;
```

## 3. Views

```sql
-- anon: no SELECT privilege on any view (expect ZERO rows)
select c.relname
from pg_class c
where c.relnamespace = 'public'::regnamespace
  and c.relkind = 'v'
  and has_table_privilege('anon', c.oid, 'select');

set role anon;
select * from public.team_scores; -- ERROR: permission denied
reset role;
```

Views are `security_invoker`, so even with a grant they only return what the
caller may see. A team session (no `is_admin` claim) gets zero rows from every
view; an admin session gets the rows.

```sql
-- Team session: replace with a real team id. Expect zero rows from all views.
begin;
select set_config('request.jwt.claims',
  json_build_object('sub', '<TEAM_UUID>', 'role', 'authenticated')::text, true);
set local role authenticated;
select count(*) from public.team_scores;
select count(*) from public.team_progress_view;
select count(*) from public.pending_submissions_view;
select count(*) from public.admin_overview_view;
rollback;

-- Admin session: app_metadata.is_admin = true. Expect one aggregate row.
begin;
select set_config('request.jwt.claims',
  json_build_object('sub', '<ADMIN_UUID>', 'role', 'authenticated',
                    'app_metadata', json_build_object('is_admin', true))::text, true);
set local role authenticated;
select * from public.admin_overview_view;
rollback;
```

## 4. Seed contents

```sql
-- Three sections: S1 open, S2/S3 sequential
select slug, progression, sort_order from public.sections order by sort_order;
-- time-place-object | open | 1
-- the-wiki-hop      | sequential | 2
-- the-constellation-chase | sequential | 3

-- 25 questions: 10 main (3 S1 + 4 S2 + 3 S3) and 15 S3 sub-questions
select count(*) from public.questions;                     -- 25
select count(*) from public.questions where parent_id is null;     -- 10
select count(*) from public.questions where parent_id is not null; -- 15

-- S2 has exactly one Continue hop
select count(*)
from public.questions q join public.sections s on s.id = q.section_id
where s.slug = 'the-wiki-hop' and not q.requires_answer;  -- 1

-- Every answerable question has an accepted answer (expect ZERO rows)
select q.id, q.title
from public.questions q
where q.requires_answer
  and not exists (select 1 from public.accepted_answers a where a.question_id = q.id);

-- Every question awards points; exactly one pointing task with a bonus
select count(*) from public.questions where points <= 0;   -- 0
select count(*) from public.questions where has_pointing_task and pointing_bonus > 0; -- 1

-- 15 S3 map points inside 0-100, 3 constellation summaries
select count(*) from public.questions
where parent_id is not null and map_x between 0 and 100 and map_y between 0 and 100; -- 15
select count(*) from public.questions
where parent_id is null
  and section_id = 'aa000000-0000-4000-8000-000000000003'
  and solution_meta ? 'constellation';                     -- 3

-- Map dimensions
select key, value from public.game_config
where key in ('map_width', 'map_height') order by key;     -- 1600, 1000
```

### Bcrypt join code

```sql
select
  value #>> '{}' like '$2%'                         as is_bcrypt,  -- true
  value #>> '{}' = crypt('HTH2027', value #>> '{}')  as code_ok,    -- true
  value #>> '{}' = crypt('WRONG', value #>> '{}')    as wrong_ok    -- false
from public.game_config
where key = 'join_code_hash';
```

The plain code is never stored. The hash is rotated by the admin RPC (T13).

## 5. Policy matrix (reference)

| Table | Team | Admin |
|---|---|---|
| `teams` | select own | select/update all |
| `sections`, `questions`, `story_pages`, `media`, `accepted_answers`, `game_config` | none | all |
| `progress`, `submissions`, `section_unlocks` | select own | select all |
| `admin_actions` | none | select |

Writes to `progress`, `submissions` and `section_unlocks` only happen through
security-definer RPCs (T08/T13), so those tables intentionally have no
insert/update/delete policy for anybody.

## 6. T03 verification note

At T03 the schema and seed were executed against PGlite (PostgreSQL 19 in WASM)
with a stubbed `auth` schema and the three platform roles; 107 assertions
covered structure, anon denial on all four operations for all 11 tables, view
exposure (`security_invoker` + `is_admin()`), team isolation, admin access,
seed contents, the bcrypt join code, constraints and the `updated_at` trigger.
The optional `seed-demo.sql` passed 10 further assertions (no-op guard,
contents, idempotency). They could not be executed against a real Supabase
project in that environment.

## 7. Game read model (T06)

`get_team_state()`, `get_section_content(p_section_id uuid)` and `heartbeat()`
are the contestant read surface. All are `security definer`,
`set search_path = public`, derive the team from `auth.uid()` (there is no team
id parameter) and are executable by `authenticated` only. The internal helpers
(`current_team_id`, `section_is_unlocked`, `is_question_visible`) are not
callable directly.

```sql
-- Function surface: every T06 function is security definer with a pinned
-- search_path (expect 6 rows, prosecdef = true, proconfig = search_path=public).
select p.proname, p.prosecdef, p.proconfig
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('get_team_state', 'get_section_content', 'heartbeat',
                    'current_team_id', 'section_is_unlocked', 'is_question_visible')
order by 1;

-- No contestant RPC takes a team id (expect ZERO rows).
select p.proname, pg_get_function_arguments(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('get_team_state', 'get_section_content', 'heartbeat')
  and pg_get_function_arguments(p.oid) ilike '%team_id%';

-- Privileges: anon false for all three, authenticated true for all three.
select
  has_function_privilege('anon', 'public.get_team_state()', 'execute') as anon_state,
  has_function_privilege('anon', 'public.get_section_content(uuid)', 'execute') as anon_content,
  has_function_privilege('anon', 'public.heartbeat()', 'execute') as anon_beat,
  has_function_privilege('authenticated', 'public.get_team_state()', 'execute') as auth_state,
  has_function_privilege('authenticated', 'public.get_section_content(uuid)', 'execute') as auth_content,
  has_function_privilege('authenticated', 'public.heartbeat()', 'execute') as auth_beat;
```

Team session (replace the uuid with a registered team; run in a transaction so
the claims and role reset):

```sql
begin;
select set_config('request.jwt.claim.sub', '<TEAM_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select public.get_team_state();
select public.get_section_content('aa000000-0000-4000-8000-000000000001');
select public.heartbeat();

rollback;
```

Documented shapes:

- `get_team_state()` returns
  `{ team: { display_name, username }, sections: [{ id, slug, title, sort_order, progression, status, unlocked_at, intro_md }], totals: { solved_count, points }, map: { available, revealed_points } }`.
  `status` is `locked` (no unlock row), `completed` (every active main question
  solved) or `unlocked`. All active sections are listed so the menu can show
  locked cards; `intro_md` is null while locked. `map.available` is true once a
  solved S3 sub-question has map coordinates.
- `get_section_content(uuid)` returns
  `{ section: { id, slug, title, intro_md, sort_order, progression }, questions: [...], map: { image_url, width, height, points, lines } }`.
  Each question has `id, parent_id, sort_order, title, prompt_md, points,
  max_attempts, attempts_used, status, pointing_status, review_note,
  requires_answer, has_pointing_task, pointing_bonus, answer_available,
  children_total, children_solved, story_pages, media`, and `solution_meta`
  only when solved. `status` is the progress status, with `pending` while an
  answer submission awaits review. `story_pages` carry nested `media`.
- Locked section:
  `{ "error": "locked", "message": "This section is locked for your team." }`.
  Unknown/inactive section:
  `{ "error": "not_found", "message": "Section not found." }`.
- The map `points` are solved S3 sub-questions only, ordered per main question;
  `lines` groups ordered `{ x1, y1, x2, y2 }` segments per main question.
- Reading `get_section_content` creates missing `progress` rows for every
  visible question (`on conflict do nothing`). Existing rows (attempts, status,
  points) are never modified by a read.

Visibility follows SPEC 5 / 6.1: a `section_unlocks` row is required; `open`
sections show all active main questions; `sequential` sections show solved
questions plus the next unsolved one; S3 sub-questions are sequenced inside
each main question; a main question's answer input is available only once all
its active sub-questions are solved (`answer_available`). A failed question
stays visible and blocks the next one until an admin resets it.

### T06 verification note

At T06 the read model was exercised against PGlite with the same stubbed
`auth` schema and platform roles, as real `authenticated` sessions with
`request.jwt.claim.sub` set per team: 117 assertions covered anon denial, team
derivation (no cross-team reads), locked-section denial, S1 open order, S2 hop
sequencing (including the failed-hop block and Continue hop), S3 child
sequencing and main-after-children, `solution_meta` only after solving,
accepted-answer canaries, map points/segment ordering, progress-row creation
and idempotency, pending/review-note surfacing, and `heartbeat`. They could not
be executed against a real Supabase project in that environment.

## 8. Answer engine (T08)

`submit_answer(p_question_id uuid, p_answer text)`,
`complete_story_hop(p_question_id uuid)` and `request_pointing(p_question_id uuid)`
are the contestant write surface. Like T06 they are `security definer`,
`set search_path = public`, derive the team from `auth.uid()` (there is no team
id parameter) and are executable by `authenticated` only. `normalize_answer`
and `complete_section_if_done` are internal helpers and are not callable
directly.

Every RPC returns the same JSON shape:

```json
{ "result": "solved|pending|wrong|locked", "attempts_left": 1,
  "points_awarded": 0, "message": "...", "review_note": null }
```

`attempts_left` is `null` when `questions.max_attempts` is null (unlimited, S3).
Denied calls return `result = "locked"` instead of raising; the only raised
errors come from `current_team_id()` (`not authenticated` for anon,
`no team for this session` for the hidden admin user).

Behaviour (DATA_MODEL 6.1-6.2, SPEC 6.1-6.5):

- `submit_answer` requires an active question in an active section, an unlocked
  section, a visible question, `progress.status = 'available'`, no pending
  answer submission, attempts left (when finite), all active S3 sub-questions
  solved for a main question, and a non-blank answer. It increments
  `attempts_used` first. Admin-checked questions queue a pending `submissions`
  row and stay locked until review (T13). Auto-checked questions compare the
  normalized answer with every normalized accepted answer: a match solves the
  question and awards `questions.points`; no match with attempts exhausted
  marks it `failed`; otherwise it stays `available`.
- A blank answer returns `wrong` ("Enter an answer.") and consumes no attempt.
  A just-exhausted wrong answer returns `wrong` with `attempts_left = 0` and the
  question is now `failed`; the next call returns `locked`.
- Only admin-checked answers and pointing requests are written to
  `submissions` (both `pending`). Auto-checked attempts are recorded by the
  `progress` row (status, attempts, points); T13 reads pending rows only.
- `complete_story_hop` only works for a visible `requires_answer = false` hop
  with `progress.status = 'available'`. It marks it solved (awarding its
  points) without touching `attempts_used`.
- `request_pointing` requires a solved question with `has_pointing_task` and
  inserts one pending pointing submission (`pointing_status = 'requested'`).
  It refuses before a solve, for questions without the task, and when a
  pending or approved request already exists. A rejected request may be made
  again. The bonus itself is awarded by T13 on approval.
- On every solve, `complete_section_if_done` checks that every active main
  question in the section is solved and inserts the next active section into
  `section_unlocks` (`on conflict do nothing`). Pointing status never gates it.
  `progress.points_awarded` is set from `questions.points`.

Verification queries:

```sql
-- Function surface: security definer + pinned search_path (expect 3 rows).
select p.proname, p.prosecdef, p.proconfig
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('submit_answer', 'complete_story_hop', 'request_pointing')
order by 1;

-- No answer engine RPC takes a team id (expect ZERO rows).
select p.proname, pg_get_function_arguments(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('submit_answer', 'complete_story_hop', 'request_pointing')
  and pg_get_function_arguments(p.oid) ilike '%team_id%';

-- Privileges: anon false, authenticated true, helpers false.
select
  has_function_privilege('anon', 'public.submit_answer(uuid,text)', 'execute') as anon_submit,
  has_function_privilege('authenticated', 'public.submit_answer(uuid,text)', 'execute') as auth_submit,
  has_function_privilege('anon', 'public.complete_story_hop(uuid)', 'execute') as anon_hop,
  has_function_privilege('authenticated', 'public.complete_story_hop(uuid)', 'execute') as auth_hop,
  has_function_privilege('anon', 'public.request_pointing(uuid)', 'execute') as anon_pointing,
  has_function_privilege('authenticated', 'public.request_pointing(uuid)', 'execute') as auth_pointing,
  has_function_privilege('authenticated', 'public.normalize_answer(text)', 'execute') as auth_norm;

-- Normalization examples (must equal src/lib/game-logic.js normalizeAnswer).
select
  public.normalize_answer('café')       as accented,     -- cafe
  public.normalize_answer('The  Moon!') as punctuation,  -- the moon
  public.normalize_answer('M-42/Orion') as mixed,        -- m 42 orion
  public.normalize_answer('')           as empty;        -- ''
```

Team session (replace the uuid with a registered team; run in a transaction so
the claims and role reset):

```sql
begin;
select set_config('request.jwt.claim.sub', '<TEAM_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select public.submit_answer('b2000000-0000-4000-8000-000000000001', 'parallax');
select public.complete_story_hop('b2000000-0000-4000-8000-000000000003');
select public.request_pointing('b1000000-0000-4000-8000-000000000002');

rollback;
```

### T08 verification note

At T08 the answer engine was exercised against PGlite with the same stubbed
`auth` schema and platform roles, as real `authenticated` sessions with
`request.jwt.claim.sub` set per team: 144 assertions covered normalization
parity with the JS implementation, privileges (anon denied, authenticated
allowed, helpers internal), the full attempt state machine
(wrong/correct/exhausted/failed/solved/pending/locked/invisible/locked
section), S2 two-strike failure, S3 unlimited attempts and main-after-children,
the Continue hop, pointing (before solving, once, no task), section completion
and next unlock (also with an unapproved pointing request), cross-team
isolation, client forgery denial and blank answers. They could not be executed
against a real Supabase project in that environment.

## 9. Realtime (T11)

`teams`, `section_unlocks`, `progress` and `submissions` are members of the
`supabase_realtime` publication, so Supabase Realtime can broadcast their
`postgres_changes` events. The schema adds them with a `DO` block that only
runs when the publication exists (it does in every Supabase project, not on
plain Postgres/PGlite) and that skips tables already in it. No content table
is published.

```sql
-- Expect teams, section_unlocks, progress, submissions (plus anything the
-- project itself added to the publication).
select schemaname, tablename
from pg_publication_tables
where pubname = 'supabase_realtime'
order by 2;
```

Realtime checks every subscriber's JWT against the SELECT policies of the
changed row, so the existing policies already scope the stream. T11 needed no
policy change:

| Session | Receives |
|---|---|
| Team | its own `teams` row and its own `progress`, `section_unlocks` and `submissions` rows |
| Admin (`app_metadata.is_admin`) | every row of all four tables |
| anon / no JWT | nothing (no table privileges and no policy) |

### Channel and filter contract (T12)

One channel per screen scope; each table binding is a separate
`postgres_changes` entry on that channel. `filter` is a single column
comparison, `column=eq.value`.

| Channel | Table / event | Filter | Screen use |
|---|---|---|---|
| `team:<team_id>` | `section_unlocks` INSERT | `team_id=eq.<team_id>` | menu: a section unlocked |
| | `progress` UPDATE | `team_id=eq.<team_id>` | play: attempts, solved, failed, points, pointing status |
| | `submissions` UPDATE | `team_id=eq.<team_id>` | play: review approved/rejected + `review_note` |
| | `teams` UPDATE | `id=eq.<team_id>` | account: display name / deactivation |
| `admin:overview` | `teams`, `progress`, `submissions`, `section_unlocks` `*` | none | overview counters |
| `admin:feed` | `submissions` INSERT, UPDATE | none | pending answer/pointing feed |
| `admin:team:<team_id>` | `progress`, `section_unlocks`, `submissions` `*` | `team_id=eq.<team_id>` | team detail |
| | `teams` `*` | `id=eq.<team_id>` | team detail header |

Rules:

- Treat an event as a hint, not as state: refetch through the RPCs/views
  (`get_team_state`, `get_section_content`, `admin_overview_view`, ...) after
  an event. This keeps unlocks, visibility and accepted answers server-side.
- `progress` INSERT is not part of the contract: reading section content
  creates progress rows, so subscribing to INSERT would echo your own reads.
- Reconnect refetches; navigating away calls `supabase.removeChannel(...)` so
  subscriptions never duplicate.
- DELETE events only carry the primary key with the default replica identity.
  The app soft-deletes content and refetches on navigation, so no screen
  depends on DELETE payloads.

### Payload privacy

Teams can select only their own `teams`, `progress`, `section_unlocks` and
`submissions` rows. `questions` and `accepted_answers` are admin-only, so no
realtime payload can contain puzzle text or accepted answers. `submissions`
carries the team's own `answer_text` / `normalized_answer` plus the admin
review fields (`status`, `review_note`, `reviewed_by`, `reviewed_at`);
`progress` carries status, attempts, pointing status and points. The admin
session sees the same columns for every team, never an accepted answer.

### T11 verification note

At T11 the schema was applied twice on PGlite: once without a
`supabase_realtime` publication (plain Postgres path, no error) and once with
it pre-created, asserting `pg_publication_tables` contains exactly the four
tables. Real role switching (`authenticated` with `request.jwt.claims` per
session) covered team isolation on all four tables, admin read-all and anon
denial. It could not be executed against a real Supabase project in that
environment.

## 10. Admin actions (T13)

`admin_review_submission`, `admin_set_section_unlock`, `admin_reset_question`,
`admin_rotate_join_code` and `admin_set_config` are the committee write surface,
called from the admin app with the session returned by the `admin-login` Edge
Function. All are `security definer`, pin `search_path = public` (the join-code
rotation also lists `extensions` because Supabase installs pgcrypto there, the
same as `validate_join_code`), and are executable by `authenticated` only.
`require_admin()` and `log_admin_action()` are internal helpers.

Teams are `authenticated` too, so the grant is not the admin gate: every RPC
starts with `require_admin()`, which raises SQLSTATE `42501` (`admin only`)
unless the JWT carries `app_metadata.is_admin`. A team session changes nothing.

```sql
-- Function surface: security definer + pinned search_path (expect 5 rows).
select p.proname, p.prosecdef, p.proconfig
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('admin_review_submission', 'admin_set_section_unlock',
                    'admin_reset_question', 'admin_rotate_join_code',
                    'admin_set_config')
order by 1;

-- Privileges: anon false, authenticated true, helpers false.
select
  has_function_privilege('anon', 'public.admin_review_submission(uuid,text,text)', 'execute') as anon_review,
  has_function_privilege('authenticated', 'public.admin_review_submission(uuid,text,text)', 'execute') as auth_review,
  has_function_privilege('authenticated', 'public.require_admin()', 'execute') as auth_helper,
  has_function_privilege('authenticated', 'public.revoke_team_sessions(uuid)', 'execute') as auth_revoke;
```

Admin session (replace the uuid with the hidden admin auth user; run in a
transaction so the claims and role reset):

```sql
begin;
select set_config('request.jwt.claim.sub', '<ADMIN_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims',
  json_build_object('sub', '<ADMIN_UUID>', 'role', 'authenticated',
                    'app_metadata', json_build_object('is_admin', true))::text, true);
set local role authenticated;

select public.admin_set_section_unlock('<TEAM_UUID>', '<SECTION_UUID>', true);
select public.admin_review_submission('<SUBMISSION_UUID>', 'approve', 'Looks right');
select * from public.admin_actions order by created_at desc limit 10;

rollback;
```

### RPC behaviour

- `admin_review_submission(p_submission_id, p_decision, p_note) returns jsonb`
  - `p_decision` is `approve` or `reject` (`approved`/`rejected` also accepted).
  - Answer approve: `progress.status = 'solved'`, `solved_at` set,
    `points_awarded = questions.points`, then `complete_section_if_done` (the
    next section unlocks when this was the last main question).
  - Answer reject: `failed` when attempts are exhausted, else `available`.
  - Pointing approve: `pointing_status = 'approved'` and the bonus is added to
    `points_awarded` once (a repeated approval pays nothing). Pointing reject:
    `pointing_status = 'rejected'`.
  - Updates `submissions.status`, `review_note`, `reviewed_by`, `reviewed_at`.
  - Returns `{ result: 'approved'|'rejected', kind, team_id, question_id,
    points_awarded, progress_status, pointing_status, message }`.
- `admin_set_section_unlock(p_team_id, p_section_id, p_unlocked)` inserts the
  unlock (`unlocked_by = admin id`) or deletes it.
- `admin_reset_question(p_team_id, p_question_id)` clears a stuck question:
  `status = 'available'`, `attempts_used = 0`, pending submissions rejected with
  `Question reset by an organizer.` Solved questions raise.
- `admin_rotate_join_code(p_code)` bcrypt-hashes the new code into
  `game_config.join_code_hash`; the plain code is never stored or audited.
- `admin_set_config(p_key, p_value)` updates only `event_name`,
  `registration_open`, `map_image_url`, `map_width`, `map_height`, with type
  validation. `join_code_hash` is intentionally not settable here.

Every successful call appends to `admin_actions`: `admin_id` (the actor),
`action` (`review_submission`, `set_section_unlock`, `reset_question`,
`rotate_join_code`, `set_config`), `target_type`, `target_id`, `details` and
`created_at`. The `admin-team-reset` Edge Function writes a `team_reset` row the
same way. Nothing sensitive (join code, password, token) is ever in `details`.

`revoke_team_sessions(p_team_id)` is a service-role-only helper for the
`admin-team-reset` Edge Function. GoTrue's global sign-out authenticates as the
target user, so without the team's JWT the function deletes the team's
`auth.sessions` rows instead (refresh tokens cascade). Already-issued access
tokens stay valid until they expire, as with any sign-out.

### T13 verification note

At T13 the admin surface was exercised against PGlite with the same stubbed
`auth` schema and platform roles (plus a stub `auth.sessions` /
`auth.refresh_tokens`): 94 assertions covered function surface and privileges
(anon denied, authenticated granted, helpers internal), team-session denial on
all five RPCs with no audit rows written, answer approve/reject transitions
(available -> failed -> reset -> solved), pointing bonus exactly once, the
next-section unlock on the last approval, unlock/lock overrides (including the
admin id and idempotency), question reset (state cleared, pending rejected with
a note, solved refused), join-code rotation (old code invalid, new valid,
bcrypt only), config whitelist and validation, service-role session revoke, and
the audit log (one row per successful action, always the admin id, no join code
in details). The Edge Functions could not be executed in that environment (no
Deno/Supabase CLI); they are reviewed by hand and documented in
`functions/admin-login/README.md` and `functions/admin-team-reset/README.md`.

## 11. Content and storage backend (T18)

Admin content CRUD itself needed no policy change: the T03 policies already
give admins `all` on `sections`, `questions`, `story_pages`, `media`,
`accepted_answers` and `game_config`, and teams have no policy on any of them
(verified again at T18: team select sees 0 rows and team insert hits RLS on
all six; admin insert/update/delete round-trips on all six). What T18 adds is
the server-side validation, audit and storage layer the editor (T19/T20)
writes against.

### Storage bucket `hth-media`

Created by a guarded `DO` block in the schema (skipped on plain Postgres,
which has no `storage` schema; every Supabase project does):

- `storage.buckets`: `id = 'hth-media'`, `public = true` -- anyone may fetch
  an object by its public URL; teams only ever receive URLs through
  `get_section_content`.
- `storage.objects` policies (all `to authenticated`, all
  `bucket_id = 'hth-media' and public.is_admin()`):
  `hth_media_admin_select`, `hth_media_admin_insert`,
  `hth_media_admin_update`, `hth_media_admin_delete`.
- There is **no listing for anon or teams** (no SELECT policy for them). The
  admin-only SELECT policy is not optional decoration: under Postgres RLS a
  row must pass a SELECT policy to be updated/deleted, so with write
  policies alone an admin DELETE silently affects 0 rows (proven on PGlite
  at T18). Admins can therefore list for housekeeping; the app itself lists
  media from the `media` table, never from the bucket.
- On a real project, inspect `pg_policies` for `storage.objects` and remove
  any pre-existing permissive policy a dashboard template added for this
  bucket -- this schema creates only the four policies above and does not
  drop unknown ones.

Object paths are the editor's contract (fresh UUID per file):

```
questions/{question_id}/{uuid}.{extension}
story/{story_page_id}/{uuid}.{extension}
map/{uuid}.{extension}
```

The policies gate *who* may write, not the path shape; T20 generates these
paths, uploads, and stores the public URL in `media.url`.

```sql
select id, name, public from storage.buckets where id = 'hth-media';
-- hth-media | hth-media | true

select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;
-- expect hth_media_admin_select/insert/update/delete for this bucket,
-- every one scoped to bucket_id = 'hth-media' and public.is_admin()
```

### Activation validation (deferred constraint triggers)

`questions_validate_activation` and `accepted_answers_validate_activation`
are `DEFERRABLE INITIALLY DEFERRED`, so they check at COMMIT. That is what
lets `seed.sql` insert active questions before their answers/sub-questions
in one transaction, while a single-statement editor activation is still
rejected (with the whole statement rolled back, audit row included) before
it returns. Deactivating never raises. For an **active** question:

- `check_mode = 'auto'` + `requires_answer = true` needs at least one
  accepted answer. Continue hops (`requires_answer = false`) and
  admin-checked questions are exempt. Deleting/moving away the last answer
  of an active auto-checked question also raises (add the replacement
  first, or deactivate first).
- `has_pointing_task` needs `pointing_bonus > 0` (setting it back to 0 on an
  active question raises too).
- An S3 main question -- a main question in the section with slug
  `the-constellation-chase`, or any main question that has sub-questions at
  all -- needs **5-7 active** sub-questions (inactive drafts do not count).
  The invariant is re-checked when a sub-question of an active main is
  deactivated, deleted, moved or activated past 7: deactivate the main first.

Error messages name the rule (PostgREST surfaces them to the editor for
inline display), e.g. `S3 main question % must have 5-7 active
sub-questions to be active (has 4)`, SQLSTATE `23514`.

Media alt text is schema-level: `media.alt` is `NOT NULL` plus the
`media_alt_required` check (`btrim(alt) <> ''`), so NULL, `''` and
whitespace-only alt all raise. The pre-existing `media_one_owner` check
(exactly one of `question_id` / `story_page_id`) is unchanged.

`updated_at` coverage was already complete from T03 and is unchanged: every
table that carries the column (`sections`, `questions`, `story_pages`,
`game_config`, `progress`) has a `set_updated_at` trigger. `media` and
`accepted_answers` have no `updated_at` column by design (DATA_MODEL 3).

```sql
-- expect the two deferred validation triggers + five audit + five updated_at
select tgname, tgdeferred
from pg_trigger t join pg_class c on c.oid = t.tgrelid
where not t.tgisinternal
  and (tgname like '%validate_activation' or tgname like '%audit_content'
       or tgname like '%set_updated_at')
order by 1;

-- media constraints
select conname, pg_get_constraintdef(oid) from pg_constraint
where conrelid = 'public.media'::regclass and contype = 'c' order by 1;
-- media_alt_required | CHECK (btrim(alt) <> '')
-- media_one_owner     | CHECK (num_nonnulls(question_id, story_page_id) = 1)
```

### Content audit triggers

AFTER INSERT/UPDATE/DELETE triggers on `sections`, `questions`,
`story_pages`, `media` and `accepted_answers` append `admin_actions` rows
for admin sessions only (the T13 pattern: `admin_id = auth.uid()`, gated on
`is_admin()`). Action names are `create_<singular>` / `update_<singular>` /
`delete_<singular>` (e.g. `update_question`), `target_type` is the table
name, and `details` records the activation transition
(`is_active` / `previous_is_active`) where the table has it. Details never
contain accepted-answer text (answers log only `question_id`), join codes
or passwords. Seed/superuser writes (no admin JWT) write nothing, and a
rejected activation rolls its audit row back with the statement.

`game_config` deliberately has **no** trigger: it is edited only through
`admin_set_config` / `admin_rotate_join_code`, which already audit (a
trigger would double-log). The editor must therefore keep using those RPCs
for config (T21), not direct table writes -- direct writes are possible
under RLS but unaudited.

### Soft-delete preservation

Deactivating (`is_active = false`) hides content from
`get_section_content` but preserves `progress` and `submissions` rows
verbatim (verified at T18). Hard-deleting a question that teams have
progress on is blocked by the `progress_question_id_fkey` RESTRICT, so
"deactivate, do not delete" is enforced by the schema for played content.

### Editor contract for T19/T20

- Create content **inactive**, add S3 sub-questions / accepted answers /
  pointing bonus, then activate. Directly inserting an already-active
  invalid question raises and leaves no row.
- Reordering/toggling edits on an already-active question are re-validated
  as a whole, so keep active S3 mains at 5-7 active children at all times;
  to drop below 5, deactivate the main first.
- Replace answers add-first/delete-last, or deactivate first.
- Media: required non-blank alt (schema rejects), exactly one owner,
  upload to the UUID path above, store the public URL in `media.url`.
- History (T17) will see T18 rows alongside the T13 RPC rows; filter on
  `target_type`/`action` as needed.

### T18 verification note

At T18 the schema+seed were exercised on PGlite with stubbed `auth` and
`storage` schemas: 115 assertions covered the bucket row and
`storage.objects` policy catalogue, direct-SQL storage policy behaviour
(admin insert/list/delete, team/anon denied), S3 activation at 4/5/7/8
active children (inactive extras not counted), auto-check activation
before/after adding an answer (plus direct-active insert and last-answer
deletion), pointing bonus 0, media alt/owner constraints, `updated_at`
coverage for every table carrying the column, team denial + admin CRUD on
all six content tables, deactivation preserving progress/submissions, and
audit rows (admin id always, activation transitions, no answer text, no
rows for seed/superuser/team-denied writes). All prior harnesses
(apply-sql, T04, T06 117, T08 144, T11 47, T13 94) still pass unchanged.
Not verifiable without a real Supabase project: actual Storage uploads,
public-URL fetches and API listing semantics of the storage service, and
any pre-existing `storage.objects` policies from dashboard templates.
