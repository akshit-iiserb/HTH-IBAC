// =============================================================================
// HTH 2027 - admin-team-reset Edge Function (T13)
// =============================================================================
// POST { team_id, new_password?, revoke_sessions } with the admin's JWT
//   -> { ok: true }
//
// Verifies the caller's JWT and is_admin claim before touching anything, then
// uses the service-role Auth admin API to set the team's password and/or end
// its sessions. The admin JWT is checked against GoTrue (getUser), never
// trusted from a decoded payload.
//
// Session revocation: GoTrue's global sign-out still authenticates as the
// target user (auth.admin.signOut(jwt, 'global') needs one of the team's
// tokens, which the admin app never has), and there is no admin endpoint to
// revoke by user id. The function therefore deletes the team's auth sessions
// through the service-role-only SQL helper revoke_team_sessions(uuid); refresh
// tokens cascade. Access tokens already issued stay valid until they expire,
// exactly as with a normal sign-out.
//
// Deploy with verify_jwt = true (see supabase/config.toml).
// =============================================================================

import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'

const INVALID_REQUEST = 'Invalid request.'
const NOT_AUTHORIZED = 'Not authorized.'
const TEAM_NOT_FOUND = 'Team not found.'
const RESET_FAILED = 'Reset failed. Try again.'

const MIN_PASSWORD_LENGTH = 8
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const DEFAULT_ALLOWED_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173'

interface ResetInput {
  teamId: string
  newPassword: string | null
  revokeSessions: boolean
}

interface AdminUser {
  id: string
  app_metadata?: Record<string, unknown>
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

function allowedOrigins(): string[] {
  return (Deno.env.get('ALLOWED_ORIGINS') ?? DEFAULT_ALLOWED_ORIGINS)
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
}

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }

  if (origin && allowedOrigins().includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin
  }

  return headers
}

function jsonResponse(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(origin),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

// -----------------------------------------------------------------------------
// Input
// -----------------------------------------------------------------------------

function parseReset(body: unknown): ResetInput | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null

  const record = body as Record<string, unknown>

  if (typeof record.team_id !== 'string' || !UUID_PATTERN.test(record.team_id)) return null
  if (typeof record.revoke_sessions !== 'boolean') return null

  let newPassword: string | null = null
  if (record.new_password !== undefined) {
    if (typeof record.new_password !== 'string') return null
    if (record.new_password.length < MIN_PASSWORD_LENGTH) return null
    newPassword = record.new_password
  }

  // A call that neither sets a password nor revokes sessions would be a
  // silent no-op; reject it so the UI cannot claim success for nothing.
  if (newPassword === null && !record.revoke_sessions) return null

  return {
    teamId: record.team_id.toLowerCase(),
    newPassword,
    revokeSessions: record.revoke_sessions,
  }
}

// -----------------------------------------------------------------------------
// Caller verification
// -----------------------------------------------------------------------------

function bearerToken(req: Request): string | null {
  const header = req.headers.get('authorization') ?? req.headers.get('Authorization')
  if (!header) return null

  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  return match ? match[1].trim() : null
}

async function requireAdmin(
  req: Request,
  service: SupabaseClient,
): Promise<AdminUser | null> {
  const token = bearerToken(req)
  if (!token) return null

  // GoTrue validates the signature and expiry; a forged or stale JWT fails.
  const { data, error } = await service.auth.getUser(token)
  if (error || !data.user) return null

  const user = data.user as AdminUser
  if (user.app_metadata?.is_admin !== true) return null

  return user
}

// -----------------------------------------------------------------------------
// Reset
// -----------------------------------------------------------------------------

async function handleReset(req: Request, origin: string | null): Promise<Response> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

  if (!supabaseUrl || !serviceRoleKey) {
    console.error('admin-team-reset: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required')
    return jsonResponse({ error: RESET_FAILED }, 500, origin)
  }

  const service = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const admin = await requireAdmin(req, service)
  if (!admin) return jsonResponse({ error: NOT_AUTHORIZED }, 401, origin)

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return jsonResponse({ error: INVALID_REQUEST }, 400, origin)
  }

  const input = parseReset(body)
  if (!input) return jsonResponse({ error: INVALID_REQUEST }, 400, origin)

  const { data: team, error: teamError } = await service
    .from('teams')
    .select('id')
    .eq('id', input.teamId)
    .maybeSingle()

  if (teamError) {
    console.error(`admin-team-reset: team lookup failed: ${teamError.message}`)
    return jsonResponse({ error: RESET_FAILED }, 500, origin)
  }

  if (!team) return jsonResponse({ error: TEAM_NOT_FOUND }, 404, origin)

  try {
    if (input.newPassword !== null) {
      const { error } = await service.auth.admin.updateUserById(input.teamId, {
        password: input.newPassword,
      })
      if (error) throw new Error(`password update failed: ${error.message}`)
    }

    if (input.revokeSessions) {
      const { error } = await service.rpc('revoke_team_sessions', {
        p_team_id: input.teamId,
      })
      if (error) throw new Error(`session revoke failed: ${error.message}`)
    }
  } catch (error) {
    console.error(
      `admin-team-reset: ${error instanceof Error ? error.message : String(error)}`,
    )
    return jsonResponse({ error: RESET_FAILED }, 500, origin)
  }

  // History entry for T17. Never store the password or any token.
  const { error: auditError } = await service.from('admin_actions').insert({
    admin_id: admin.id,
    action: 'team_reset',
    target_type: 'team',
    target_id: input.teamId,
    details: {
      password_reset: input.newPassword !== null,
      sessions_revoked: input.revokeSessions,
    },
  })

  if (auditError) {
    console.error(`admin-team-reset: audit insert failed: ${auditError.message}`)
    return jsonResponse({ error: RESET_FAILED }, 500, origin)
  }

  return jsonResponse({ ok: true }, 200, origin)
}

// -----------------------------------------------------------------------------
// Entry point
// -----------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  const origin = req.headers.get('origin')

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) })
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405, origin)
  }

  try {
    return await handleReset(req, origin)
  } catch (error) {
    // Logs stay server-side; the client never sees a stack trace.
    console.error(
      `admin-team-reset: unhandled error: ${error instanceof Error ? error.message : String(error)}`,
    )
    return jsonResponse({ error: RESET_FAILED }, 500, origin)
  }
})
