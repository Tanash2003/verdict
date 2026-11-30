// Helpers for internal Edge Functions (CONTRACTS.md §8): service-role auth, JSON responses, admin client.
// Owned by backend. Deno only.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function safeEqual(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * True when the caller is the service role: either the bearer equals this function's
 * SUPABASE_SERVICE_ROLE_KEY (function-to-function calls), or it is a JWT with
 * role=service_role (pg_cron uses the legacy service_role JWT from Vault, which can differ
 * from the injected env value). The JWT signature is checked by the platform gateway, so
 * functions using this MUST keep verify_jwt = true (set in supabase/config.jsonc).
 */
export function isServiceRole(req: Request): boolean {
  const header = req.headers.get('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return false;
  if (safeEqual(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', token)) return true;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
    return payload?.role === 'service_role';
  } catch {
    return false;
  }
}

export function adminClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
