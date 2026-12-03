// Confident-match rule for link_suggested (CONTRACTS v1.2, §8.3). Runtime-neutral, no I/O.
// When in doubt this returns null and the client opens the store's search results instead.

export type SerperOrganic = {
  title?: string; link?: string; snippet?: string;
  price?: number | string; priceRange?: string;
  attributes?: Record<string, string>;
  richSnippet?: unknown;
};

export type MatchTarget = {
  brand: string | null;
  product_name: string | null;
  price_inr: number | null;
  mrp_inr: number | null;
  domain: string;
};

export type MatchVerdict = { url: string; reason: string } | { url: null; reason: string };

// Words that say nothing about which product it is.
const STOP = new Set([
  'buy', 'online', 'india', 'at', 'best', 'price', 'shop', 'the', 'a', 'an', 'and', 'or', 'with', 'for', 'of',
  'in', 'on', 'by', 'to', 'from', 'women', 'womens', 'woman', 'ladies', 'men', 'mens', 'man', 'girls', 'boys',
  'unisex', 'size', 'one', 'free', 'exclusive', 'new', 'pack',
]);

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/['’`]/g, '').replace(/&/g, ' and ');

/** Significant words: lowercase, punctuation and bracketed asides dropped, stopwords removed. */
export function words(s: string | null | undefined): string[] {
  if (!s) return [];
  return norm(s.replace(/\([^)]*\)/g, ' ')).split(/[^a-z0-9]+/).filter(w => w && !STOP.has(w));
}

/** Rupee amounts in free text: "₹1,500", "Rs. 990", "MRP ₹10,795", "₹. 8,613". */
export function rupees(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/(?:₹|rs\.?|inr)\s*\.?\s*(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?/gi)) {
    const n = Number(m[1].replace(/,/g, ''));
    if (n > 0) out.push(n);
  }
  return out;
}

function priceEvidence(o: SerperOrganic): number[] {
  const bits: string[] = [o.snippet ?? ''];
  if (o.price != null) bits.push(`₹${o.price}`);
  if (o.priceRange) bits.push(o.priceRange.includes('₹') ? o.priceRange : `₹${o.priceRange}`);
  if (o.attributes) bits.push(...Object.entries(o.attributes).map(([k, v]) => `${k} ${v}`));
  if (o.richSnippet) bits.push(JSON.stringify(o.richSnippet));
  return [...new Set(bits.flatMap(rupees))];
}

const GENERIC_BELOW = 5; // significant name words
const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(2, b * 0.01);

function onDomain(url: string, domain: string): boolean {
  try {
    const u = new URL(url);
    const [host, ...path] = domain.split('/');
    const hostOk = u.hostname === host || u.hostname.endsWith(`.${host}`);
    return hostOk && (path.length === 0 || u.pathname.toLowerCase().startsWith(`/${path.join('/')}`));
  } catch { return false; }
}

function judge(o: SerperOrganic, t: MatchTarget): MatchVerdict {
  const url = o.link ?? '';
  if (!onDomain(url, t.domain)) return { url: null, reason: 'not on store domain' };
  const title = o.title ?? '';
  let slug = '';
  try { const u = new URL(url); slug = `${u.hostname} ${decodeURIComponent(u.pathname)}`; } catch { /* keep empty */ }
  const titleWords = new Set(words(title));
  const haystack = new Set([...titleWords, ...words(slug)]);

  // Brand: in the title or the URL (own-label stores like savana.com carry it in the hostname).
  const brandWords = words(t.brand);
  if (brandWords.length && !brandWords.every(w => haystack.has(w))) return { url: null, reason: 'brand missing' };

  // Nearly all of the product name's significant words: at most 1 missing per 8.
  const nameWords = [...new Set(words(t.product_name))];
  if (!nameWords.length) return { url: null, reason: 'no product name' };
  const missing = nameWords.filter(w => !haystack.has(w));
  if (missing.length > Math.floor(nameWords.length / 8)) return { url: null, reason: `name words missing: ${missing.join(' ')}` };

  // Extra words in the title usually mean a sibling product ("Air Force 1 '07 Essential").
  const known = new Set([...nameWords, ...brandWords, ...words(t.domain.split('.')[0])]);
  const extras = [...titleWords].filter(w => !known.has(w));

  // Short names ("Patchwork Top", "Lace Up Bodycon Dress") are shared by many products.
  const generic = nameWords.length < GENERIC_BELOW;
  const shown = priceEvidence(o);
  const ours = [t.price_inr, t.mrp_inr].filter((n): n is number => typeof n === 'number' && n > 0);
  let priceOk = false;
  if (shown.length) {
    if (!ours.length) return { url: null, reason: 'result shows a price, ours unknown' };
    if (!shown.some(s => ours.some(p => close(s, p)))) return { url: null, reason: `price differs (₹${shown.join('/₹')})` };
    priceOk = true;
  } else if (generic) {
    return { url: null, reason: 'generic name, no price to confirm' };
  }
  // Generic names need an exact title; specific names with a matching price may carry one extra word.
  const allowed = !generic && priceOk ? 1 : 0;
  if (extras.length > allowed) return { url: null, reason: `title has extra words: ${extras.join(' ')}` };
  return { url, reason: priceOk ? 'name and price match' : 'specific name matches exactly' };
}

/** First confident result, or null with the reason the best candidate failed. */
export function pickConfident(results: SerperOrganic[], t: MatchTarget): MatchVerdict {
  let firstReason = 'no results';
  for (const o of results.slice(0, 8)) {
    const v = judge(o, t);
    if (v.url) return v;
    if (firstReason === 'no results' && v.reason !== 'not on store domain') firstReason = v.reason;
  }
  return { url: null, reason: firstReason === 'no results' && results.length ? 'no result on store domain' : firstReason };
}
