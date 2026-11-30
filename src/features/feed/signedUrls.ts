// Signed URLs for the private `items` bucket (CONTRACTS §7): 1 hour, batched with createSignedUrls.
import { useEffect, useReducer } from 'react';
import { supabase } from '../../shared/supabase.ts';

const TTL_S = 3600;
const cache = new Map<string, { url: string; exp: number }>();
const inflight = new Set<string>();
const listeners = new Set<() => void>();

export function peekSignedUrl(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  const hit = cache.get(path);
  return hit && hit.exp > Date.now() ? hit.url : undefined;
}

async function fetchMissing(paths: string[]) {
  const missing = [...new Set(paths)].filter(p => !inflight.has(p) && !peekSignedUrl(p));
  if (!missing.length) return;
  missing.forEach(p => inflight.add(p));
  try {
    for (let i = 0; i < missing.length; i += 100) {
      const chunk = missing.slice(i, i + 100);
      const { data } = await supabase.storage.from('items').createSignedUrls(chunk, TTL_S);
      const exp = Date.now() + (TTL_S - 300) * 1000;
      data?.forEach(d => { if (d.signedUrl && d.path) cache.set(d.path, { url: d.signedUrl, exp }); });
    }
  } finally {
    missing.forEach(p => inflight.delete(p));
    listeners.forEach(l => l());
  }
}

/** Requests signed URLs for `paths`; returns a reader over the whole cache. */
export function useSignedUrls(paths: (string | null | undefined)[]) {
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const wanted = paths.filter((p): p is string => !!p);
  const key = wanted.join('|');
  useEffect(() => {
    listeners.add(bump);
    return () => { listeners.delete(bump); };
  }, []);
  useEffect(() => { void fetchMissing(key ? key.split('|') : []); }, [key]);
  return peekSignedUrl;
}
