// Shared helpers for contract and e2e tests. Node only.
import { test } from '@playwright/test';
import { appendFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createClient, type SupabaseClient, type Session } from '@supabase/supabase-js';

/** Base project URL. Tolerates a VITE_SUPABASE_URL that wrongly ends in /rest/v1/. */
export function supabaseUrl(): string {
  const raw = process.env.VITE_SUPABASE_URL ?? '';
  return raw.replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
}
export const anonKey = () => process.env.VITE_SUPABASE_ANON_KEY ?? '';
export const functionsUrl = () => `${supabaseUrl()}/functions/v1`;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** CONTRACTS §2: 6 chars, A-Z2-9 without I, O, 1, 0. */
export const PAIRING_CODE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
/** CONTRACTS §4: vt_ + 32 url-safe random chars. */
export const UPLOAD_TOKEN = /^vt_[A-Za-z0-9_-]{32}$/;

/** Every user the suite creates carries this metadata so global-teardown can find it. */
export const QA_TAG = { qa_test: true };
export const qaName = (who: string) => `qa-${who}-${Date.now().toString(36)}`;

export function requireEnv() {
  test.skip(!supabaseUrl() || !anonKey(), 'VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY missing from .env');
}

/**
 * Every user/space the suite creates is appended to <os tmpdir>/verdict-qa-created.jsonl for cleanup.
 * Kept outside test-results/, which Playwright wipes at the start of each run.
 */
export const CREATED_LOG = resolve(tmpdir(), 'verdict-qa-created.jsonl');
export function logCreated(kind: 'user' | 'space', id: string) {
  mkdirSync(tmpdir(), { recursive: true });
  appendFileSync(CREATED_LOG, JSON.stringify({ kind, id, at: new Date().toISOString() }) + '\n');
}

export interface QaUser {
  client: SupabaseClient;
  session: Session;
  id: string;
}

export async function anonUser(): Promise<QaUser> {
  const client = createClient(supabaseUrl(), anonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInAnonymously({ options: { data: QA_TAG } });
  if (error || !data.session || !data.user) {
    const limited = error?.status === 429 || /rate limit/i.test(error?.message ?? '');
    test.skip(true, limited
      ? 'anonymous sign-in rate limit hit (Supabase default 30/hour per IP). Raise it in Dashboard > Authentication > Rate Limits, or wait.'
      : `anonymous sign-in unavailable: ${error?.message ?? 'no session'}`);
    throw new Error('unreachable');
  }
  logCreated('user', data.user.id);
  return { client, session: data.session, id: data.user.id };
}

type PgErr = { code?: string; message?: string; hint?: string | null; details?: string } | null;

/**
 * PostgREST codes meaning "the thing isn't deployed yet".
 * PGRST202 also fires when the function exists but its argument names differ from CONTRACTS;
 * PostgREST then hints "Perhaps you meant to call public.<fn>(...)". That is a contract
 * mismatch and must fail, not skip.
 */
export function isMissing(err: PgErr, name?: string): boolean {
  if (!err) return false;
  if (err.code === 'PGRST202') {
    return !(name && (err.hint ?? '').includes(`public.${name}(`));
  }
  return ['PGRST205', '42P01', '42883'].includes(err.code ?? '');
}

/** Skip the current test when a table or RPC isn't in the schema yet. */
export function skipIfMissing(err: PgErr, what: string) {
  test.skip(isMissing(err, what), `${what} not deployed yet (${err?.code}: ${err?.message})`);
}

export async function tableExists(client: SupabaseClient, table: string) {
  const { error } = await client.from(table).select('*', { head: true, count: 'exact' }).limit(1);
  return !(error && (error.code === 'PGRST205' || error.code === '42P01'));
}

/** Probe an Edge Function. The gateway answers 404 NOT_FOUND when it isn't deployed. */
export async function functionDeployed(name: string): Promise<boolean> {
  const res = await fetch(`${functionsUrl()}/${name}`, { method: 'OPTIONS', headers: { apikey: anonKey() } });
  if (res.status !== 404) return true;
  const body = await res.text();
  return !/NOT_FOUND|not found/i.test(body);
}

/** Status of an OPTIONS (CORS preflight) to a function; >= 500 means the worker crashes on boot. */
export async function functionBootStatus(name: string): Promise<{ status: number; body: string }> {
  const res = await fetch(`${functionsUrl()}/${name}`, { method: 'OPTIONS', headers: { apikey: anonKey() } });
  return { status: res.status, body: (await res.text()).slice(0, 200) };
}

/** For tests that only need ingest to seed data: skip (not fail) when it's absent or crashing. ingest.spec.ts reports the crash. */
export async function skipUnlessIngestUp() {
  test.skip(!(await functionDeployed('ingest')), 'ingest function not deployed yet');
  const b = await functionBootStatus('ingest');
  test.skip(b.status >= 500, `ingest crashes on boot (HTTP ${b.status}), can't seed items; see ingest.spec.ts`);
}

export function errorText(err: PgErr): string {
  return `${err?.code ?? ''} ${err?.message ?? ''}`;
}

/**
 * Cheap probe with the anon key only, so we don't burn anonymous sign-ins (rate limited per IP)
 * on features that aren't deployed. Uses the CONTRACTS argument names.
 */
export async function skipUnlessRpc(fn: string, args: Record<string, unknown>) {
  const res = await fetch(`${supabaseUrl()}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: anonKey(), Authorization: `Bearer ${anonKey()}`, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (res.status !== 404) return;
  const err = await res.json().catch(() => null);
  skipIfMissing(err, fn);
}

/** A paired space: adder A + reviewer B. Skips if pairing RPCs aren't deployed. */
export async function pairedSpace() {
  await skipUnlessRpc('create_space', { p_display_name: 'probe', p_role: 'adder' });
  await skipUnlessRpc('join_space', { p_pairing_code: 'PROBE0', p_display_name: 'probe' });
  const a = await anonUser();
  const created = await a.client.rpc('create_space', { p_display_name: qaName('adder'), p_role: 'adder' });
  skipIfMissing(created.error, 'create_space');
  if (created.error) throw new Error(`create_space failed: ${errorText(created.error)}`);
  const space = created.data as { space_id: string; pairing_code: string };
  logCreated('space', space.space_id);
  const b = await anonUser();
  const joined = await b.client.rpc('join_space', { p_pairing_code: space.pairing_code, p_display_name: qaName('reviewer') });
  skipIfMissing(joined.error, 'join_space');
  if (joined.error) throw new Error(`join_space failed: ${errorText(joined.error)}`);
  return { adder: a, reviewer: b, spaceId: space.space_id, pairingCode: space.pairing_code };
}

/** A lone-member space for isolation checks. */
export async function soloSpace(role: 'adder' | 'reviewer' = 'adder') {
  await skipUnlessRpc('create_space', { p_display_name: 'probe', p_role: role });
  const c = await anonUser();
  const created = await c.client.rpc('create_space', { p_display_name: qaName('outsider'), p_role: role });
  skipIfMissing(created.error, 'create_space');
  if (created.error) throw new Error(`create_space failed: ${errorText(created.error)}`);
  logCreated('space', (created.data as { space_id: string }).space_id);
  return { user: c, spaceId: (created.data as { space_id: string }).space_id };
}
