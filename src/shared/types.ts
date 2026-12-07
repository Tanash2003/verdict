// Shared types. Owned by the lead. Must match CONTRACTS.md §2 and §5.
// Runtime-neutral: imported by the React app and (via supabase/functions/_shared/types.ts) by Edge Functions.

export const CATEGORIES = [
  'tops', 'bottoms', 'dresses', 'ethnic', 'outerwear', 'footwear',
  'bags', 'accessories', 'beauty', 'skincare', 'other',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const STORE_IDS = [
  'myntra', 'nykaa', 'nykaa_fashion', 'ajio', 'savana', 'amazon', 'flipkart',
  'tata_cliq', 'meesho', 'instagram', 'zara', 'hm', 'uniqlo', 'other',
] as const;
export type StoreId = (typeof STORE_IDS)[number];

export const REASON_CHIPS = {
  buy_it: 'Buy it',
  overpriced: 'Overpriced',
  have_similar: 'Have similar',
  wrong_colour: 'Wrong colour',
  not_your_style: 'Not your style',
} as const;
export type ReasonChip = keyof typeof REASON_CHIPS;

export type MemberRole = 'adder' | 'reviewer';
export type ItemStatus = 'active' | 'bought' | 'dropped';
export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';
export type Verdict = 'yes' | 'no';

export interface Space {
  id: string;
  pairing_code: string;
  created_at: string;
}

export interface Member {
  user_id: string;
  space_id: string;
  display_name: string;
  role: MemberRole;
  created_at: string;
}

export interface Item {
  id: string;
  space_id: string;
  added_by: string;
  image_path: string | null;
  thumb_path: string;
  clean_image_path: string | null;
  phash: string | null;
  duplicate_of: string | null;
  shared_text: string | null;
  link_url: string | null;
  link_suggested: string | null;
  link_confirmed: boolean;
  store: StoreId | null;
  brand: string | null;
  product_name: string | null;
  price_inr: number | null;
  category: Category | null;
  extraction_confidence: number | null;
  extraction_raw: ExtractionResult | null;
  dedupe_status: StepStatus;
  extraction_status: StepStatus;
  link_status: StepStatus;
  og_status: StepStatus;
  step_attempts: number;
  last_error: string | null;
  status: ItemStatus;
  archived_at: string | null;
  notified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Review {
  id: string;
  item_id: string;
  reviewer_id: string;
  verdict: Verdict;
  reasons: ReasonChip[];
  /** Deprecated in v1.3: comments live in the `comments` table. Don't read or write it. */
  comment: string | null;
  created_at: string;
  updated_at: string;
}

export interface Shortlist {
  id: string;
  space_id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface ShortlistItem {
  shortlist_id: string;
  item_id: string;
  added_at: string;
}

export interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  created_at: string;
}

/** Row shape returned by the get_feed RPC. */
export interface FeedItem extends Item {
  /** All reviews on this item (at most one per member). */
  reviews: Review[];
  /** Shortlists this item belongs to. */
  shortlist_ids: string[];
  /** v1.3: number of comments in the item's thread, and when the latest was posted. */
  comment_count: number;
  last_comment_at: string | null;
}

/** v1.3: one message in an item's comment thread. Either member may post. */
export interface Comment {
  id: string;
  item_id: string;
  space_id: string;
  author_id: string;
  body: string;
  created_at: string;
}

export type FeedFilter =
  | { kind: 'unreviewed' }
  | { kind: 'all' }
  | { kind: 'shortlist'; shortlistId: string }
  | { kind: 'store'; store: StoreId }
  | { kind: 'category'; category: Category }
  | { kind: 'verdict'; verdict: Verdict | 'pending' }
  | { kind: 'archive' };

export interface ItemCounts {
  unreviewed: number;
  approved: number;
  rejected: number;
  pending: number;
  archived: number;
}

// ---- Extraction (CONTRACTS.md §9) ----
export interface ExtractionResult {
  brand: string | null;
  product_name: string | null;
  price_inr: number | null;
  mrp_inr: number | null;
  store: StoreId;
  /** v1.11: the shop's own name as shown ("Westside"), mainly for store 'other'. Absent on older rows. */
  store_name?: string | null;
  /** v1.11: the shop's web domain when one is visible on screen ("westside.com"). Absent on older rows. */
  store_domain?: string | null;
  category: Category;
  is_product: boolean;
  confidence: number;
}

// ---- Edge Function shapes (CONTRACTS.md §8) ----
export type ApiError<C extends string> = { error: C; message?: string };

export interface IngestResponse {
  added: number;
  duplicates: number;
  item_ids: string[];
  /** Ready-to-show line, e.g. "4 added, 1 already saved" (CONTRACTS v1.1). */
  message: string;
}
export type IngestErrorCode =
  | 'unauthorized' | 'no_image' | 'too_many_images'
  | 'image_too_large' | 'unsupported_type' | 'internal';

export type InternalJobRequest = { item_id: string } | { sweep: true };
export interface InternalJobResponse {
  processed: number;
  failed: number;
}
export interface CleanupResponse {
  cleaned: number;
}

export interface PushPayload {
  title: string;
  body: string;
  url: '/' | '/feed' | '/list' | `/item/${string}`;
}

// ---- RPC shapes (CONTRACTS.md §4) ----
export interface CreateSpaceResult { space_id: string; pairing_code: string }
export interface JoinSpaceResult { space_id: string; role: MemberRole }
export interface RotateUploadTokenResult { token: string }
