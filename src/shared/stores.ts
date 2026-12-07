// Store table from CONTRACTS.md §6. Owned by the lead. Runtime-neutral.
import type { StoreId } from './types.ts';

export interface StoreInfo {
  label: string;
  domain: string | null;
  searchUrl: (q: string) => string;
  /** Sells only its own label, so its search wants the product name without the brand. */
  houseBrand?: boolean;
}

const enc = encodeURIComponent;
const google = (q: string, site?: string) =>
  `https://www.google.com/search?q=${enc(q)}${site ? `+site:${site}` : ''}`;

export const STORES: Record<StoreId, StoreInfo> = {
  myntra:        { label: 'Myntra',        domain: 'myntra.com',       searchUrl: q => `https://www.myntra.com/${enc(q.trim().toLowerCase().replace(/\s+/g, '-'))}` },
  nykaa:         { label: 'Nykaa',         domain: 'nykaa.com',        searchUrl: q => `https://www.nykaa.com/search/result/?q=${enc(q)}` },
  nykaa_fashion: { label: 'Nykaa Fashion', domain: 'nykaafashion.com', searchUrl: q => `https://www.nykaafashion.com/catalogsearch/result/?q=${enc(q)}` },
  ajio:          { label: 'AJIO',          domain: 'ajio.com',         searchUrl: q => `https://www.ajio.com/search/?text=${enc(q)}` },
  savana:        { label: 'Savana',        domain: 'savana.com',       searchUrl: q => `https://www.savana.com/search/result/${enc(q)}`, houseBrand: true },
  amazon:        { label: 'Amazon',        domain: 'amazon.in',        searchUrl: q => `https://www.amazon.in/s?k=${enc(q)}` },
  flipkart:      { label: 'Flipkart',      domain: 'flipkart.com',     searchUrl: q => `https://www.flipkart.com/search?q=${enc(q)}` },
  tata_cliq:     { label: 'Tata CLiQ',     domain: 'tatacliq.com',     searchUrl: q => `https://www.tatacliq.com/search/?searchCategory=all&text=${enc(q)}` },
  meesho:        { label: 'Meesho',        domain: 'meesho.com',       searchUrl: q => `https://www.meesho.com/search?q=${enc(q)}` },
  instagram:     { label: 'Instagram',     domain: null,               searchUrl: q => google(q) },
  zara:          { label: 'Zara',          domain: 'zara.com/in',      searchUrl: q => `https://www.zara.com/in/en/search?searchTerm=${enc(q)}` },
  hm:            { label: 'H&M',           domain: 'hm.com',           searchUrl: q => `https://www2.hm.com/en_in/search-results.html?q=${enc(q)}` },
  uniqlo:        { label: 'Uniqlo',        domain: 'uniqlo.com/in',    searchUrl: q => `https://www.uniqlo.com/in/en/search?q=${enc(q)}` },
  other:         { label: 'Other',         domain: null,               searchUrl: q => google(q) },
};

/** Short store-search query: brand + first 6 words of the name, without "(One Size)"-style suffixes. */
export function searchQuery(brand: string | null, productName: string | null): string {
  const name = (productName ?? '').replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}&' -]+/gu, ' ').trim();
  const words = name.split(/\s+/).filter(Boolean).slice(0, 6).join(' ');
  return [brand, words].filter(Boolean).join(' ').trim();
}

/**
 * "Open in app" target (CONTRACTS.md §6, v1.2): a shared link_url, else link_suggested
 * (pipeline only sets it on a confident match), else the store's search results.
 * No confirmation step: when unsure, we show search results rather than a guess.
 */
export function openLink(item: {
  link_url: string | null; link_suggested: string | null;
  store: StoreId | null; brand: string | null; product_name: string | null;
  extraction_raw?: { store_name?: string | null; store_domain?: string | null } | null;
}): string | null {
  if (item.link_url) return item.link_url;
  if (item.link_suggested) return item.link_suggested;
  const store = STORES[item.store ?? 'other'];
  // Savana sells only Savana: search "sheer bodycon dress", not "Savana sheer bodycon dress".
  const name = store.houseBrand
    ? (item.product_name ?? '').replace(new RegExp(`^\\s*${store.label}\\b[\\s:·-]*`, 'i'), '')
    : item.product_name;
  const q = searchQuery(store.houseBrand ? null : item.brand, name);
  if (!q) return null;
  // v1.11: a shop outside the table (Westside, an Instagram shop's site) is searched on its own
  // domain when the screenshot showed one, else by its name.
  if (!store.domain) {
    const raw = item.extraction_raw;
    if (raw?.store_domain) return google(q, raw.store_domain);
    if (raw?.store_name) return google(`${raw.store_name} ${q}`);
  }
  return store.searchUrl(q);
}
