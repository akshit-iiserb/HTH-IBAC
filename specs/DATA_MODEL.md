# HTH 2027 - Data Model

## 1. Conventions

- Supabase Postgres, `public` schema. `supabase_schema.sql` is the source of truth.
- UUID primary keys (`gen_random_uuid()`), `timestamptz`, `snake_case`.
- Extensions: `pgcrypto` (bcrypt), `citext` (case-insensitive usernames).
- RLS enabled on every table; deny by default.
- Teams and admins are Supabase Auth users. Team rows share the auth user id.

## 2. Auth

### Teams

- Supabase Auth email/password under the hood, with a synthetic email:
  `{username}@hth2027.example`. It is never emailed; there is no recovery flow.
- `register-team` Edge Function: validates the join code with the service role, creates the
  auth user (`email_confirm: true`), calls `provision_team`, signs in and returns the session.
  If provisioning fails, the function deletes the auth user.
- Login: client calls `supabase.auth.signInWithPassword` with the synthetic email.
- Admin password/session reset goes through the `admin-team-reset` Edge Function.

### Admin

- `admin-login` Edge Function:
  1. Compares the submitted key with `ADMIN_ACCESS_KEY` in constant time.
  2. Ensures the admin auth user exists (`ADMIN_EMAIL`, `ADMIN_PASSWORD`,
     `app_metadata: { is_admin: true }`), creating it with the service role if needed.
  3. Signs in and returns the session. The client restores it with `setSession`.
- No admin self-registration. The key is the only credential the committee sees.
- `admin-team-reset` verifies the caller's admin JWT, then uses the Auth admin API.

### Edge Function secrets

| Secret | Used by | Purpose |
|---|---|---|
| `ADMIN_ACCESS_KEY` | admin-login | Shared committee key (16+ chars) |
| `ADMIN_EMAIL` | admin-login | Hidden admin auth user email |
| `ADMIN_PASSWORD` | admin-login | Hidden admin auth user password |
| `SUPABASE_URL` | all | Project URL |
| `SUPABASE_ANON_KEY` | admin-login, admin-team-reset | Client auth and caller verification |
| `SUPABASE_SERVICE_ROLE_KEY` | register-team, admin-login, admin-team-reset | Privileged operations |

The service-role key never leaves the Edge Functions.

## 3. Tables

### teams
- `id uuid pk` - references `auth.users(id)` on delete cascade
- `username citext not null unique`
- `display_name text not null`
- `is_active boolean default true`
- `last_seen_at timestamptz`
- `created_at timestamptz default now()`

### sections
- `id uuid pk`, `slug text unique`, `title text`
- `intro_md text`
- `sort_order integer`
- `progression text check in ('open','sequential') default 'sequential'`
- `is_active boolean default true`
- `created_at`, `updated_at`

### questions
- `id uuid pk`, `section_id uuid fk sections`
- `parent_id uuid fk questions` - S3 sub-questions only
- `sort_order integer`
- `title text`, `prompt_md text`
- `points integer default 0`
- `max_attempts integer` - null = unlimited (S3)
- `check_mode text check in ('admin','auto')`
- `requires_answer boolean default true` - false = Continue hop
- `has_pointing_task boolean default false`, `pointing_bonus integer default 0`
- `solution_meta jsonb` - S1 time/place/object, S3 constellation; revealed only when solved
- `map_x numeric(5,2)`, `map_y numeric(5,2)`, `map_label text` - percent of map image
- `is_active boolean default true`
- `created_at`, `updated_at`
- Constraints: a sub-question's parent is a main question in the same section; map
  coordinates are 0-100; S3 main questions can be activated only with 5-7 sub-questions.

### story_pages
- `id uuid pk`, `question_id fk questions`
- `sort_order integer`, `title text`, `body_md text`
- `created_at`, `updated_at`

### media
- `id uuid pk`
- `question_id uuid fk` or `story_page_id uuid fk` - exactly one owner
- `url text`, `alt text`, `sort_order integer`, `created_at`

### accepted_answers
- `id uuid pk`, `question_id fk questions`, `answer text`, `created_at`

### game_config
- `key text pk`, `value jsonb`, `updated_at`
- Keys: `join_code_hash` (bcrypt), `event_name`, `registration_open` (bool),
  `map_image_url`, `map_width`, `map_height`.

### progress
- `id uuid pk`, `team_id fk teams`, `question_id fk questions`
- `status text check in ('available','solved','failed') default 'available'`
- `attempts_used integer default 0`
- `pointing_status text check in ('none','requested','approved','rejected') default 'none'`
- `points_awarded integer default 0`
- `solved_at timestamptz`, `updated_at`
- `unique (team_id, question_id)`

### section_unlocks
- `team_id fk teams`, `section_id fk sections`
- `unlocked_at timestamptz`, `unlocked_by uuid` - null = automatic
- `primary key (team_id, section_id)`

### submissions
- `id uuid pk`, `team_id fk`, `question_id fk`
- `kind text check in ('answer','pointing')`
- `answer_text text`, `normalized_answer text`
- `status text check in ('pending','approved','rejected')`
- `check_source text check in ('auto','admin')`
- `review_note text`, `reviewed_by uuid`, `reviewed_at timestamptz`
- `created_at`
- Partial unique index: one `pending` submission per team/question/kind.

### admin_actions
- `id uuid pk`, `admin_id uuid`
- `action text`, `target_type text`, `target_id text`
- `details jsonb`, `created_at`

## 4. Views

| View | Contents |
|---|---|
| `team_scores` | team id, display name, solved count, total points |
| `team_progress_view` | team, current section, solved, attempts, points, last seen |
| `pending_submissions_view` | pending submission joined with team and question |
| `admin_overview_view` | team count, total solves, pending count, active teams (5 min) |

## 5. Functions (RPC)

All are `security definer`, `set search_path = public`. Contestant functions derive the team
from `auth.uid()`; they never take a team id.

### Contestant (`authenticated`)

| Signature | Purpose |
|---|---|
| `get_team_state() returns jsonb` | Team, section unlock list, totals, map availability |
| `get_section_content(p_section_id uuid) returns jsonb` | Visible questions, story, media, progress, map data |
| `submit_answer(p_question_id uuid, p_answer text) returns jsonb` | Check or queue an answer |
| `complete_story_hop(p_question_id uuid) returns jsonb` | Complete a no-answer hop |
| `request_pointing(p_question_id uuid) returns jsonb` | Request a pointing check |
| `heartbeat() returns void` | Update `teams.last_seen_at` |

`get_section_content` returns, per visible question: id, parent id, order, title, prompt,
story pages, media, points, max attempts, attempts used, status, pointing status,
review note, and `solution_meta` **only when solved**. It also returns the map image URL,
dimensions, revealed points and constellation line segments. It never returns accepted answers.

`submit_answer` returns
`{ result: 'solved'|'pending'|'wrong'|'locked', attempts_left, points_awarded, message, review_note }`.

### Admin (`authenticated` + `is_admin()`)

| Signature | Purpose |
|---|---|
| `admin_review_submission(p_submission_id uuid, p_decision text, p_note text) returns jsonb` | Approve/reject answer or pointing |
| `admin_set_section_unlock(p_team_id uuid, p_section_id uuid, p_unlocked boolean) returns void` | Override locks |
| `admin_reset_question(p_team_id uuid, p_question_id uuid) returns void` | Clear attempts and failed state |
| `admin_rotate_join_code(p_code text) returns void` | Replace the bcrypt join-code hash |
| `admin_set_config(p_key text, p_value jsonb) returns void` | Update game config |

Content CRUD uses direct table access under admin RLS policies.

### Service role only

| Signature | Purpose |
|---|---|
| `validate_join_code(p_code text) returns boolean` | Compare with the bcrypt hash |
| `provision_team(p_user_id uuid, p_username citext, p_display_name text) returns void` | Create team row and unlock section 1 |

## 6. Server-side rules

### 6.1 Answer normalization

Applied identically in SQL and in the JS mock adapter:

1. Unicode NFKD, remove combining marks.
2. Lowercase.
3. Replace every non-alphanumeric character with a space.
4. Collapse whitespace and trim.

A match is exact equality with any normalized accepted answer. No fuzzy matching,
no numeric-word conversion. Aliases are the admin's tool for variants.

### 6.2 Attempt state machine

```
submit:
  require active question, unlocked section, visible question
  require progress.status = 'available'
  require no pending submission
  require attempts_used < max_attempts (when finite)
  attempts_used += 1

  auto:   match -> solved, award points
          no match and attempts exhausted -> failed
          no match -> available
  admin:  insert pending submission; input stays locked until review

review approve -> progress solved, award points
review reject  -> attempts exhausted ? failed : available
```

- Solved and failed questions are locked. `admin_reset_question` reopens only unsolved
  questions and rejects their pending submissions with a note.
- A question with children (S3 main) is submittable only when all children are solved.
- Section completion: every active main question in the section is solved. The next active
  section is inserted into `section_unlocks`. Pointing bonuses never gate completion.

### 6.3 Scoring

`progress.points_awarded` is set on solve (`questions.points`) and incremented on pointing
approval (`questions.pointing_bonus`). Team total is the sum, exposed by `team_scores`.

## 7. Row Level Security

| Table | Team policy | Admin policy |
|---|---|---|
| teams | select own row | select/update all |
| sections, questions, story_pages, media, accepted_answers, game_config | none | all |
| progress, submissions, section_unlocks | select own rows | select all |
| admin_actions | none | select |

Writes to progress, submissions and section_unlocks happen only through RPCs (no insert/update
policies for teams). Content and admin actions are written by admins or by RPC/triggers.
`is_admin()` reads `auth.jwt() -> 'app_metadata' ->> 'is_admin'`.

## 8. Storage

- Bucket `hth-media`, public read, no listing.
- Object paths use UUIDs: `questions/{question_id}/{uuid}.{ext}`, `story/{story_page_id}/{uuid}.{ext}`,
  `map/{uuid}.{ext}`.
- Insert/update/delete restricted to admins by a storage policy using `is_admin()`.
- Teams receive URLs only through `get_section_content`.

## 9. Realtime

Enabled on `section_unlocks`, `progress`, `submissions`, `teams`. Postgres changes respect RLS.

- Team app subscribes to its own rows (menu unlock state, review results).
- Admin app subscribes to all rows for the overview, feed and team progress.
- Everything else refetches on navigation.

## 10. Seed data

`supabase/seed.sql`:
- `game_config`: event name, join code `HTH2027` (bcrypt hash), registration open,
  placeholder map URL and dimensions.
- Three sections: S1 `open`, S2 and S3 `sequential`.
- S1: 3 questions (one pointing task), accepted answers, solution metadata.
- S2: 4 hops with story pages, one without an answer.
- S3: 3 main questions x 5 sub-questions with map coordinates tracing simple constellations.
- Sample accepted answers and points for every question.

`supabase/seed-demo.sql` (optional, staging only): two demo teams with documented credentials
and partial progress. Mock fixtures mirror the same content and demo teams for `VITE_USE_MOCKS=1`.

## 11. Edge Functions

| Function | Request | Response |
|---|---|---|
| `register-team` | `{ join_code, username, display_name, password }` | `{ session }` or generic error |
| `admin-login` | `{ access_key }` | `{ session }` or generic error |
| `admin-team-reset` | Admin JWT + `{ team_id, new_password?, revoke_sessions }` | `{ ok }` |

All return JSON, handle CORS for the Vercel origin, validate input, and never leak stack traces.
Failed key/code checks return the same message after a short delay.
