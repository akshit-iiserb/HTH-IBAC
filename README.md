# Hunting the Heavens 2027 (HTH 2027)

Web app for **Hunting the Heavens 2027**, a puzzle hunt run by IBAC (the
astronomy club of IISER Bhopal). Contestants play in teams; organizers run the
event from an admin app at `/admin`.

- Frontend: Vite + vanilla JavaScript (ES modules), statically hosted on Vercel.
- Backend: Supabase (Postgres, Auth, Storage, Realtime, Edge Functions).
- Specs: `specs/` (`SPEC.md`, `DATA_MODEL.md`, `ACCEPTANCE.md` are authoritative).
- Database layer: `supabase_schema.sql`, `supabase/seed.sql`, and the
  apply/verify guide in `supabase/README.md`. Read that file before touching
  the database - it documents every table, RPC, RLS policy and verification
  query.

No Supabase or Vercel project exists yet; this README is the provisioning
runbook. Everything marked **live check** needs the real projects (see the
operator checklist at the end).

## Local development

```bash
npm install
npm test          # unit/integration tests (Vitest)
npm run build     # production build -> dist/
npm run preview   # serve the production build locally
```

### Mock mode (no backend needed)

```bash
VITE_USE_MOCKS=1 npm run dev
```

Runs entirely against the in-memory mock adapter
(`src/lib/api/mock/`) with zero Supabase env vars. Demo logins:

| Role | Credential |
|---|---|
| Team | `demo-andromeda` / `demo-password-1` (also `demo-cassiopeia` / `demo-password-2`) |
| Register | join code `HTH2027` |
| Admin (`/admin`) | access key `demo-admin-key` (shown as a hint on the mock login screen) |

These demo values exist **only** in the mock adapter and tests. The mock
adapter is code-split behind a dynamic import in `src/lib/api/index.js`, so a
production build with mocks off contains none of it (verified in T23, see
“Bundle hygiene” below). Never deploy with `VITE_USE_MOCKS=1`.

### Supabase mode

Copy `.env.example` to `.env` and fill in the two public values from the
Supabase dashboard (Settings → API): `VITE_SUPABASE_URL` and
`VITE_SUPABASE_ANON_KEY`, with `VITE_USE_MOCKS=0`. The anon key is public by
design - every table denies it via RLS (see `supabase/README.md` §2). It is
read in exactly one place: `src/lib/supabase.js`. Vite env vars are baked in
at build time, so changing them requires a redeploy.

## Deployment

Runtime permissions and data flow:

```
Browser ── anon key + user JWT ──► Supabase (PostgREST RPCs, Auth, Realtime, Storage)
Browser ── join code / admin key ─► Edge Functions ── service-role key ─► Supabase
        register-team               (validate code, create user+team)
        admin-login                 (constant-time key check, admin session)
        admin-team-reset            (admin-only password/session reset)
```

Attempts, locking, unlocking, scoring and answer checking are enforced
server-side (SQL RPCs); accepted answers never reach the client. The browser
only ever writes through RPCs.

### 1. Provision Supabase

1. Create a project (suggested name `hth-2027`) in a region close to the
   venue. Wait until it is healthy.
2. Dashboard → Settings → API: note the **Project URL** and the **anon key**
   (public, goes to Vercel) and the **service_role key** (secret, goes only
   to Edge Functions - never to Vercel, never to git).
3. Dashboard → Database → Connection string: note the connection string for
   the apply/backup commands below. Keep it secret (it contains the DB
   password).

### 2. Apply schema and seed (in this order)

`supabase_schema.sql` is the source of truth and is **not** packaged as a
CLI migration, so apply it explicitly, then the seed:

```bash
psql "$SUPABASE_DB_URL" -f supabase_schema.sql
psql "$SUPABASE_DB_URL" -f supabase/seed.sql
```

or paste both files into the Supabase SQL editor in the same order. Notes:

- The schema creates plain `CREATE TABLE`s (no `IF NOT EXISTS`), so it
  applies once to a fresh database. Re-running it on a populated database
  fails - see “Data reset” below.
- `seed.sql` is idempotent (fixed UUIDs, `ON CONFLICT DO NOTHING`) and
  installs the placeholder 3-section content plus the development join code
  `HTH2027` (stored only as a bcrypt hash). **Rotate the join code before
  the event** (admin Settings screen, or `admin_rotate_join_code`).
- `supabase/seed-demo.sql` is **staging/dev only**: it seeds partial progress
  for the two demo teams, but only after those teams have registered through
  the app. **Never run it in production.**

Verify with the queries in `supabase/README.md` (§1 structure, §2 anon
denial, §3 views, §4 seed contents).

### 3. Edge Functions and their secrets

```bash
supabase link --project-ref <project-ref>
supabase functions deploy register-team admin-login admin-team-reset
```

`supabase/config.toml` already sets `verify_jwt = false` for
`register-team` and `admin-login` (callers are signed out; both functions
validate the code/key themselves) and `true` for `admin-team-reset`.

Secrets - where each one lives:

| Secret | Set where | Notes |
|---|---|---|
| `ADMIN_ACCESS_KEY` | `supabase secrets set` | Committee access key, **16+ chars**, high entropy. Only `admin-login` reads it. |
| `ADMIN_EMAIL` | `supabase secrets set` | Hidden admin auth user email, e.g. `admin@hth2027.example`. |
| `ADMIN_PASSWORD` | `supabase secrets set` | Password for that hidden user; strong, stored only here. `admin-login` refreshes the user from these secrets on each sign-in. |
| `ALLOWED_ORIGINS` | `supabase secrets set` | Comma-separated CORS origins for the functions, e.g. `https://<your-vercel-domain>` (add localhost origins only for local testing). Defaults to localhost if unset. |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | **auto-provided by Supabase** to every Edge Function | Do not set these by hand on the hosted project. For local `supabase functions serve`, put them in `supabase/.env.local` (git-ignored). |

Per-function curl smoke scripts are in
`supabase/functions/register-team/README.md`, `…/admin-login/README.md` and
`…/admin-team-reset/README.md`. Run them after deploying (live check).

### 4. Provision Vercel

1. Import this repository. Framework preset **Vite** (build command
   `npm run build`, output `dist/`). `vercel.json` carries the SPA rewrite
   (all paths → `index.html`; static files in `dist/` and `public/` are
   served first, so direct URLs like `/admin/teams/<id>` load the app) and
   baseline response headers.
2. Environment variables - **only these three public ones**:

   | Variable | Value |
   |---|---|
   | `VITE_SUPABASE_URL` | Project URL from step 1 |
   | `VITE_SUPABASE_ANON_KEY` | anon (publishable) key from step 1 |
   | `VITE_USE_MOCKS` | `0` (must never be `1` in production) |

   Nothing else. In particular the service-role key and `ADMIN_ACCESS_KEY`
   never go to Vercel - they exist only as Supabase Edge Function secrets.
3. Deploy, then **live check** a direct URL (e.g. open
   `https://<domain>/admin` in a fresh tab - it must load the app, not 404).

Headers in `vercel.json`: `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, and
`Permissions-Policy: camera=(), microphone=(), geolocation=()` (the app uses
none of those APIs). Hashed assets under `/assets/` get Vercel's default
immutable caching.

**CSP is deliberately deferred** (also a T24 residual risk): a strict
`Content-Security-Policy` needs the live Supabase origin, the inline theme
script hash in `index.html`, Storage image origins and Realtime websockets
all enumerated and tested, and an untested CSP can silently break the app.
Add it (starting from `Content-Security-Policy-Report-Only`) only after T24
rehearsal against the live projects; do not ship an untested enforcing CSP.

### 5. Post-deploy verification

- **Bundle hygiene** (must be clean on every production build):

  ```bash
  npm run build   # with VITE_USE_MOCKS unset or 0
  grep -r -i 'demo-password\|demo-admin-key\|demo-andromeda\|HTH2027' dist/    # expect: only the `hth2027.example` synthetic-email domain (case-insensitive HTH2027); use exact-case 'HTH2027' for zero matches
  grep -r 'betelgeuse\|bellatrix\|parallax\|alnilam' dist/                    # expect: no matches (mock accepted answers)
  grep -r 'eyJ[A-Za-z0-9_-]*\.eyJ\|sb_secret' dist/                           # expect: no matches (JWT/service keys)
  ```

  T23 baseline before the fix: all of the demo/answer strings were present
  in `dist/assets/index-*.js`. After the fix the mock adapter is a separate
  chunk that production builds drop entirely (zero demo/answer/JWT hits;
  the first grep's sole hit is the public `hth2027.example` synthetic-email
  domain constant — an acknowledged false positive, not the join code — and
  the `OBSERVATORY` text in `dist/map-placeholder.svg` is a public campus-map
  label, not an answer).
- **Anon RLS audit**: run the §1–§3 queries in `supabase/README.md` in the
  SQL editor - zero anon privileges/rows on every table and view, RLS on,
  views `security_invoker`. This is ACCEPTANCE 6D item 1 against the live
  project.
- **Edge Function curl scripts** (see §3 pointers): wrong join code/key →
  generic error and nothing created; right key → session, key not echoed.
- **Manual scripts A–D** (`specs/ACCEPTANCE.md` §6) during T24 rehearsal.

#### Local security proofs (no live project needed)

The SQL layer is verified with PGlite harnesses (Postgres in WASM with a
stubbed Supabase `auth`/`storage` schema). They live outside this repo as
local tooling in `/tmp/opencode/pgtest/` (`apply-sql.mjs`, `t04-check.mjs`,
`t06-check.mjs`, `t08-check.mjs`, `t11-check.mjs`, `t13-check.mjs`,
`t18-check.mjs`) and are re-runnable against the current schema/seed:

```bash
cd /tmp/opencode/pgtest   # provides @electric-sql/pglite (pgcrypto, citext)
node apply-sql.mjs  <repo>/supabase_schema.sql <repo>/supabase/seed.sql
node t04-check.mjs  <repo>/supabase_schema.sql <repo>/supabase/seed.sql
node t06-check.mjs  <repo>/supabase_schema.sql <repo>/supabase/seed.sql
node t08-check.mjs  <repo>/supabase_schema.sql <repo>/supabase/seed.sql
node t11-check.mjs  <repo>/supabase_schema.sql <repo>/supabase/seed.sql
node t13-check.mjs  <repo>/supabase_schema.sql <repo>/supabase/seed.sql
node t18-check.mjs  <repo>/supabase_schema.sql <repo>/supabase/seed.sql
```

T23 re-run results (2026-12-10): apply-sql 34/34, T04 registration 28/28,
T06 read model 117/117, T08 answer engine 144/144, T11 realtime 47/47,
T13 admin 94/94, T18 content/storage 115/115 - all passing, including anon
denial on every table/view and no accepted-answer leakage in read/realtime
payloads. (One t06 harness assertion was updated for RF10's seed change of
`map_image_url` from a placehold.co URL to the local
`/map-placeholder.svg`; the harness is local tooling, the repo seed is
unchanged.) What PGlite cannot prove - live Auth behaviour, Storage uploads,
Realtime transport, dashboard-created default policies - is listed under
“Residual risks” and must be checked on the real project in T24.

ACCEPTANCE §6D (security script) status after T23:

| Item | Status |
|---|---|
| Anon key cannot read `questions`, `accepted_answers`, `game_config`, another team's `progress` | Proven on PGlite (apply-sql, t04/t06/t08/t11/t13/t18 anon checks); re-verify live with `supabase/README.md` §2 |
| `submit_answer` on locked/exhausted raises no points | Proven on PGlite (t08: locked/failed state machine) |
| Admin RPC with a team session denied | Proven on PGlite (t13: `require_admin()` on all five RPCs); Edge Function JWT path needs live check |
| No service/admin key or accepted answer in `dist/` | Proven locally (bundle grep above, this ticket) |
| No real secrets in the repo | Proven locally: no JWT-shaped values or `sb_secret` values in tracked files (`sb_secret` appears only as grep-pattern text in this README); only `.env.example` (3 public vars) is tracked; demo credentials exist only in mock fixtures/tests, this README's tables, and the staging-only `seed-demo.sql` (never in production code paths or the prod bundle) |

### 6. Key rotation

- **Join code**: admin app → Settings → rotate (calls
  `admin_rotate_join_code`; the old code stops working immediately, the new
  one is never displayed). Do this before the event and whenever the printed
  code may have leaked.
- **`ADMIN_ACCESS_KEY`**: `supabase secrets set ADMIN_ACCESS_KEY="<new 16+
  char key>"`. Existing admin sessions stay valid until their tokens expire
  (hours); no redeploy needed. Share the new key through the committee's
  private channel only.
- **`ADMIN_PASSWORD` / `ADMIN_EMAIL`**: rotate the same way via
  `supabase secrets set`; `admin-login` reconciles the hidden admin user on
  next sign-in.
- **Anon key**: rotating it in the dashboard invalidates the old one -
  update `VITE_SUPABASE_ANON_KEY` in Vercel and redeploy (build-time var).
- **Service-role key**: rotating it in the dashboard is the nuclear option.
  Supabase auto-provides the new value to Edge Functions, but verify
  immediately afterwards with the `register-team` curl script (§3) before
  assuming functions picked it up. Never paste it into Vercel, chat, or git.
- **DB password**: rotate via dashboard if the connection string may have
  leaked; update anywhere `SUPABASE_DB_URL` is stored (operator machines
  only - it is never an app env var).

### 7. Backup, restore, and data reset

Backup (before the event, and nightly during it):

```bash
pg_dump "$SUPABASE_DB_URL" -Fc -f hth-backup-$(date +%F).dump
```

- Also export the `hth-media` Storage bucket (database dumps do not contain
  file bytes): Supabase CLI `supabase storage cp` / dashboard download.
- On paid plans the dashboard also offers scheduled backups/PITR - check
  what the project plan includes and set a restore point before event day.
- Store backups outside the repo; never commit them.

Restore into a fresh project: create the project, apply schema + seed
(§2), `pg_restore --clean --if-exists -d "$SUPABASE_DB_URL" hth-backup-….dump`,
re-upload the bucket, re-deploy functions with the same secrets, redeploy
Vercel with the new URL/anon key.

Data reset / reseed (destructive - back up first, and prefer a fresh staging
project for rehearsals such as T24):

1. `pg_dump` a backup (above) and confirm it exists.
2. Content-only reseed (keep teams/progress): deactivate unwanted content in
   the admin editor instead of deleting rows - progress is preserved by
   design. Re-running `seed.sql` only re-inserts missing placeholder rows
   (`ON CONFLICT DO NOTHING`); it does not reset progress.
3. Full reset (restart the event from zero): there is no safe one-liner -
   drop and recreate the `public` schema in the SQL editor, re-apply
   `supabase_schema.sql` + `supabase/seed.sql`, delete the old Auth users
   (Auth dashboard → Users, or the Auth admin API; dropping `public` alone
   leaves orphaned auth users whose usernames then collide on
   re-registration), empty the `hth-media` bucket, rotate the join code,
   and re-run the §5 verification queries. This destroys all team progress
   and history - only do it before the event or with explicit organizer
   sign-off.
4. Local-only reset: `supabase db reset` resets the **local** stack and
   applies `supabase/seed.sql`; it does not touch the hosted project.

### Residual risks (for T24)

- **Not yet proven against live Supabase/Vercel**: Edge Function execution
  (Auth admin API, CORS with the real Vercel origin), Storage upload/public
  URL behaviour, Realtime delivery to a second browser, any dashboard-default
  `storage.objects` policies beyond the four this schema creates (inspect
  `pg_policies` per `supabase/README.md` §11), and Vercel direct-URL serving.
- **No CSP yet** - deferred per §4; add Report-Only first during T24.
- The seeded placeholder content and join code `HTH2027` ship in the repo;
  replace content via the admin editor and rotate the join code before the
  event. Demo teams (`seed-demo.sql`, mock mode) must never reach production.
- Access tokens already issued stay valid until expiry after a
  password/session reset (standard Supabase behaviour, documented in
  `supabase/README.md` §10) - reset is revocation of refresh, not instant
  kill of a live access token.

## Operator checklist (provisioning sign-off)

- [ ] Supabase project created; URL + anon key noted; service-role key and DB
      connection string stored somewhere private (not git, not Vercel).
- [ ] `supabase_schema.sql` applied, then `supabase/seed.sql` applied.
- [ ] `supabase/README.md` §1–§4 verification queries pass (RLS on, zero anon
      rows/privileges, seed counts, bcrypt join code).
- [ ] Edge Functions deployed: `register-team`, `admin-login`,
      `admin-team-reset`.
- [ ] Secrets set: `ADMIN_ACCESS_KEY` (16+ chars), `ADMIN_EMAIL`,
      `ADMIN_PASSWORD`, `ALLOWED_ORIGINS=https://<vercel-domain>`.
      (`SUPABASE_*` left auto-provided.)
- [ ] Curl smoke scripts pass for all three functions (happy path + wrong
      code/key generic errors, key never echoed).
- [ ] Vercel project imported; env vars are exactly `VITE_SUPABASE_URL`,
      `VITE_SUPABASE_ANON_KEY`, `VITE_USE_MOCKS=0`; first deploy succeeds.
- [ ] Direct URL check: `https://<domain>/admin` and a deep link load the app.
- [ ] Production bundle grep (§5) is clean.
- [ ] Real content entered via the admin editor; placeholder seed content
      deactivated/removed as needed; join code rotated from `HTH2027`.
- [ ] Pre-event backup taken (`pg_dump`) and bucket exported; restore path
      understood.
- [ ] Demo seed **not** run (`seed-demo.sql` absent from prod history);
      mock mode never enabled in production env.
- [ ] T24 rehearsal (ACCEPTANCE scripts A–D) scheduled against the live
      projects, including the live 6D anon/admin checks and CSP Report-Only
      evaluation.
