# register-team Edge Function (T04)

Team registration for HTH 2027. Creates the Supabase auth user, the `teams`
row and the section-1 unlock, signs the team in and returns the session. It runs
with the service role, so it is the only place registration writes happen; the
join code and the service-role key never reach the browser.

```
POST /functions/v1/register-team
Content-Type: application/json

{ "join_code": "HTH2027", "username": "andromeda", "display_name": "Team Andromeda", "password": "hunter2hunter2" }
```

Success `200`:

```json
{ "session": { "access_token": "...", "refresh_token": "...", "user": { "...": "..." } } }
```

The session object is exactly what `supabase.auth.signInWithPassword` returns,
so the client can restore it with `supabase.auth.setSession(session)`.

## Validation rules

| Field | Rule |
|---|---|
| `join_code` | Non-empty, max 128 chars, bcrypt-compared with `game_config.join_code_hash` |
| `username` | 3-32 chars, `[a-z0-9_-]`, trimmed and stored lowercase |
| `display_name` | 2-40 chars after trimming |
| `password` | At least 8 chars |

Registration is also refused when `game_config.registration_open` is not `true`.

## Errors

Wrong join code, duplicate username, bad username/password/display name, closed
registration, and any provisioning failure return the same response after a
short delay:

```json
{ "error": "Registration failed. Check your details and try again." }
```

The join code is never echoed. Stack traces and Supabase error messages stay in
the function logs. A failed registration deletes the just-created auth user, and
`teams` / `section_unlocks` cascade from `auth.users`, so nothing is left behind.

## Synthetic email

Supabase Auth is email/password under the hood, but teams never see or use an
email address. The function maps:

```
username "andromeda"  ->  email "andromeda@hth2027.example"
```

The domain is a reserved placeholder (`hth2027.example`); nothing is ever sent
there. Login on the client uses the same mapping with
`supabase.auth.signInWithPassword`. There is no recovery flow - the organizing
committee resets passwords from the admin app.

## Environment and secrets

Set in the Supabase project (`supabase secrets set ...`) or injected by the
Edge Runtime. Never commit real values.

| Variable | Required | Purpose |
|---|---|---|
| `SUPABASE_URL` | yes | Project URL (auto-provided by Supabase) |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Auth admin API + `validate_join_code` / `provision_team` (auto-provided) |
| `SUPABASE_ANON_KEY` (or `SUPABASE_PUBLISHABLE_KEY`) | yes | Sign-in client used to mint the returned session (auto-provided) |
| `ALLOWED_ORIGINS` | no | Comma-separated browser origins for CORS. Defaults to `http://localhost:5173,http://127.0.0.1:5173`. Production: the Vercel origin, e.g. `https://hth-2027.vercel.app` |

`supabase/config.toml` sets `verify_jwt = false` for this function: contestants
call it before they have a session. The function still requires the
`apikey`/anon key at the Supabase gateway like any client call.

## Deploy

```bash
supabase functions deploy register-team
supabase secrets set ALLOWED_ORIGINS="https://your-app.vercel.app"
```

`verify_jwt = false` is read from `supabase/config.toml`; with an older CLI pass
`--no-verify-jwt` explicitly.

## curl test script

Use the project URL and the **anon** key (never the service-role key):

```bash
export SUPABASE_URL="https://<project-ref>.supabase.co"
export SUPABASE_ANON_KEY="<anon key>"
export FN="$SUPABASE_URL/functions/v1/register-team"

# 1. Happy path: creates the user/team/unlock, returns a session.
curl -sS -i -X POST "$FN" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"join_code":"HTH2027","username":"test-andromeda","display_name":"Test Andromeda","password":"test-password-1"}'

# 2. Wrong join code: same generic error as a duplicate/bad password.
curl -sS -i -X POST "$FN" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"join_code":"WRONG","username":"test-cygnus","display_name":"Test Cygnus","password":"test-password-1"}'

# 3. Duplicate username (run after 1): same generic error.
curl -sS -i -X POST "$FN" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"join_code":"HTH2027","username":"test-andromeda","display_name":"Duplicate","password":"test-password-1"}'

# 4. Short password: same generic error.
curl -sS -i -X POST "$FN" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"join_code":"HTH2027","username":"test-lyra","display_name":"Test Lyra","password":"short"}'

# 5. Closed registration: set registration_open to false first, then expect the generic error.
```

After 2-5, verify nothing was created:

```sql
select count(*) from public.teams where username in ('test-cygnus', 'test-lyra');
-- 0
```

## Database functions used

Defined in `supabase_schema.sql` (T04), both `security definer` and executable
by `service_role` only (EXECUTE revoked from PUBLIC/anon/authenticated):

- `validate_join_code(p_code text) returns boolean` - bcrypt compare against
  `game_config.join_code_hash`.
- `provision_team(p_user_id uuid, p_username citext, p_display_name text)
  returns void` - inserts the `teams` row and the first active section unlock.

## Local run and tests

```bash
supabase functions serve register-team --env-file ./supabase/.env.local
```

Requires Deno (via the Supabase CLI) and a local Supabase stack. The SQL
functions are covered by the PGlite checks documented in the T04 report; this
function itself needs a real Supabase project to exercise the Auth admin API.
