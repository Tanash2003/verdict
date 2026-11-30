// ingest: CONTRACTS.md §8.1. Takes 1-20 screenshots, stores full + thumb, dedupes by dHash,
// inserts item rows, responds, then kicks off `extract` in the background.
// Deployed with --no-verify-jwt: the Shortcut sends only x-upload-token; user JWTs are checked here.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import type { ApiError, IngestErrorCode, IngestResponse } from '../_shared/types.ts';
import { decodeImage, dHash, encodeJpeg, fitWidth, hamming, sniff, type ImageKind } from './image.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const MAX_IMAGES = 20;
const MAX_BYTES = 8 * 1024 * 1024;
const DUP_DISTANCE = 6;
const EXTRACT_CONCURRENCY = 4;

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-upload-token, apikey, content-type, x-client-info',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
// `message` is shown as-is by the Shortcut (CONTRACTS v1.1), so it is written for a person.
const MESSAGES: Record<IngestErrorCode, string> = {
  unauthorized: "Couldn't save: the upload key is wrong. Copy it again from Verdict Settings.",
  no_image: "Couldn't save: no screenshot was shared.",
  too_many_images: "Couldn't save: share at most 20 screenshots at a time.",
  image_too_large: "Couldn't save: a picture is over 8 MB.",
  unsupported_type: "Couldn't save: only screenshots and photos (JPEG, PNG, WebP) work.",
  internal: "Couldn't save: something went wrong. Try again.",
};
const fail = (status: number, error: IngestErrorCode) =>
  json({ error, message: MESSAGES[error] } satisfies ApiError<IngestErrorCode>, status);
const summary = (added: number, duplicates: number) =>
  `${added} added${duplicates > 0 ? `, ${duplicates} already saved` : ''}`;

async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

type Caller = { user_id: string; space_id: string };

async function authenticate(req: Request): Promise<Caller | null> {
  const token = req.headers.get('x-upload-token')?.trim();
  if (token) {
    if (!/^vt_[A-Za-z0-9_-]{32}$/.test(token)) return null;
    const { data } = await db.from('members').select('user_id, space_id')
      .eq('upload_token_hash', await sha256Hex(token)).maybeSingle();
    return data ?? null;
  }
  const jwt = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!jwt) return null;
  const { data: u, error } = await db.auth.getUser(jwt);
  if (error || !u?.user) return null;
  const { data } = await db.from('members').select('user_id, space_id').eq('user_id', u.user.id).maybeSingle();
  return data ?? null;
}

function firstUrl(s: string | null): string | null {
  const m = s?.match(/https?:\/\/[^\s<>"']+/i);
  return m ? m[0].replace(/[).,;!?]+$/, '') : null;
}
function cleanUrl(s: string | null): string | null {
  if (!s) return null;
  try {
    const u = new URL(s.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch { return null; }
}

async function callExtract(itemIds: string[]) {
  const queue = [...itemIds];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        const r = await fetch(`${SUPABASE_URL}/functions/v1/extract`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ item_id: id }),
        });
        await r.body?.cancel();
      } catch (e) {
        console.error('extract call failed', id, String(e)); // the cron sweep retries
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(EXTRACT_CONCURRENCY, queue.length) }, worker));
}

// Early returns (401/400/413/415) leave the multipart body unread; responding then can stall the
// connection while the client is still uploading. Drain whatever is left before answering.
async function drain(req: Request) {
  if (req.bodyUsed || !req.body) return;
  try {
    const reader = req.body.getReader();
    while (!(await reader.read()).done) { /* discard */ }
  } catch { /* client went away */ }
}

Deno.serve(async (req) => {
  const res = await handle(req);
  await drain(req);
  return res;
});

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return fail(405, 'internal');

  let caller: Caller | null;
  try { caller = await authenticate(req); } catch (e) { console.error('auth', String(e)); caller = null; }
  if (!caller) return fail(401, 'unauthorized');

  let form: FormData;
  try { form = await req.formData(); } catch { return fail(400, 'no_image'); }

  const files = form.getAll('image').filter((v): v is File => v instanceof File && v.size > 0);
  if (files.length === 0) return fail(400, 'no_image');
  if (files.length > MAX_IMAGES) return fail(400, 'too_many_images');
  if (files.some(f => f.size > MAX_BYTES)) return fail(413, 'image_too_large');

  // Read and type-check everything before writing anything, so a bad file rejects the whole request.
  const inputs: { bytes: Uint8Array; kind: ImageKind }[] = [];
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const kind = sniff(bytes);
    if (!kind) return fail(415, 'unsupported_type');
    inputs.push({ bytes, kind });
  }

  const sharedText = (form.get('text') as string | null)?.trim() || null;
  const linkUrl = cleanUrl(form.get('url') as string | null) ?? cleanUrl(firstUrl(sharedText));

  const toExtract: string[] = [];
  try {
    const { data: existing, error: exErr } = await db.from('items').select('id, phash')
      .eq('space_id', caller.space_id).eq('status', 'active').is('duplicate_of', null).not('phash', 'is', null);
    if (exErr) throw exErr;
    const known: { id: string; phash: string }[] = (existing ?? []) as { id: string; phash: string }[];

    let duplicates = 0;

    for (let i = 0; i < inputs.length; i++) {
      const { kind } = inputs[i];
      let bytes = inputs[i].bytes;
      inputs[i].bytes = new Uint8Array(0); // let GC reclaim as we go (20 x 8 MB worst case)
      const id = crypto.randomUUID();
      const base = `${caller.space_id}/${id}`;

      let img = await decodeImage(bytes, kind);
      // Contract paths are full.{jpg|webp}; a raw PNG gets resized to 1080 wide and stored as JPEG.
      let fullExt: 'jpg' | 'webp' = kind === 'webp' ? 'webp' : 'jpg';
      if (kind === 'png') {
        img = fitWidth(img, 1080);
        bytes = await encodeJpeg(img, 82);
        fullExt = 'jpg';
      }
      const thumbImg = fitWidth(img, 300);
      const thumb = await encodeJpeg(thumbImg, 70);
      const phash = dHash(thumbImg);

      let best: { id: string; d: number } | null = null;
      for (const k of known) {
        const d = hamming(phash, k.phash);
        if (d <= DUP_DISTANCE && (!best || d < best.d)) best = { id: k.id, d };
      }
      const duplicateOf = best?.id ?? null;

      const imagePath = `${base}/full.${fullExt}`;
      const thumbPath = `${base}/thumb.jpg`;
      const up1 = await db.storage.from('items').upload(imagePath, bytes, {
        contentType: fullExt === 'webp' ? 'image/webp' : 'image/jpeg', upsert: true,
      });
      if (up1.error) throw up1.error;
      const up2 = await db.storage.from('items').upload(thumbPath, thumb, { contentType: 'image/jpeg', upsert: true });
      if (up2.error) { await db.storage.from('items').remove([imagePath]); throw up2.error; }

      const skipped = duplicateOf ? 'skipped' : 'pending';
      const { error: insErr } = await db.from('items').insert({
        id,
        space_id: caller.space_id,
        added_by: caller.user_id,
        image_path: imagePath,
        thumb_path: thumbPath,
        phash,
        duplicate_of: duplicateOf,
        shared_text: sharedText,
        link_url: linkUrl,
        dedupe_status: 'done',
        extraction_status: skipped,
        link_status: skipped,
        og_status: skipped,
      });
      if (insErr) { await db.storage.from('items').remove([imagePath, thumbPath]); throw insErr; }

      if (duplicateOf) duplicates++;
      else { toExtract.push(id); known.push({ id, phash }); } // also dedupes within one batch
    }

    if (toExtract.length) EdgeRuntime.waitUntil(callExtract(toExtract));
    // item_ids = non-duplicates only (CONTRACTS v1.1)
    return json({ added: toExtract.length, duplicates, item_ids: [...toExtract], message: summary(toExtract.length, duplicates) } satisfies IngestResponse);
  } catch (e) {
    console.error('ingest failed', e instanceof Error ? e.message : JSON.stringify(e));
    if (toExtract.length) EdgeRuntime.waitUntil(callExtract(toExtract)); // rows already saved still get processed
    return fail(500, 'internal');
  }
}
