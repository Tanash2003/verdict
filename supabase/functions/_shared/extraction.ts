// Extraction prompt + schema (CONTRACTS.md §9).
// Runtime-neutral: no Deno or Node APIs. Used by supabase/functions/extract and scripts/spike.
// Owned by pipeline after Phase 0; changes to the schema go through the lead.

import { CATEGORIES, STORE_IDS } from './types.ts';
import type { ExtractionResult } from './types.ts';

export const EXTRACTION_MODEL = 'claude-haiku-5-5';
export const EXTRACTION_PROMPT_VERSION = 2;

export const EXTRACTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['brand', 'product_name', 'price_inr', 'mrp_inr', 'store', 'category', 'is_product', 'confidence'],
  properties: {
    brand: { type: ['string', 'null'] },
    product_name: { type: ['string', 'null'] },
    price_inr: { type: ['integer', 'null'] },
    mrp_inr: { type: ['integer', 'null'] },
    store: { type: 'string', enum: [...STORE_IDS] },
    category: { type: 'string', enum: [...CATEGORIES] },
    is_product: { type: 'boolean' },
    confidence: { type: 'number' },
  },
} as const;

export const EXTRACTION_SYSTEM = `You read screenshots of product pages from Indian shopping apps and return structured data.

Fields:
- brand: the brand exactly as the store shows it, in normal capitalisation (e.g. "H&M", "Libas", "Maybelline New York"). On Myntra and AJIO the brand is the bold line above the product name. On Nykaa and Nykaa Fashion it is the bold name with a ">" arrow above the title, and it also appears in the top header next to the round "N" logo. Savana only sells its own label, so on Savana the brand is "Savana". null if not visible.
- product_name: the product title as shown, without the brand prefix and without size/colour suffixes the store appends. Keep it short. null if not visible.
- price_inr: the listed selling price in whole rupees, as an integer: the large main price. If a price is struck through, that is the MRP, not the price. If the only price shown is labelled "MRP" and is not struck through, that MRP is the price. Ignore conditional prices: "Get it for ₹X", "with coupon", coupon badges, "best price", bank-offer and EMI figures are never the price. Ignore commas and the ₹ sign. null if no price is visible.
- mrp_inr: the struck-through MRP in whole rupees if one is shown, else null.
- store: which app or site this is, judged from the UI itself: logo, header, colour scheme, button labels, typography, URL bar.
  Cues: Myntra (pink/orange "M" logo, "WISHLIST" + pink "ADD TO BAG", "Rs." with "% OFF" in orange), Nykaa (pink, beauty-heavy, "Add to Bag" in pink), Nykaa Fashion (header with a back arrow, a round grey badge holding a black italic "N", then the brand name; "Try on" and "Wishlist" pills on the photo; tags like "GLOBAL STORE", "HIDDEN GEMS", "NEW ON NYKAA"; pink-gradient price box at the bottom with "Buy Now" and a black "Add to Bag"; it sells clothes, watches and accessories), AJIO (AJIO wordmark, dark grey/gold, "ADD TO BAG" in gold-brown; don't pick AJIO without seeing its wordmark or colours), Savana (often no logo on the product page: a purple promo strip across the bottom of the photo with yellow text such as "NOW PAY LESS" or "HOLIDAY SEASON SALE", a pink flower-shaped "COUPON ₹1000" badge, a short title like "Applique Bodycon Dress" with no brand line, "MRP ₹1,390" and "Inclusive of all taxes", "COLOR : Black", and a wide rounded yellow "ADD TO BAG" button), Amazon (amazon.in, yellow "Add to Cart", orange "Buy Now"), Flipkart (blue header, yellow/orange buttons), Tata CLiQ (black/magenta), Meesho (purple/magenta), Instagram (Instagram UI, a post or shop tab), Zara, H&M (red logo), Uniqlo (red square logo).
  Use "other" only when nothing identifies the store.
- category: one of ${CATEGORIES.join(', ')}. Kurtas, sarees, lehengas, salwar sets and anarkalis are "ethnic". Shirts, tees, blouses and crop tops are "tops". Jeans, trousers, skirts and shorts are "bottoms". Jackets, coats, blazers and shrugs are "outerwear". Makeup and fragrance are "beauty"; serums, moisturisers, sunscreen and cleansers are "skincare". Jewellery, watches, belts, sunglasses and hair accessories are "accessories". Nightwear, loungewear, lingerie and swimwear are "other".
- is_product: false if the screenshot isn't a product (e.g. a chat, a feed with many products and none in focus).
- confidence: 0 to 1, how sure you are of brand, price and store together.

If the screenshot shows a list of several products, describe the one that is most prominent. Never guess a price you cannot see.`;

export const EXTRACTION_USER_TEXT = 'Extract the product details from this screenshot.';

/** Validates and normalises a parsed model response. Throws on shape errors. */
export function normaliseExtraction(raw: unknown): ExtractionResult {
  if (!raw || typeof raw !== 'object') throw new Error('extraction: not an object');
  const r = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);
  const store = (STORE_IDS as readonly string[]).includes(r.store as string) ? (r.store as ExtractionResult['store']) : 'other';
  const category = (CATEGORIES as readonly string[]).includes(r.category as string)
    ? (r.category as ExtractionResult['category'])
    : 'other';
  const confidence = typeof r.confidence === 'number' ? Math.min(1, Math.max(0, r.confidence)) : 0;
  const mrp = int(r.mrp_inr);
  // Savana sells only its own label, so the brand is never in doubt.
  const brand = str(r.brand) ?? (store === 'savana' ? 'Savana' : null);
  return {
    brand,
    product_name: str(r.product_name),
    // If the only price on the page is the MRP (e.g. Myntra's "MRP ₹10,795" with no discount), that's the price.
    price_inr: int(r.price_inr) ?? mrp,
    mrp_inr: mrp,
    store,
    category,
    is_product: r.is_product !== false,
    confidence,
  };
}
