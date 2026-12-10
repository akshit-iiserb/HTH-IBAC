# admin-team-reset Edge Function (T13)

Password and session reset for a team, called by the admin app. Verifies the
caller's JWT and `is_admin` claim, then uses the service-role Auth admin API.

```
POST /functions/v1/admin-team-reset
Authorization: Bearer <admin access token from admin-login>
Content-Type: application/json

{ "team_id": "<team uuid>", "new_password": "optional-new-password", "revoke_sessions": true }
```

| Field | Rule |
|---|---|
| `team_id` | UUID of a row in `public.teams` |
| `new_password` | Optional, string, at least 8 chars |
| `revoke_sessions` | Required boolean |

At least one of `new_password` / `revoke_sessions: true` must be requested.
Success `200`: `{ "ok": true }`.

## Errors

| Status | Body |
|---|---|
| 400 | `{ "error": "Invalid request." }` - bad body, short password, nothing to do |
| 401 | `{ "error": "Not authorized." }` - missing/invalid JWT or no `is_admin` claim |
| 404 | `{ "error": "Team not found." }` |
| 500 | `{ "error": "Reset failed. Try again." }` |

Stack traces and Supabase error messages stay in the function logs.

## Session revocation

GoTrue's global sign-out still authenticates as the *target* user:
`auth.admin.signOut(jwt, 'global')` needs one of the team's tokens, which the
admin app never has, and there is no admin endpoint to revoke by user id.
The function therefore ends the team's sessions with the service-role-only SQL
helper `public.revoke_team_sessions(p_team_id uuid)`, which deletes the team's
`auth.sessions` rows (refresh tokens cascade). Access tokens already issued
stay valid until they expire, exactly as with a normal sign-out. A password
change may also terminate sessions depending on the GoTrue version;
`revoke_sessions: true` makes it explicit and covers the revoke-only case.

Every successful call also writes a `team_reset` row to `admin_actions`
(admin id, target team, `password_reset` / `sessions_revoked` flags - never the
password or a token), so the action shows up in History.

## Environment and secrets

| Variable | Required | Purpose |
|---|---|---|
| `SUPABASE_URL` | yes | Project URL (auto-provided) |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Caller JWT verification, Auth admin API, `revoke_team_sessions` (auto-provided) |
| `ALLOWED_ORIGINS` | no | Comma-separated browser origins for CORS. Defaults to `http://localhost:5173,http://127.0.0.1:5173`. Production: the Vercel origin |

`supabase/config.toml` sets `verify_jwt = true` for this function. The function
verifies the JWT again with GoTrue (`getUser`), so a decoded-but-unverified
payload can never pass.

## Deploy

```bash
supabase functions deploy admin-team-reset
supabase secrets set ALLOWED_ORIGINS="https://your-app.vercel.app"
```

## curl test script

First get an admin token from `admin-login` (see its README):

```bash
export SUPABASE_URL="https://<project-ref>.supabase.co"
export SUPABASE_ANON_KEY="<anon key>"
export ADMIN_JWT="<access_token from admin-login>"
export TEAM_ID="<team uuid>"
export FN="$SUPABASE_URL/functions/v1/admin-team-reset"

# 1. Reset the password and revoke every session.
curl -sS -i -X POST "$FN" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $ADMIN_JWT" \
  -H "Content-Type: application/json" \
  -d "{\"team_id\":\"$TEAM_ID\",\"new_password\":\"new-password-1\",\"revoke_sessions\":true}"

# 2. Revoke sessions only (team keeps its password and must log in again).
curl -sS -i -X POST "$FN" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $ADMIN_JWT" \
  -H "Content-Type: application/json" \
  -d "{\"team_id\":\"$TEAM_ID\",\"revoke_sessions\":true}"

# 3. A team JWT is rejected: 401 Not authorized.
curl -sS -i -X POST "$FN" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer <team access token>" \
  -H "Content-Type: application/json" \
  -d "{\"team_id\":\"$TEAM_ID\",\"revoke_sessions\":true}"

# 4. Unknown team: 404.
curl -sS -i -X POST "$FN" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $ADMIN_JWT" \
  -H "Content-Type: application/json" \
  -d '{"team_id":"00000000-0000-4000-8000-000000000000","revoke_sessions":true}'

# 5. Short password: 400.
curl -sS -i -X POST "$FN" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $ADMIN_JWT" \
  -H "Content-Type: application/json" \
  -d "{\"team_id\":\"$TEAM_ID\",\"new_password\":\"short\",\"revoke_sessions\":false}"
```

After 2, the team's next refresh fails (`Invalid Refresh Token`); after 1, the
team signs in with the new password.

## Local run and tests

```bash
supabase functions serve admin-team-reset --env-file ./supabase/.env.local
```

Requires Deno (via the Supabase CLI) and a local Supabase stack with the
schema applied. `revoke_team_sessions` is covered by the PGlite check
documented in the T13 report; the Auth admin calls need a real Supabase
project.
