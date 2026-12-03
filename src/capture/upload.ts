// Uploads to the ingest Edge Function (CONTRACTS.md §8.1, v1.3 "Uploads") through the persistent
// queue in queue.ts: one image per request, saved to IndexedDB first, resumed automatically.
import { FUNCTIONS_URL, supabase } from '../shared/supabase.ts';
import type { IngestErrorCode } from '../shared/types.ts';
import { compressForUpload } from './compress.ts';
import { UploadQueue, progressLabel, summarise, type BatchResult, type FailCode } from './queue.ts';

export { summarise, progressLabel };

/** Kept for backward compatibility; the queue always sends one image per request now. */
export const MAX_PER_REQUEST = 1;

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
  /**
   * Called after each image is saved. `phase` is always 'uploading' now (compression happens per
   * image, just before it is sent); `label` is "Saving 3 of 10 · keep Verdict open".
   */
  onProgress?: (p: { phase: 'compressing' | 'uploading'; done: number; total: number; label: string }) => void;
}

let queue: UploadQueue | null = null;

/** The app-wide upload queue. Created on first use; also resumes anything left from last time. */
export function getUploadQueue(): UploadQueue {
  if (queue) return queue;
  queue = new UploadQueue({
    indexedDB,
    getToken: async refresh => {
      const { data } = refresh ? await supabase.auth.refreshSession() : await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    },
    compress: compressForUpload,
    send: (form, token) => fetch(`${FUNCTIONS_URL}/ingest`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    }),
    isVisible: () => document.visibilityState === 'visible',
  });
  const q = queue;
  const nudge = () => { if (document.visibilityState === 'visible') void q.resume(); };
  document.addEventListener('visibilitychange', nudge);
  window.addEventListener('pageshow', nudge);
  window.addEventListener('online', nudge);
  supabase.auth.onAuthStateChange(event => { if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') nudge(); });
  void q.resume(); // app start: finish whatever a suspended or killed session left behind
  return q;
}

export type UploadResult = BatchResult;

/**
 * Queues the images (persisted before any network work) and resolves when all of them are saved,
 * with the summed result. Rejects only if nothing could be saved: IngestError with the first failure's
 * code. If iOS suspends the app, this promise resumes with it; if the app is killed, the batch is
 * finished on next launch and announced through useUploadQueue / useCapture's onDone instead.
 */
export async function uploadScreenshots(files: File[], opts: UploadOptions = {}): Promise<UploadResult> {
  if (files.length === 0) throw new IngestError('no_image', 400);
  const q = getUploadQueue();
  const queued = await Promise.all(files.map(async f => ({ name: f.name, type: f.type, bytes: await f.arrayBuffer() })));
  const batchId = await q.enqueue(queued, { url: opts.url, text: opts.text });
  q.claim(batchId); // this caller announces it
  const off = q.subscribe(e => {
    if (e.type === 'change' && e.snapshot.current?.batchId === batchId) {
      const p = { done: e.snapshot.current.done, total: e.snapshot.current.total };
      opts.onProgress?.({ phase: 'uploading', ...p, label: progressLabel(p) });
    }
  });
  try {
    return toOutcome(await q.waitFor(batchId));
  } finally {
    off();
  }
}

/** Resolves with the result, or throws IngestError when not a single image was saved. */
export function toOutcome(r: BatchResult): UploadResult {
  if (r.added + r.duplicates === 0 && r.failed.length) {
    const f = r.failed[0];
    throw new IngestError(f.code as FailCode, 400, f.message);
  }
  return r;
}
