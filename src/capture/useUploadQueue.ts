// Live view of the persistent upload queue, for "N still to save" banners and the like.
import { useEffect, useState } from 'react';
import type { QueueSnapshot } from './queue.ts';
import { getUploadQueue, progressLabel } from './upload.ts';

export interface UploadQueueView extends QueueSnapshot {
  /** "Saving 3 of 10 · keep Verdict open" while there is work, else null. */
  label: string | null;
  /** Kick the queue (e.g. a "Retry" button). It also resumes on its own. */
  resume: () => void;
}

export function useUploadQueue(): UploadQueueView {
  const q = getUploadQueue();
  const [snap, setSnap] = useState<QueueSnapshot>(() => q.snapshot());
  useEffect(() => q.subscribe(e => { if (e.type === 'change') setSnap(e.snapshot); }), [q]);
  return {
    ...snap,
    label: snap.current ? progressLabel(snap.current) : snap.pending ? `${snap.pending} still to save · keep Verdict open` : null,
    resume: () => { void q.resume(); },
  };
}
