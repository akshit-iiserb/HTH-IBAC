# admin-login Edge Function (T13)

Admin sign-in for HTH 2027. Compares the committee access key in constant
time, makes sure the hidden admin auth user exists, signs it in and returns
the session. The access key never reaches the browser bundle and is never
returned by this function.

```
POST /functions/v1/admin-login
Content-Type: application/json

{ "access_key": "<committee key, 16+ chars>" }
```

Success `200`:

```json
{ "session": { "access_token": "...", "refresh_token": "...", "user": { "...": "..." } } }
```

The session object is exactly what `supabase.auth.signInWithPassword` returns,
so the client can restore it with `supabase.auth.setSession(session)`. The
access token carries `app_metadata.is_admin = true`, which `public.is_admin()`
reads for the admin RLS policies and the admin RPCs.

## How it works

1. `ADMIN_ACCESS_KEY` is compared with the submitted key in constant time:
   both values are SHA-256 hashed and the 32 digests are compared byte by byte
   with XOR accumulation (no early exit, no length-dependent loop).
2. The hidden auth user (`ADMIN_EMAIL`) is looked up with the service role.
   It is created if missing, otherwise its password and
   `app_metadata: { is_admin: true }` are refreshed from the secrets. The
   `admin-login` function is the only way to sign in as this user.
3. `signInWithPassword` (anon key) mints the session.

The admin user has no `teams` row. Contestant RPCs that call
`current_team_id()` therefore reject it ("no team for this session"); admin
RPCs use `require_admin()` instead.

## Errors

A wrong key and any server-side failure return the same generic response after
a short delay (350-500 ms):

```json
{ "error": "Admin sign-in failed. Check your access key and try again." }
```

A malformed body returns `{ "error": "Invalid request." }` (400). Stack traces
and Supabase error messages stay in the function logs. The submitted key is
never echoed.

## Environment and secrets

Set in the Supabase project (`supabase secrets set ...`). Never commit values.

| Variable | Required | Purpose |
|---|---|---|
| `ADMIN_ACCESS_KEY` | yes | Shared committee key, 16+ chars. Rotated between events |
| `ADMIN_EMAIL` | yes | Hidden admin auth user email (e.g. `admin@hth2027.example`) |
| `ADMIN_PASSWORD` | yes | Hidden admin auth user password |
| `SUPABASE_URL` | yes | Project URL (auto-provided) |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Admin user creation/update (auto-provided) |
| `SUPABASE_ANON_KEY` (or `SUPABASE_PUBLISHABLE_KEY`) | yes | Sign-in client that mints the returned session (auto-provided) |
| `ALLOWED_ORIGINS` | no | Comma-separated browser origins for CORS. Defaults to `http://localhost:5173,http://127.0.0.1:5173`. Production: the Vercel origin |

`supabase/config.toml` sets `verify_jwt = false` for this function: the admin
is not signed in yet. The Supabase gateway still expects the `apikey` header
like any client call.

## Deploy

```bash
supabase functions deploy admin-login
supabase secrets set ADMIN_ACCESS_KEY="..." ADMIN_EMAIL="admin@hth2027.example" ADMIN_PASSWORD="..." \
  ALLOWED_ORIGINS="https://your-app.vercel.app"
```

`verify_jwt = false` is read from `supabase/config.toml`; with an older CLI
pass `--no-verify-jwt` explicitly.

## curl test script

Use the project URL and the **anon** key (never the service-role key):

```bash
export SUPABASE_URL="https://<project-ref>.supabase.co"
export SUPABASE_ANON_KEY="<anon key>"
export FN="$SUPABASE_URL/functions/v1/admin-login"

# 1. Happy path: returns { session }.
curl -sS -i -X POST "$FN" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"access_key":"<the 16+ char key>"}'

# 2. Wrong key: same generic error after a short delay.
curl -sS -i -X POST "$FN" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"access_key":"definitely-not-the-key"}'

# 3. Missing key: 400 Invalid request.
curl -sS -i -X POST "$FN" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{}'

# 4. The key must never appear in a response (expect no output).
curl -sS -X POST "$FN" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"access_key":"<the 16+ char key>"}' | grep -F "<the 16+ char key>" || echo "key not echoed"
```

The returned `access_token` is the input for the `admin-team-reset` curl
script and for the admin RPCs.

## Local run and tests

```bash
supabase functions serve admin-login --env-file ./supabase/.env.local
```

Requires Deno (via the Supabase CLI) and a local Supabase stack with the
schema applied. The SQL it depends on (`is_admin`, the admin RPCs) is covered
by the PGlite check documented in the T13 report; this function itself needs a
real Supabase project to exercise the Auth admin API.
