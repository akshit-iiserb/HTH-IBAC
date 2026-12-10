import { createClient } from '@supabase/supabase-js'

/**
 * Supabase client factory. This is the only frontend module allowed to import
 * the Supabase SDK directly; everything else goes through `src/lib/api/`.
 */

let client = null

export function isSupabaseConfigured() {
  return Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY)
}

export function getSupabaseClient() {
  if (client) return client
  const url = import.meta.env.VITE_SUPABASE_URL
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
  if (!url || !anonKey) {
    throw new Error('Supabase is not configured: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.')
  }
  client = createClient(url, anonKey)
  return client
}
