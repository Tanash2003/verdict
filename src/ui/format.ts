import { STORES } from '../shared/stores.ts';
import type { Category, FeedFilter, StoreId } from '../shared/types.ts';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export const formatPrice = (n: number | null) => (n == null ? null : inr.format(n));

export const shortDate = (iso: string | Date) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export const storeLabel = (s: StoreId | null) => (s && s !== 'other' ? STORES[s].label : null);

/**
 * The shop to show for an item (v1.11): the table's label for a known store, else the name the
 * AI read off the screenshot ("Westside"). For Instagram, the shop's own name when it was read.
 */
export function itemStoreName(i: { store: StoreId | null; extraction_raw?: { store_name?: string | null } | null }): string | null {
  const own = i.extraction_raw?.store_name ?? null;
  if (!i.store || i.store === 'other' || i.store === 'instagram') return own ?? storeLabel(i.store);
  return storeLabel(i.store);
}

/** Row title: "Zara · Linen shirt" (brand plus the first few words of the product name). */
export function itemTitle(brand: string | null, productName: string | null): string {
  const name = (productName ?? '').replace(/\([^)]*\)/g, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 4).join(' ');
  return [brand, name].filter(Boolean).join(' · ') || 'Saved item';
}

export const categoryLabel = (c: Category) => c[0].toUpperCase() + c.slice(1);

export function encodeFilter(f: FeedFilter): string {
  return encodeURIComponent(btoa(JSON.stringify(f)));
}

export function decodeFilter(raw: string | null): FeedFilter | null {
  if (!raw) return null;
  try {
    const f = JSON.parse(atob(raw)) as FeedFilter;
    return f && typeof f.kind === 'string' ? f : null;
  } catch {
    return null;
  }
}

export const feedHref = (f: FeedFilter) => `/feed?filter=${encodeFilter(f)}`;

/** "now", "5m", "3h", "2d", then "30 Nov". */
export function relativeTime(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return shortDate(iso);
}

export const commentCountLabel = (n: number) => (n === 0 ? 'Comment' : n === 1 ? '1 comment' : `${n} comments`);
