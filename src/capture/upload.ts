// POSTs screenshots to the ingest Edge Function (CONTRACTS.md §8.1) as the signed-in user.
import { FUNCTIONS_URL, supabase } from '../shared/supabase.ts';
import type { ApiError, IngestErrorCode, IngestResponse } from '../shared/types.ts';
import { compressForUpload } from './compress.ts';

export const MAX_PER_REQUEST = 20;

export class IngestError extends Error {
  readonly code: IngestErrorCode | 'network';
  readonly status: number;
  constructor(code: IngestErrorCode | 'network', status: number, message?: string) {
    super(message ?? code);
    this.code = code;
    this.status = status;
  }
}

export interface UploadOptions {
  /** Product URL that applies to every image (becomes link_url). */
  url?: string;
  /** Free text; the first http(s) URL in it is used when `url` is absent. */
  text?: string;
  /** Called as each image finishes compressing and after each request. */
  onProgress?: (p: { phase: 'compressing' | 'uploading'; done: number; total: number }) => void;
}

/**
 * Compresses and uploads any number of images (split into requests of 20).
 * Resolves with the summed IngestResponse; rejects with IngestError.
 */
export async function uploadScreenshots(files: File[], opts: UploadOptions = {}): Promise<IngestResponse> {
  if (files.length === 0) throw new IngestError('no_image', 400);
  const { data } = await supabase.auth.getSession();
  const jwt = data.session?.access_token;
  if (!jwt) throw new IngestError('unauthorized', 401, 'Not signed in');

  const total = files.length;
  const compressed: File[] = [];
  for (const f of files) {
    compressed.push(await compressForUpload(f));
    opts.onProgress?.({ phase: 'compressing', done: compressed.length, total });
  }

  const result: IngestResponse = { added: 0, duplicates: 0, item_ids: [], message: '' };
  for (let i = 0; i < compressed.length; i += MAX_PER_REQUEST) {
    const form = new FormData();
    for (const f of compressed.slice(i, i + MAX_PER_REQUEST)) form.append('image', f, f.name);
    if (opts.url) form.append('url', opts.url);
    if (opts.text) form.append('text', opts.text);

    let res: Response;
    try {
      res = await fetch(`${FUNCTIONS_URL}/ingest`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${jwt}` },
        body: form,
      });
    } catch (e) {
      throw new IngestError('network', 0, e instanceof Error ? e.message : 'Network error');
    }
    const body = await res.json().catch(() => null) as IngestResponse | ApiError<IngestErrorCode> | null;
    if (!res.ok || !body || 'error' in body) {
      const err = body && 'error' in body ? body : null;
      throw new IngestError(err?.error ?? 'internal', res.status, err?.message);
    }
    result.added += body.added;
    result.duplicates += body.duplicates;
    result.item_ids.push(...body.item_ids);
    result.message = summarise(result);
    opts.onProgress?.({ phase: 'uploading', done: Math.min(i + MAX_PER_REQUEST, total), total });
  }
  return result;
}

/** "4 added" / "4 added, 1 already saved", same wording as ingest's `message` (recomputed when batches are summed). */
export function summarise(r: Pick<IngestResponse, 'added' | 'duplicates'>): string {
  return `${r.added} added${r.duplicates > 0 ? `, ${r.duplicates} already saved` : ''}`;
}
