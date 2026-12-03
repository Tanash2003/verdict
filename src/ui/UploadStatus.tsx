import { useEffect, useRef } from 'react';
import { useUploadQueue } from '../capture/index.ts';

/** "Saving 3 of 10 · keep Verdict open" while the resumable upload queue is working. */
export function UploadStatus({ onSettled }: { onSettled?: () => void }) {
  const q = useUploadQueue();
  const wasBusy = useRef(false);
  const busy = q.pending > 0 || q.active;

  useEffect(() => {
    if (wasBusy.current && !busy) onSettled?.();
    wasBusy.current = busy;
  }, [busy, onSettled]);

  if (q.blocked === 'unauthorized') {
    return <div className="banner" role="status"><span>Uploads paused · signed out</span></div>;
  }
  if (!q.label) return null;
  return (
    <div className="banner" role="status" aria-live="polite">
      <span>{q.label}</span>
      {!q.active && q.pending > 0 && <button className="btn btn-sm" onClick={q.resume}>Resume</button>}
    </div>
  );
}
