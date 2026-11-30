import { STORES } from '../shared/stores.ts';
import type { Category, FeedFilter, StoreId } from '../shared/types.ts';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export const formatPrice = (n: number | null) => (n == null ? null : inr.format(n));

export const shortDate = (iso: string | Date) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export const storeLabel = (s: StoreId | null) => (s && s !== 'other' ? STORES[s].label : null);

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
