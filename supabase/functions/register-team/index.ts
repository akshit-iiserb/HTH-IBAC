// =============================================================================
// HTH 2027 - register-team Edge Function (T04)
// =============================================================================
// POST { join_code, username, display_name, password } -> { session }
//
// Runs with the service role because creating auth users and provisioning a
// team must never happen from the browser. The join code is bcrypt-compared in
// SQL; it is never returned, echoed or logged.
//
// Failure rule: wrong code, duplicate username, bad password, closed
// registration and provisioning errors all return the same generic message
// after a short delay, and leave no auth user, team or unlock behind.
//
// Deploy with verify_jwt = false (see supabase/config.toml): the caller is not
// signed in yet.
// =============================================================================

import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'

const SYNTHETIC_EMAIL_DOMAIN = 'hth2027.example'

const GENERIC_ERROR = 'Registration failed. Check your details and try again.'
const INVALID_REQUEST = 'Invalid request.'

// Same ballpark latency for every credential failure, so a wrong join code
// cannot be told apart from a duplicate username or a closed registration.
const MIN_DELAY_MS = 350
const MAX_EXTRA_DELAY_MS = 150

const DEFAULT_ALLOWED_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173'

const USERNAME_PATTERN = /^[a-z0-9_-]{3,32}$/

interface RegistrationInput {
  joinCode: string
  username: string
  displayName: string
  password: string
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
  return jsonResponse({ error: GENERIC_ERROR }, 400, origin)
}

// Never let cleanup hide the original failure.
async function deleteAuthUser(service: SupabaseClient, userId: string): Promise<void> {
  try {
    const { error } = await service.auth.admin.deleteUser(userId)
    if (error) console.error(`register-team: cleanup deleteUser failed: ${error.message}`)
  } catch (error) {
    console.error(
      `register-team: cleanup deleteUser threw: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

// -----------------------------------------------------------------------------
// Input
// -----------------------------------------------------------------------------

function parseRegistration(body: unknown): RegistrationInput | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null

  const record = body as Record<string, unknown>
  if (
    typeof record.join_code !== 'string' ||
    typeof record.username !== 'string' ||
    typeof record.display_name !== 'string' ||
    typeof record.password !== 'string'
  ) {
    return null
  }

  return {
    joinCode: record.join_code.trim(),
    // Usernames are stored lowercase; citext keeps the column unique
    // case-insensitively as well.
    username: record.username.trim().toLowerCase(),
    displayName: record.display_name.trim(),
    password: record.password,
  }
}

function isWellFormed(input: RegistrationInput): boolean {
  return (
    input.joinCode.length > 0 &&
    input.joinCode.length <= 128 &&
    USERNAME_PATTERN.test(input.username) &&
    input.displayName.length >= 2 &&
    input.displayName.length <= 40 &&
    input.password.length >= 8
  )
}

// -----------------------------------------------------------------------------
// Registration
// -----------------------------------------------------------------------------

async function handleRegistration(req: Request, origin: string | null): Promise<Response> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY')

  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    console.error(
      'register-team: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and an anon/publishable key are required',
    )
    return jsonResponse({ error: GENERIC_ERROR }, 500, origin)
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return jsonResponse({ error: INVALID_REQUEST }, 400, origin)
  }

  const input = parseRegistration(body)
  if (!input) return jsonResponse({ error: INVALID_REQUEST }, 400, origin)

  // Bad username / display name / password is answered generically, like every
  // other credential failure.
  if (!isWellFormed(input)) return genericFailure(origin)

  const service = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  // 1. Registration switch, controlled by an admin in game_config.
  const { data: config, error: configError } = await service
    .from('game_config')
    .select('value')
    .eq('key', 'registration_open')
    .maybeSingle()

  if (configError) {
    console.error(`register-team: config read failed: ${configError.message}`)
    return jsonResponse({ error: GENERIC_ERROR }, 500, origin)
  }

  // Treat a missing switch as closed.
  if (config?.value !== true) return genericFailure(origin)

  // 2. Join code, bcrypt-compared inside the database.
  const { data: codeMatches, error: codeError } = await service.rpc('validate_join_code', {
    p_code: input.joinCode,
  })

  if (codeError) {
    console.error(`register-team: validate_join_code failed: ${codeError.message}`)
    return jsonResponse({ error: GENERIC_ERROR }, 500, origin)
  }

  if (codeMatches !== true) return genericFailure(origin)

  // 3. Auth user with the synthetic email. email_confirm skips the mailer.
  const email = `${input.username}@${SYNTHETIC_EMAIL_DOMAIN}`
  const { data: created, error: createError } = await service.auth.admin.createUser({
    email,
    password: input.password,
    email_confirm: true,
    user_metadata: { username: input.username, display_name: input.displayName },
  })

  if (createError || !created.user) {
    // A duplicate username lands here (unique synthetic email).
    console.warn(
      `register-team: auth user creation failed: ${createError?.message ?? 'no user returned'}`,
    )
    return genericFailure(origin)
  }

  const userId = created.user.id

  try {
    // 4. Team row + section-1 unlock.
    const { error: provisionError } = await service.rpc('provision_team', {
      p_user_id: userId,
      p_username: input.username,
      p_display_name: input.displayName,
    })

    if (provisionError) {
      console.error(`register-team: provision_team failed: ${provisionError.message}`)
      await deleteAuthUser(service, userId)
      return genericFailure(origin)
    }

    // 5. Sign in with the anon key (never the service role) and return the
    // session. A failure here also deletes the user: teams and unlocks
    // cascade from auth.users, so the registration leaves nothing behind.
    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })

    const { data: signIn, error: signInError } = await authClient.auth.signInWithPassword({
      email,
      password: input.password,
    })

    if (signInError || !signIn.session) {
      console.error(`register-team: sign-in failed: ${signInError?.message ?? 'no session returned'}`)
      await deleteAuthUser(service, userId)
      return genericFailure(origin)
    }

    return jsonResponse({ session: signIn.session }, 200, origin)
  } catch (error) {
    // Unexpected throw after the user exists: clean up, then let the top-level
    // handler return the generic error.
    await deleteAuthUser(service, userId)
    throw error
  }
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
    return await handleRegistration(req, origin)
  } catch (error) {
    // Logs stay server-side; the client never sees a stack trace.
    console.error(
      `register-team: unhandled error: ${error instanceof Error ? error.message : String(error)}`,
    )
    return jsonResponse({ error: GENERIC_ERROR }, 500, origin)
  }
})
