// Persistent upload queue (CONTRACTS v1.3 "Uploads"). iOS suspends a backgrounded PWA and kills
// in-flight fetches, so every picked image is written to IndexedDB first, then compressed and sent
// ONE per request, oldest first. Each success deletes its record, so whatever finished is saved even
// if we're suspended mid-batch. The queue resumes on app start, `visibilitychange` → visible,
// `pageshow` and `online`. Batch totals are persisted too, so the final "10 added, 1 already saved"
// includes images that finished after a resume or a relaunch.
//
// Framework-free and dependency-injected (see upload.ts for the real wiring) so it can be tested with
// fake-indexeddb and a mocked fetch.
import type { ApiError, IngestErrorCode, IngestResponse } from '../shared/types.ts';

export type FailCode = IngestErrorCode | 'network';

export interface QueueDeps {
  indexedDB: IDBFactory;
  /** Current user JWT, or null when signed out. `refresh` asks for a fresh one after a 401. */
  getToken: (refresh: boolean) => Promise<string | null>;
  /** Resize/re-encode one image; returns the bytes to send. */
  compress: (file: File) => Promise<File>;
  /** POST one multipart form to ingest. */
  send: (form: FormData, token: string) => Promise<Response>;
  /** True while the page is in the foreground (we pause while hidden; iOS would kill the request). */
  isVisible?: () => boolean;
  /** Backoff sleeps (ms); injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  dbName?: string;
}

export interface QueuedFile { name: string; type: string; bytes: ArrayBuffer }

interface ItemRec {
  id: string;            // `${batchId}:${index}`, so key order = pick order
  batchId: string;
  seq: number;
  name: string;
  type: string;
  bytes: ArrayBuffer;
  compressed: boolean;
  url?: string;
  text?: string;
}

export interface FailedItem { name: string; code: FailCode; message?: string }

export interface BatchResult extends IngestResponse {
  batchId: string;
  total: number;
  /** Images ingest rejected for good (4xx other than 401/429). Never retried. */
  failed: FailedItem[];
}

interface BatchRec extends BatchResult { createdAt: number }

export interface QueueSnapshot {
  /** Images still waiting to be saved, across all batches (survives relaunch). */
  pending: number;
  /** True while a request is being prepared or sent. */
  active: boolean;
  /** Progress of the oldest unfinished batch, or null when idle. */
  current: { batchId: string; done: number; total: number } | null;
  /** Set while paused because the user is signed out. */
  blocked: 'unauthorized' | null;
}

export type QueueEvent =
  | { type: 'change'; snapshot: QueueSnapshot }
  | { type: 'done'; result: BatchResult }
  | { type: 'blocked'; code: 'unauthorized' };

const ITEMS = 'items';
const BATCHES = 'batches';
const MAX_BACKOFF_MS = 30_000;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

/** "4 added" / "4 added, 1 already saved" (+ ", 1 couldn't be saved"). */
export function summarise(r: Pick<IngestResponse, 'added' | 'duplicates'> & { failed?: FailedItem[] }): string {
  const parts = [`${r.added} added`];
  if (r.duplicates > 0) parts.push(`${r.duplicates} already saved`);
  if (r.failed?.length) parts.push(`${r.failed.length} couldn't be saved`);
  return parts.join(', ');
}

/** "Saving 3 of 10 · keep Verdict open" */
export function progressLabel(p: { done: number; total: number }): string {
  return `Saving ${Math.min(p.done + 1, p.total)} of ${p.total} · keep Verdict open`;
}

export class UploadQueue {
  private deps: Required<Omit<QueueDeps, 'dbName'>> & { dbName: string };
  private dbp: Promise<IDBDatabase> | null = null;
  private draining: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private listeners = new Set<(e: QueueEvent) => void>();
  private snap: QueueSnapshot = { pending: 0, active: false, current: null, blocked: null };
  private claimed = new Set<string>();

  constructor(deps: QueueDeps) {
    this.deps = {
      isVisible: () => true,
      sleep: ms => new Promise(r => setTimeout(r, ms)),
      dbName: 'verdict-uploads',
      ...deps,
    };
  }

  // ---- public API ----

  subscribe(fn: (e: QueueEvent) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  snapshot(): QueueSnapshot { return this.snap; }

  /**
   * Marks a finished batch as handled. Returns true only for the first caller, so a batch that
   * completes after a relaunch is announced once even if several hooks listen.
   */
  claim(batchId: string): boolean {
    if (this.claimed.has(batchId)) return false;
    this.claimed.add(batchId);
    return true;
  }

  /** Persists the files (before any network work), starts draining, returns the batch id. */
  async enqueue(files: QueuedFile[], opts: { url?: string; text?: string } = {}): Promise<string> {
    const batchId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const db = await this.db();
    const tx = db.transaction([ITEMS, BATCHES], 'readwrite');
    const batch: BatchRec = {
      batchId, total: files.length, added: 0, duplicates: 0, item_ids: [], message: '', failed: [],
      createdAt: Date.now(),
    };
    tx.objectStore(BATCHES).put(batch);
    files.forEach((f, seq) => {
      const rec: ItemRec = {
        id: `${batchId}:${String(seq).padStart(4, '0')}`, batchId, seq,
        name: f.name, type: f.type, bytes: f.bytes, compressed: false,
        ...(opts.url ? { url: opts.url } : {}), ...(opts.text ? { text: opts.text } : {}),
      };
      tx.objectStore(ITEMS).put(rec);
    });
    await new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
    void this.resume();
    return batchId;
  }

  /** Resolves when the given batch is finished (in this page's lifetime). */
  waitFor(batchId: string): Promise<BatchResult> {
    return new Promise(resolve => {
      const off = this.subscribe(e => {
        if (e.type === 'done' && e.result.batchId === batchId) { off(); resolve(e.result); }
      });
    });
  }

  /** Starts (or nudges) draining. Safe to call any time; only one drain runs at once. */
  resume(): Promise<void> {
    this.wake?.();
    if (!this.draining) {
      this.draining = this.drain().finally(() => { this.draining = null; });
    }
    return this.draining;
  }

  // ---- internals ----

  private db(): Promise<IDBDatabase> {
    if (!this.dbp) {
      this.dbp = new Promise((res, rej) => {
        const open = this.deps.indexedDB.open(this.deps.dbName, 1);
        open.onupgradeneeded = () => {
          open.result.createObjectStore(ITEMS, { keyPath: 'id' });
          open.result.createObjectStore(BATCHES, { keyPath: 'batchId' });
        };
        open.onsuccess = () => res(open.result);
        open.onerror = () => rej(open.error);
      });
    }
    return this.dbp;
  }

  private emit(e: QueueEvent) { for (const l of [...this.listeners]) l(e); }

  private async refreshSnapshot(active: boolean) {
    const db = await this.db();
    const tx = db.transaction([ITEMS, BATCHES], 'readonly');
    const pending = await req(tx.objectStore(ITEMS).count());
    const first = await req(tx.objectStore(ITEMS).openCursor());
    let current: QueueSnapshot['current'] = null;
    if (first) {
      const rec = first.value as ItemRec;
      const b = await req(tx.objectStore(BATCHES).get(rec.batchId)) as BatchRec | undefined;
      if (b) current = { batchId: b.batchId, done: b.added + b.duplicates + b.failed.length, total: b.total };
    }
    this.snap = { pending, active, current, blocked: this.snap.blocked };
    this.emit({ type: 'change', snapshot: this.snap });
  }

  private async next(): Promise<ItemRec | null> {
    const db = await this.db();
    const c = await req(db.transaction(ITEMS, 'readonly').objectStore(ITEMS).openCursor());
    return c ? c.value as ItemRec : null;
  }

  /** Waits until the page is visible again, or `resume()` is called. */
  private pause(ms?: number): Promise<void> {
    return new Promise(res => {
      const done = () => { this.wake = null; res(); };
      this.wake = done;
      if (ms !== undefined) {
        void this.deps.sleep(ms).then(() => { if (this.wake === done) done(); });
      }
    });
  }

  private async drain() {
    let backoff = 1000;
    await this.refreshSnapshot(false);
    for (;;) {
      const rec = await this.next();
      if (!rec) break;
      if (!this.deps.isVisible()) {
        await this.refreshSnapshot(false);
        await this.pause();           // visibilitychange/pageshow calls resume() → wake
        continue;
      }
      await this.refreshSnapshot(true);
      const outcome = await this.sendOne(rec);
      if (outcome === 'retry') {
        await this.refreshSnapshot(false);
        await this.pause(backoff);
        backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
        continue;
      }
      if (outcome === 'blocked') {
        await this.refreshSnapshot(false);
        return;                       // signed out: keep the queue, wait for the next resume()
      }
      backoff = 1000;
    }
    this.snap = { ...this.snap, blocked: null };
    await this.refreshSnapshot(false);
  }

  private async sendOne(rec: ItemRec): Promise<'ok' | 'retry' | 'blocked'> {
    const db = await this.db();
    let file = new File([rec.bytes], rec.name, { type: rec.type });
    if (!rec.compressed) {
      try {
        file = await this.deps.compress(file);
      } catch {
        // Couldn't re-encode (e.g. an odd format): send the original, ingest decides.
      }
      const bytes = await file.arrayBuffer();
      const updated: ItemRec = { ...rec, bytes, type: file.type, name: file.name, compressed: true };
      await req(db.transaction(ITEMS, 'readwrite').objectStore(ITEMS).put(updated));
      rec = updated;
    }

    let token = await this.deps.getToken(false);
    if (!token) return this.block();
    if (this.snap.blocked) this.snap = { ...this.snap, blocked: null };

    const form = () => {
      const f = new FormData();
      f.append('image', file, rec.name);
      if (rec.url) f.append('url', rec.url);
      if (rec.text) f.append('text', rec.text);
      return f;
    };

    let res: Response;
    try {
      res = await this.deps.send(form(), token);
      if (res.status === 401) {
        token = await this.deps.getToken(true);
        if (!token) return this.block();
        res = await this.deps.send(form(), token);
        if (res.status === 401) return this.block();
      }
    } catch {
      return 'retry';                 // network error or the request died while suspended
    }
    if (res.status === 429 || res.status >= 500) return 'retry';

    const body = await res.json().catch(() => null) as IngestResponse | ApiError<IngestErrorCode> | null;
    if (res.ok && body && !('error' in body)) {
      await this.finishItem(rec, b => {
        b.added += body.added;
        b.duplicates += body.duplicates;
        b.item_ids.push(...body.item_ids);
      });
      return 'ok';
    }
    if (res.ok) return 'retry';       // 2xx with an unreadable body: try again, dedupe protects us
    const err = body && 'error' in body ? body : null;
    await this.finishItem(rec, b => {
      b.failed.push({ name: rec.name, code: err?.error ?? 'internal', ...(err?.message ? { message: err.message } : {}) });
    });
    return 'ok';
  }

  private block(): 'blocked' {
    if (this.snap.blocked !== 'unauthorized') {
      this.snap = { ...this.snap, blocked: 'unauthorized' };
      this.emit({ type: 'blocked', code: 'unauthorized' });
    }
    return 'blocked';
  }

  /** Deletes the item and updates its batch in one transaction; announces the batch when complete. */
  private async finishItem(rec: ItemRec, update: (b: BatchRec) => void) {
    const db = await this.db();
    const tx = db.transaction([ITEMS, BATCHES], 'readwrite');
    const items = tx.objectStore(ITEMS), batches = tx.objectStore(BATCHES);
    const b = await req(batches.get(rec.batchId)) as BatchRec | undefined;
    const batch: BatchRec = b ?? {
      batchId: rec.batchId, total: 1, added: 0, duplicates: 0, item_ids: [], message: '', failed: [], createdAt: Date.now(),
    };
    update(batch);
    batch.message = summarise(batch);
    items.delete(rec.id);
    const finished = batch.added + batch.duplicates + batch.failed.length >= batch.total;
    if (finished) batches.delete(rec.batchId); else batches.put(batch);
    await new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
    if (finished) {
      const { createdAt: _createdAt, ...result } = batch;
      this.emit({ type: 'done', result });
    }
  }
}
