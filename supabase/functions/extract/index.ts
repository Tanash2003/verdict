// extract: CONTRACTS.md §8.2. Reads the full screenshot, asks the vision model for brand/price/store,
// writes the columns, then hands the item to `link`. Internal only (service-role bearer, checked by isServiceRole; deploy with verify_jwt = true).
import Anthropic from 'npm:@anthropic-ai/sdk@1.14.0';
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { isServiceRole } from '../_shared/internal.ts'; // backend-owned; needs verify_jwt = true
import {
  EXTRACTION_MODEL, EXTRACTION_SCHEMA, EXTRACTION_SYSTEM, EXTRACTION_USER_TEXT, normaliseExtraction,
} from '../_shared/extraction.ts';
import type { InternalJobRequest, InternalJobResponse } from '../_shared/types.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const anthropic = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY'), maxRetries: 2, timeout: 60_000 });

const SWEEP_LIMIT = 10;
const MAX_ATTEMPTS = 5;
const STALE_RUNNING_MS = 10 * 60_000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function extractOne(id: string): Promise<boolean> {
  const { data: item, error } = await db.from('items')
    .select('id, image_path, step_attempts, duplicate_of').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!item) return true; // deleted meanwhile; nothing to do
  if (!item.image_path) {
    await db.from('items').update({ extraction_status: 'skipped' }).eq('id', id);
    return true;
  }
  await db.from('items').update({ extraction_status: 'running' }).eq('id', id);

  try {
    const { data: blob, error: dlErr } = await db.storage.from('items').download(item.image_path);
    if (dlErr || !blob) throw new Error(`download: ${dlErr?.message ?? 'empty'}`);
    const media_type = item.image_path.endsWith('.webp') ? 'image/webp' : 'image/jpeg';

    const response = await anthropic.messages.create({
      model: EXTRACTION_MODEL,
      max_tokens: 2000,
      system: EXTRACTION_SYSTEM,
      output_config: {
        effort: 'low',
        format: { type: 'json_schema', schema: EXTRACTION_SCHEMA as unknown as Record<string, unknown> },
      },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type, data: toBase64(new Uint8Array(await blob.arrayBuffer())) } },
          { type: 'text', text: EXTRACTION_USER_TEXT },
        ],
      }],
    });
    if (response.stop_reason === 'refusal') throw new Error('model refused');
    if (response.stop_reason === 'max_tokens') throw new Error('model hit max_tokens');
    const text = response.content.find(b => b.type === 'text');
    if (!text || text.type !== 'text') throw new Error('no text block in response');
    const r = normaliseExtraction(JSON.parse(text.text));

    const { error: upErr } = await db.from('items').update({
      brand: r.brand,
      product_name: r.product_name,
      price_inr: r.price_inr,
      store: r.store,
      category: r.category,
      extraction_confidence: r.confidence,
      extraction_raw: r,
      extraction_status: 'done',
      last_error: null,
    }).eq('id', id);
    if (upErr) throw upErr;
    return true;
  } catch (e) {
    const msg = (e instanceof Error ? e.message : JSON.stringify(e)).slice(0, 500);
    console.error('extract failed', id, msg);
    await db.from('items').update({
      extraction_status: 'failed',
      step_attempts: (item.step_attempts ?? 0) + 1,
      last_error: `extract: ${msg}`,
    }).eq('id', id);
    return false;
  }
}

async function callLink(id: string) {
  try {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/link`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ item_id: id }),
    });
    await r.body?.cancel();
  } catch (e) {
    console.error('link call failed', id, String(e)); // the link sweep retries
  }
}

async function sweepIds(): Promise<string[]> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const staleBefore = new Date(Date.now() - STALE_RUNNING_MS).toISOString();
  const { data, error } = await db.from('items').select('id')
    .is('duplicate_of', null)
    .lt('step_attempts', MAX_ATTEMPTS)
    .gt('created_at', since)
    // pending/failed per contract, plus rows stuck in 'running' by a crashed worker
    .or(`extraction_status.in.(pending,failed),and(extraction_status.eq.running,updated_at.lt.${staleBefore})`)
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
      if (await extractOne(id)) processed++; else failed++;
      await callLink(id); // contract: link runs after extraction either way; it skips when it has nothing
    }
    return json({ processed, failed } satisfies InternalJobResponse);
  } catch (e) {
    console.error('extract handler', e instanceof Error ? e.message : JSON.stringify(e));
    return json({ error: 'internal' }, 500);
  }
});
