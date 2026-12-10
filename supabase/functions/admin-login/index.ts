// =============================================================================
// HTH 2027 - admin-login Edge Function (T13)
// =============================================================================
// POST { access_key } -> { session }
//
// 1. Compare the submitted key with ADMIN_ACCESS_KEY in constant time
//    (SHA-256 digests, byte-by-byte XOR, no early exit).
// 2. Ensure the hidden admin auth user exists (ADMIN_EMAIL, ADMIN_PASSWORD,
//    app_metadata { is_admin: true }), creating or updating it with the
//    service role.
// 3. Sign in and return the session; the client restores it with setSession().
//
// The access key is never returned, echoed or logged. A wrong key and any
// server-side failure share one generic response after a short delay.
//
// Deploy with verify_jwt = false (see supabase/config.toml): the caller is not
// signed in yet.
// =============================================================================

import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'

const GENERIC_ERROR = 'Admin sign-in failed. Check your access key and try again.'
const INVALID_REQUEST = 'Invalid request.'

// The configured key must be long enough to be worth keeping secret.
const MIN_KEY_LENGTH = 16

// Same ballpark latency for every failure, so a wrong key cannot be told
// apart from a misconfigured deployment.
const MIN_DELAY_MS = 350
const MAX_EXTRA_DELAY_MS = 150

const DEFAULT_ALLOWED_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173'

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

  // Only echo an origin we trust; anything else gets no CORS header and the
  // browser blocks the response.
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
      // A session is in the body on success.
      'Cache-Control': 'no-store',
    },
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function genericFailure(origin: string | null): Promise<Response> {
  await sleep(MIN_DELAY_MS + Math.floor(Math.random() * MAX_EXTRA_DELAY_MS))
  return jsonResponse({ error: GENERIC_ERROR }, 401, origin)
}

const encoder = new TextEncoder()

async function sha256(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return new Uint8Array(digest)
}

// Constant-time comparison: both inputs are hashed to a fixed 32 bytes first,
// so the loop length never depends on the submitted key, and every byte is
// always visited (no early return).
async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [digestA, digestB] = await Promise.all([sha256(a), sha256(b)])

  let difference = 0
  for (let i = 0; i < digestA.length; i += 1) {
    difference |= digestA[i] ^ digestB[i]
  }

  return difference === 0
}

// -----------------------------------------------------------------------------
// Admin auth user
// -----------------------------------------------------------------------------

interface AdminUser {
  id: string
  email?: string
  app_metadata?: Record<string, unknown>
}

const USERS_PER_PAGE = 200
const MAX_USER_PAGES = 100

async function findUserByEmail(
  service: SupabaseClient,
  email: string,
): Promise<AdminUser | null> {
  const wanted = email.trim().toLowerCase()

  for (let page = 1; page <= MAX_USER_PAGES; page += 1) {
    const { data, error } = await service.auth.admin.listUsers({
      page,
      perPage: USERS_PER_PAGE,
    })

    if (error) throw new Error(`listUsers failed: ${error.message}`)

    const users = (data?.users ?? []) as AdminUser[]
    const match = users.find((user) => user.email?.toLowerCase() === wanted)
    if (match) return match
    if (users.length < USERS_PER_PAGE) return null
  }

  return null
}

// Make sure the hidden admin user exists with the configured password and the
// is_admin claim that is_admin() reads from the JWT.
async function ensureAdminUser(
  service: SupabaseClient,
  email: string,
  password: string,
): Promise<void> {
  const existing = await findUserByEmail(service, email)

  if (existing) {
    const appMetadata = { ...(existing.app_metadata ?? {}), is_admin: true }
    const { error } = await service.auth.admin.updateUserById(existing.id, {
      password,
      app_metadata: appMetadata,
      email_confirm: true,
    })
    if (error) throw new Error(`admin user update failed: ${error.message}`)
    return
  }

  const { error } = await service.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { is_admin: true },
  })

  if (!error) return

  // A concurrent first login may have created it between the lookup and now.
  const raced = await findUserByEmail(service, email)
  if (!raced) throw new Error(`admin user creation failed: ${error.message}`)

  const appMetadata = { ...(raced.app_metadata ?? {}), is_admin: true }
  const { error: updateError } = await service.auth.admin.updateUserById(raced.id, {
    password,
    app_metadata: appMetadata,
    email_confirm: true,
  })
  if (updateError) throw new Error(`admin user update failed: ${updateError.message}`)
}

// -----------------------------------------------------------------------------
// Input
// -----------------------------------------------------------------------------

function parseAccessKey(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null

  const record = body as Record<string, unknown>
  if (typeof record.access_key !== 'string') return null

  // Exact comparison, no trimming: a copied key with stray whitespace must
  // fail rather than silently match.
  return record.access_key.length > 0 ? record.access_key : null
}

// -----------------------------------------------------------------------------
// Login
// -----------------------------------------------------------------------------

async function handleLogin(req: Request, origin: string | null): Promise<Response> {
  const expectedKey = Deno.env.get('ADMIN_ACCESS_KEY')
  const adminEmail = Deno.env.get('ADMIN_EMAIL')
  const adminPassword = Deno.env.get('ADMIN_PASSWORD')
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY')

  if (
    !expectedKey || expectedKey.length < MIN_KEY_LENGTH ||
    !adminEmail || !adminPassword ||
    !supabaseUrl || !serviceRoleKey || !anonKey
  ) {
    console.error(
      `admin-login: missing or invalid secrets (ADMIN_ACCESS_KEY must be ${MIN_KEY_LENGTH}+ chars)`,
    )
    return jsonResponse({ error: GENERIC_ERROR }, 500, origin)
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return jsonResponse({ error: INVALID_REQUEST }, 400, origin)
  }

  const submittedKey = parseAccessKey(body)
  if (submittedKey === null) return jsonResponse({ error: INVALID_REQUEST }, 400, origin)

  if (!(await constantTimeEqual(submittedKey, expectedKey))) {
    return genericFailure(origin)
  }

  const service = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  try {
    await ensureAdminUser(service, adminEmail, adminPassword)
  } catch (error) {
    console.error(
      `admin-login: admin user setup failed: ${error instanceof Error ? error.message : String(error)}`,
    )
    return genericFailure(origin)
  }

  // Sign in with the anon key, never the service role, so the returned JWT is
  // an ordinary authenticated session carrying the is_admin claim.
  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })

  const { data, error } = await authClient.auth.signInWithPassword({
    email: adminEmail,
    password: adminPassword,
  })

  if (error || !data.session) {
    console.error(`admin-login: sign-in failed: ${error?.message ?? 'no session returned'}`)
    return genericFailure(origin)
  }

  return jsonResponse({ session: data.session }, 200, origin)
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
    return await handleLogin(req, origin)
  } catch (error) {
    // Logs stay server-side; the client never sees a stack trace.
    console.error(
      `admin-login: unhandled error: ${error instanceof Error ? error.message : String(error)}`,
    )
    return jsonResponse({ error: GENERIC_ERROR }, 500, origin)
  }
})
