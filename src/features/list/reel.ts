// List/Archive → reel. URL: /feed?filter=<base64 FeedFilter>&start=<item id>.
// The list's exact ordered ids ride in history.state (store/category chips can't be expressed as a
// FeedFilter). history.state survives refresh; without it the reel shows the whole filter.
import type { FeedFilter, FeedItem } from '../../shared/types.ts';
import { feedHref } from '../../ui/format.ts';
import { navigate } from '../../ui/router.tsx';

export interface ReelState { reel: { ids: string[]; label: string } }

export function readReelState(): ReelState['reel'] | null {
  const s = history.state as Partial<ReelState> | null;
  return s?.reel && Array.isArray(s.reel.ids) ? s.reel : null;
}

const scrollMemory = new Map<string, number>();
const scrollEl = () => document.querySelector<HTMLElement>('.app-main');

export function openReel(filter: FeedFilter, start: string, ids: string[], label: string) {
  scrollMemory.set(location.pathname, scrollEl()?.scrollTop ?? 0);
  const state: ReelState = { reel: { ids, label } };
  navigate(`${feedHref(filter)}&start=${encodeURIComponent(start)}`, { state });
}

/** Put the list back where it was before the reel opened. */
export function restoreScroll(path: string) {
  const top = scrollMemory.get(path);
  if (top == null) return;
  scrollMemory.delete(path);
  requestAnimationFrame(() => { const el = scrollEl(); if (el) el.scrollTop = top; });
}

/** Order fetched items like the list did; fall back to everything if none match. */
export function orderByIds(items: FeedItem[], ids: string[]): FeedItem[] {
  const byId = new Map(items.map(i => [i.id, i]));
  const picked = ids.map(id => byId.get(id)).filter((i): i is FeedItem => !!i);
  return picked.length ? picked : items;
}
