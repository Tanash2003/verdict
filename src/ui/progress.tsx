// Progress per screenshot (ux/PLAN.md step 1): Uploading → Reading details → Finding link → Ready.
// Client only: derived from the item's step statuses, refreshed by polling while anything is in flight.
import { useEffect, useRef, useState } from 'react';
import type { FeedItem, StepStatus } from '../shared/types.ts';

export type Stage = 'reading' | 'linking' | 'ready';

const busy = (s: StepStatus) => s === 'pending' || s === 'running';
// Older rows still pending are stuck, not in progress: the sweeps retry them quietly.
const FRESH_MS = 30 * 60_000;

export function itemStage(i: FeedItem): Stage {
  if (busy(i.extraction_status)) return 'reading';
  if (busy(i.link_status)) return 'linking';
  return 'ready';
}

export const inProgress = (i: FeedItem) =>
  i.status === 'active' && itemStage(i) !== 'ready' && Date.now() - Date.parse(i.created_at) < FRESH_MS;

/** "Ready · search link" when the last stage ended in a store search: that is done, not failed. */
export function stageLabel(i: FeedItem, stage: Stage): string {
  if (stage === 'reading') return 'Reading details…';
  if (stage === 'linking') return 'Finding link…';
  return i.link_url || i.link_suggested ? 'Ready' : 'Ready · search link';
}

/**
 * What a row should show: null once the item is settled. An item seen in progress shows its
 * full bar as "Ready" for a moment, then the bar fades and the normal brand and price take over.
 */
export function useItemProgress(i: FeedItem): { stage: Stage; label: string; leaving: boolean } | null {
  const stage = itemStage(i);
  const active = inProgress(i);
  const seen = useRef(active);
  const [phase, setPhase] = useState<'shown' | 'leaving' | 'gone'>(active ? 'shown' : 'gone');
  if (active) seen.current = true;

  useEffect(() => {
    if (active) { setPhase('shown'); return; }
    if (!seen.current) return;
    const t1 = setTimeout(() => setPhase('leaving'), 1600);
    const t2 = setTimeout(() => setPhase('gone'), 2000);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [active]);

  if (!active && phase === 'gone') return null;
  if (!active && !seen.current) return null;
  return { stage, label: stageLabel(i, stage), leaving: phase === 'leaving' };
}

/** Four thin segments: uploaded is always done here (the row exists), the rest fill as stages finish. */
export function StageBar({ stage, leaving }: { stage: Stage; leaving?: boolean }) {
  const filled = stage === 'reading' ? 1 : stage === 'linking' ? 2 : 4;
  return (
    <span className={`stage-bar ${leaving ? 'leaving' : ''}`} aria-hidden>
      {[0, 1, 2, 3].map(k => (
        <span key={k} className={k < filled ? 'on' : k === filled ? 'now' : ''} />
      ))}
    </span>
  );
}

/** Calls `refresh` every few seconds while `when` holds and the app is on screen. */
export function usePollWhile(when: boolean, refresh: () => void, everyMs = 3000) {
  const fn = useRef(refresh);
  fn.current = refresh;
  useEffect(() => {
    if (!when) return;
    const id = setInterval(() => { if (document.visibilityState === 'visible') fn.current(); }, everyMs);
    return () => clearInterval(id);
  }, [when, everyMs]);
}
