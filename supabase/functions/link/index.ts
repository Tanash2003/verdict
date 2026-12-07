// link: CONTRACTS.md §8.3. Finds a product URL with Serper and, best-effort, a clean product photo
// from the page's og:image. Internal only (service-role bearer, checked by isServiceRole; deploy with verify_jwt = true). Nothing ever waits on this.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { isServiceRole } from '../_shared/internal.ts'; // backend-owned; needs verify_jwt = true
import { STORES } from '../_shared/types.ts';
import type { InternalJobRequest, InternalJobResponse, StoreId } from '../_shared/types.ts';
import { decodeImage, encodeJpeg, fitWidth, sniff } from '../ingest/image.ts';
import { pickConfident, type SerperOrganic } from './match.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const SERPER_KEY = Deno.env.get('SERPER_API_KEY')!;
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const SWEEP_LIMIT = 10;
const MAX_ATTEMPTS = 5;
const OG_TIMEOUT_MS = 5000;
const OG_MAX_BYTES = 2 * 1024 * 1024;
const HTML_MAX_BYTES = 1024 * 1024;
const MOBILE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Row = {
  id: string; space_id: string; link_url: string | null; link_suggested: string | null; link_confirmed: boolean;
  store: StoreId | null; brand: string | null; product_name: string | null; price_inr: number | null;
  extraction_raw: { mrp_inr?: number | null; store_domain?: string | null } | null; step_attempts: number;
};

async function serperSearch(q: string): Promise<SerperOrganic[]> {
  const r = await fetch('https://google.serper.dev/search', {
    method: 'POST',
    headers: { 'X-API-KEY': SERPER_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ q, gl: 'in' }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`serper ${r.status}`);
  const data = await r.json() as { organic?: SerperOrganic[] };
  return data.organic ?? [];
}

async function readCapped(r: Response, max: number): Promise<Uint8Array | null> {
  const len = Number(r.headers.get('content-length') ?? 0);
  if (len > max) { await r.body?.cancel(); return null; }
  const reader = r.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

function findOgImage(html: string, base: string): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!/(?:property|name)\s*=\s*["'](?:og:image|og:image:url|og:image:secure_url|twitter:image)["']/i.test(tag)) continue;
    const c = tag.match(/content\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!c) continue;
    try { return new URL(c.replace(/&amp;/g, '&'), base).toString(); } catch { /* try next */ }
  }
  return null;
}

/** Best-effort clean product photo. Returns the storage path, or throws. */
async function fetchOg(row: Row, pageUrl: string): Promise<string> {
  const deadline = AbortSignal.timeout(OG_TIMEOUT_MS);
  const page = await fetch(pageUrl, { headers: { 'User-Agent': MOBILE_SAFARI_UA, Accept: 'text/html' }, signal: deadline, redirect: 'follow' });
  if (!page.ok) throw new Error(`page ${page.status}`);
  const htmlBytes = await readCapped(page, HTML_MAX_BYTES);
  if (!htmlBytes) throw new Error('page too large');
  const ogUrl = findOgImage(new TextDecoder().decode(htmlBytes), page.url || pageUrl);
  if (!ogUrl) throw new Error('no og:image');

  const imgRes = await fetch(ogUrl, { headers: { 'User-Agent': MOBILE_SAFARI_UA }, signal: AbortSignal.timeout(OG_TIMEOUT_MS) });
  if (!imgRes.ok) throw new Error(`og:image ${imgRes.status}`);
  const bytes = await readCapped(imgRes, OG_MAX_BYTES);
  if (!bytes) throw new Error('og:image over 2 MB');
  const kind = sniff(bytes);
  if (!kind) throw new Error('og:image not jpeg/png/webp');
  const out = await encodeJpeg(fitWidth(await decodeImage(bytes, kind), 1080), 80);

  const path = `${row.space_id}/${row.id}/clean.jpg`;
  const { error } = await db.storage.from('items').upload(path, out, { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;
  return path;
}

async function linkOne(id: string): Promise<boolean> {
  const { data: row, error } = await db.from('items')
    .select('id, space_id, link_url, link_suggested, link_confirmed, store, brand, product_name, price_inr, extraction_raw, step_attempts')
    .eq('id', id).maybeSingle<Row>();
  if (error) throw error;
  if (!row) return true;
  await db.from('items').update({ link_status: 'running' }).eq('id', id);

  // 1-3: the product link.
  let ok = true;
  const patch: Record<string, unknown> = {};
  // v1.11: a shop outside the store table is searched on its own domain when the screenshot showed one.
  const domain = (row.store ? STORES[row.store].domain : null) ?? row.extraction_raw?.store_domain ?? null;
  const q = [row.brand, row.product_name].filter(Boolean).join(' ').replace(/"/g, '').trim();
  if (row.link_url) {
    patch.link_status = 'skipped';
  } else if (q && domain) {
    try {
      // CONTRACTS v1.2: only a confident match becomes link_suggested; otherwise null and the
      // client opens store search. Exact-phrase query first, then a loose one.
      const target = {
        brand: row.brand, product_name: row.product_name, price_inr: row.price_inr,
        mrp_inr: row.extraction_raw?.mrp_inr ?? null, domain,
      };
      let verdict = pickConfident(await serperSearch(`"${q}" site:${domain}`), target);
      if (!verdict.url) verdict = pickConfident(await serperSearch(`${q} site:${domain}`), target);
      console.log('link match', id, verdict.url ? 'kept' : 'none', verdict.reason);
      patch.link_suggested = verdict.url;
      patch.link_status = 'done';
    } catch (e) {
      ok = false;
      patch.link_status = 'failed';
      patch.step_attempts = (row.step_attempts ?? 0) + 1;
      patch.last_error = `link: ${(e instanceof Error ? e.message : String(e)).slice(0, 500)}`;
    }
  } else {
    patch.link_status = 'skipped';
  }

  // 4: og:image, only from a trusted URL. Failures never fail the step.
  const pageUrl = row.link_url ?? (row.link_confirmed ? row.link_suggested : null);
  if (pageUrl) {
    try {
      patch.clean_image_path = await fetchOg(row, pageUrl);
      patch.og_status = 'done';
    } catch (e) {
      console.warn('og failed', id, e instanceof Error ? e.message : String(e));
      patch.og_status = 'failed';
    }
  } else {
    patch.og_status = 'skipped';
  }

  const { error: upErr } = await db.from('items').update(patch).eq('id', id);
  if (upErr) throw upErr;
  return ok;
}

async function sweepIds(): Promise<string[]> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data, error } = await db.from('items').select('id')
    .is('duplicate_of', null)
    .in('link_status', ['pending', 'failed'])
    .in('extraction_status', ['done', 'skipped']) // wait for extraction; extract calls link itself afterwards
    .lt('step_attempts', MAX_ATTEMPTS)
    .gt('created_at', since)
    .order('created_at', { ascending: true })
    .limit(SWEEP_LIMIT);
  if (error) throw error;
  return (data ?? []).map(r => r.id as string);
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!isServiceRole(req)) return json({ error: 'unauthorized' }, 401);

  let body: InternalJobRequest;
  try { body = await req.json(); } catch { return json({ error: 'bad_request' }, 400); }

  try {
    const ids = 'sweep' in body && body.sweep ? await sweepIds()
      : 'item_id' in body && typeof body.item_id === 'string' ? [body.item_id] : null;
    if (!ids) return json({ error: 'bad_request' }, 400);
    let processed = 0, failed = 0;
    for (const id of ids) {
      try { if (await linkOne(id)) processed++; else failed++; }
      catch (e) { failed++; console.error('link failed', id, e instanceof Error ? e.message : JSON.stringify(e)); }
    }
    return json({ processed, failed } satisfies InternalJobResponse);
  } catch (e) {
    console.error('link handler', e instanceof Error ? e.message : JSON.stringify(e));
    return json({ error: 'internal' }, 500);
  }
});
