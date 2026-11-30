// Calls the ingest Edge Function (CONTRACTS §8.1) exactly as the Shortcut and the in-app picker would.
import { anonKey, functionsUrl } from './supa';

export type Part = { name: string; mimeType: string; buffer: Buffer };
export type IngestAuth = { uploadToken: string } | { jwt: string } | { none: true };

export interface IngestResult {
  status: number;
  body: any;
  raw: string;
}

export async function ingest(auth: IngestAuth, images: Part[], fields: { url?: string; text?: string } = {}): Promise<IngestResult> {
  const form = new FormData();
  for (const img of images) {
    form.append('image', new Blob([new Uint8Array(img.buffer)], { type: img.mimeType }), img.name);
  }
  if (fields.url !== undefined) form.append('url', fields.url);
  if (fields.text !== undefined) form.append('text', fields.text);

  const headers: Record<string, string> = {};
  if ('uploadToken' in auth) {
    // The Shortcut sends only this header (CONTRACTS §8.1). No apikey, no Authorization.
    headers['x-upload-token'] = auth.uploadToken;
  } else if ('jwt' in auth) {
    // The app goes through supabase-js, which sends both.
    headers['Authorization'] = `Bearer ${auth.jwt}`;
    headers['apikey'] = anonKey();
  }
  const res = await fetch(`${functionsUrl()}/ingest`, { method: 'POST', headers, body: form });
  const raw = await res.text();
  let body: any = null;
  try { body = JSON.parse(raw); } catch { /* keep raw */ }
  return { status: res.status, body, raw };
}

export function describe(r: IngestResult) {
  return `HTTP ${r.status}: ${r.raw.slice(0, 300)}`;
}
