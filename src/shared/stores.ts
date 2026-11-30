// Store table from CONTRACTS.md §6. Owned by the lead. Runtime-neutral.
import type { StoreId } from './types.ts';

export interface StoreInfo {
  label: string;
  domain: string | null;
  searchUrl: (q: string) => string;
}

const enc = encodeURIComponent;
const google = (q: string, site?: string) =>
  `https://www.google.com/search?q=${enc(q)}${site ? `+site:${site}` : ''}`;

export const STORES: Record<StoreId, StoreInfo> = {
  myntra:        { label: 'Myntra',        domain: 'myntra.com',       searchUrl: q => `https://www.myntra.com/${enc(q.trim().toLowerCase().replace(/\s+/g, '-'))}` },
  nykaa:         { label: 'Nykaa',         domain: 'nykaa.com',        searchUrl: q => `https://www.nykaa.com/search/result/?q=${enc(q)}` },
  nykaa_fashion: { label: 'Nykaa Fashion', domain: 'nykaafashion.com', searchUrl: q => `https://www.nykaafashion.com/catalogsearch/result/?q=${enc(q)}` },
  ajio:          { label: 'AJIO',          domain: 'ajio.com',         searchUrl: q => `https://www.ajio.com/search/?text=${enc(q)}` },
  savana:        { label: 'Savana',        domain: 'savana.com',       searchUrl: q => google(q, 'savana.com') },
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

/** "Open in app" target, in the order CONTRACTS.md §6 defines. */
export function openLink(item: {
  link_url: string | null; link_suggested: string | null; link_confirmed: boolean;
  store: StoreId | null; brand: string | null; product_name: string | null;
}): string | null {
  if (item.link_url) return item.link_url;
  if (item.link_suggested && item.link_confirmed) return item.link_suggested;
  const q = [item.brand, item.product_name].filter(Boolean).join(' ');
  if (!q) return null;
  return STORES[item.store ?? 'other'].searchUrl(q);
}
