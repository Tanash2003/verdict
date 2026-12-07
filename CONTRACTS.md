# Verdict contracts

The single source of truth for every interface between folders. Nobody codes against anything that isn't written here. Changes go through the lead: message the lead with the change and the reason, and wait for this file to be updated before relying on it.

Contract version: **1** (bump on every change, note it in the changelog at the bottom).

---

## 1. Glossary

- **Space**: the shared container for the two members. Exactly one per pair.
- **Member**: an anonymous Supabase auth user joined to a space. Role `adder` (her) or `reviewer` (Tanash). Role only sets defaults and notification routing; both can use every screen.
- **Item**: one saved product. The screenshot is the item. Everything else is enrichment.
- **Active item**: `status = 'active' and duplicate_of is null`.

---

## 2. SQL schema

Backend turns this into migrations under `supabase/migrations/`. Column names and types are binding; indexes and policy bodies are backend's call as long as the access rules in §3 hold.

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;

create type member_role   as enum ('adder', 'reviewer');
create type item_status   as enum ('active', 'bought', 'dropped');
create type step_status   as enum ('pending', 'running', 'done', 'failed', 'skipped');
create type verdict       as enum ('yes', 'no');
create type item_category as enum (
  'tops','bottoms','dresses','ethnic','outerwear','footwear',
  'bags','accessories','beauty','skincare','other'
);

create table spaces (
  id            uuid primary key default gen_random_uuid(),
  pairing_code  text not null unique,          -- 6 chars, A-Z2-9 without I,O,1,0
  created_at    timestamptz not null default now()
);

create table members (
  user_id            uuid primary key references auth.users(id) on delete cascade,
  space_id           uuid not null references spaces(id) on delete cascade,
  display_name       text not null,
  role               member_role not null,
  upload_token_hash  text unique,              -- sha256 hex of the plaintext token; null = no token
  created_at         timestamptz not null default now()
);
-- At most 2 members per space (enforced in join_space).

create table items (
  id                     uuid primary key default gen_random_uuid(),
  space_id               uuid not null references spaces(id) on delete cascade,
  added_by               uuid not null references members(user_id),
  image_path             text,                 -- null after archive cleanup
  thumb_path             text not null,
  clean_image_path       text,                 -- og:image copy, optional
  phash                  text,                 -- 16 hex chars (64-bit dHash)
  duplicate_of           uuid references items(id) on delete set null,
  shared_text            text,                 -- raw text/URL the Shortcut passed along
  link_url               text,                 -- URL she shared (trusted)
  link_suggested         text,                 -- Serper top hit (untrusted until confirmed)
  link_confirmed         boolean not null default false,
  store                  text,                 -- a StoreId from §6, or null
  brand                  text,
  product_name           text,
  price_inr              integer,              -- whole rupees, the price actually payable
  category               item_category,
  extraction_confidence  real,                 -- 0..1
  extraction_raw         jsonb,                -- full model JSON, for debugging
  dedupe_status          step_status not null default 'pending',
  extraction_status      step_status not null default 'pending',
  link_status            step_status not null default 'pending',
  og_status              step_status not null default 'pending',
  step_attempts          integer not null default 0,
  last_error             text,
  status                 item_status not null default 'active',
  archived_at            timestamptz,          -- set when status leaves 'active'
  notified_at            timestamptz,          -- included in a "new items" push
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create table reviews (
  id           uuid primary key default gen_random_uuid(),
  item_id      uuid not null references items(id) on delete cascade,
  reviewer_id  uuid not null references members(user_id) on delete cascade,
  verdict      verdict not null,
  reasons      text[] not null default '{}',   -- values from ReasonChip in §5
  comment      text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (item_id, reviewer_id)
);

create table shortlists (
  id          uuid primary key default gen_random_uuid(),
  space_id    uuid not null references spaces(id) on delete cascade,
  name        text not null,                   -- default 'Shortlist · 30 Nov' (set by client)
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table shortlist_items (
  shortlist_id  uuid not null references shortlists(id) on delete cascade,
  item_id       uuid not null references items(id) on delete cascade,
  added_at      timestamptz not null default now(),
  primary key (shortlist_id, item_id)
);

create table push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references members(user_id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now()
);

create table notification_state (
  space_id                 uuid primary key references spaces(id) on delete cascade,
  queue_cleared_pending    boolean not null default false, -- reviewer just hit zero unreviewed
  queue_cleared_at         timestamptz
);
```

`updated_at` columns are maintained by a trigger. Setting `items.status` to `bought` or `dropped` sets `archived_at = now()` via trigger; setting it back to `active` clears it.

---

## 3. Access rules (RLS)

- Every table has RLS on. A signed-in user sees and writes rows only in the space they are a member of (helper: `my_space_id()` returning the caller's `space_id`).
- `members`: read all members of own space; update only own `display_name`. `upload_token_hash` is never selectable by clients (exclude via a column grant or a view).
- `items`: select, update in own space. Clients may update only `status`, `link_confirmed`, `link_url`. Insert and delete are service role only (via `ingest` and `cleanup`).
- `reviews`: select in own space; insert/update/delete only where `reviewer_id = auth.uid()`.
- `shortlists`, `shortlist_items`: full CRUD in own space.
- `push_subscriptions`: insert/delete own rows only.
- `notification_state`: service role only.
- Storage bucket `items` is private. Signed-in members can read objects under `{their space_id}/`. Writes are service role only.

---

## 4. RPCs (Postgres functions, called with `supabase.rpc`)

| Function | Args | Returns | Notes |
|---|---|---|---|
| `create_space` | `p_display_name text, p_role member_role` | `{ space_id uuid, pairing_code text }` | Caller must not already be a member. |
| `join_space` | `p_pairing_code text, p_display_name text` | `{ space_id uuid, role member_role }` | Case-insensitive code. Role = the opposite of the existing member's. Error `space_full` if 2 members, `bad_code` if unknown. |
| `rotate_upload_token` | none | `{ token text }` | Plaintext returned once; only the sha256 is stored. Format `vt_` + 32 url-safe random chars. |
| `get_feed` | `p_filter jsonb` (a `FeedFilter`, §5) | `setof FeedItem` (§5) | Ordered oldest first for `unreviewed`, newest first otherwise. Returns only active, non-duplicate items unless the filter says otherwise. |
| `item_counts` | none | `{ unreviewed int, approved int, rejected int, pending int, archived int }` | "unreviewed" is relative to the caller. |

After a review insert where the reviewer's unreviewed count becomes 0, a trigger sets `notification_state.queue_cleared_pending = true`.

---

## 5. Shared TypeScript types

Lives in `src/shared/types.ts` (lead owns it). Edge Functions import the same file through `supabase/functions/_shared/types.ts`, which re-exports it. See that file for the code; it must stay identical in meaning to the SQL above.

Key unions (copied here so this file stands alone):

- `Category` = the 11 values of `item_category`.
- `StoreId` = `'myntra' | 'nykaa' | 'nykaa_fashion' | 'ajio' | 'savana' | 'amazon' | 'flipkart' | 'tata_cliq' | 'meesho' | 'instagram' | 'zara' | 'hm' | 'uniqlo' | 'other'`.
- `ReasonChip` = `'buy_it' | 'overpriced' | 'have_similar' | 'wrong_colour' | 'not_your_style'`. Labels: "Buy it", "Overpriced", "You have something similar", "Wrong colour", "Not your style".
- `FeedFilter` =
  `{ kind: 'unreviewed' }` (default for the reviewer) |
  `{ kind: 'all' }` |
  `{ kind: 'shortlist', shortlistId }` |
  `{ kind: 'store', store: StoreId }` |
  `{ kind: 'category', category: Category }` |
  `{ kind: 'verdict', verdict: 'yes' | 'no' | 'pending' }` |
  `{ kind: 'archive' }`.
- "Verdict" of an item for list grouping = the reviewer-role member's review: `yes` → Approved, `no` → Rejected, none → Pending.

---

## 6. Stores

| StoreId | Domain for Serper `site:` | Search URL fallback (`{q}` = url-encoded `brand product_name`) |
|---|---|---|
| myntra | myntra.com | `https://www.myntra.com/{q-hyphenated}` |
| nykaa | nykaa.com | `https://www.nykaa.com/search/result/?q={q}` |
| nykaa_fashion | nykaafashion.com | `https://www.nykaafashion.com/catalogsearch/result/?q={q}` |
| ajio | ajio.com | `https://www.ajio.com/search/?text={q}` |
| savana | savana.com | `https://www.google.com/search?q={q}+site:savana.com` |
| amazon | amazon.in | `https://www.amazon.in/s?k={q}` |
| flipkart | flipkart.com | `https://www.flipkart.com/search?q={q}` |
| tata_cliq | tatacliq.com | `https://www.tatacliq.com/search/?searchCategory=all&text={q}` |
| meesho | meesho.com | `https://www.meesho.com/search?q={q}` |
| instagram | (none) | `https://www.google.com/search?q={q}` |
| zara | zara.com/in | `https://www.zara.com/in/en/search?searchTerm={q}` |
| hm | hm.com | `https://www2.hm.com/en_in/search-results.html?q={q}` |
| uniqlo | uniqlo.com/in | `https://www.uniqlo.com/in/en/search?q={q}` |
| other / null | (none) | `https://www.google.com/search?q={q}` |

The table lives in code as `STORES` in `src/shared/stores.ts` (lead owns it). The "Open in app" link on a card is, in order: `link_url`, then `link_suggested` if `link_confirmed`, then the fallback search URL. On iOS, https links to these domains open the store's app when it's installed (universal links), so no custom schemes are needed.

---

## 7. Storage paths

Bucket `items` (private):

- Full image: `{space_id}/{item_id}/full.{jpg|webp}`
- Thumbnail: `{space_id}/{item_id}/thumb.jpg` (300 px wide, JPEG q70, target ~20 KB)
- Clean product photo: `{space_id}/{item_id}/clean.jpg`

Clients read via signed URLs (1 hour) created in batches with `createSignedUrls`. The feed requests full images only for the current item and the next two. Lists request thumbnails only.

---

## 8. Edge Functions

All functions return JSON. Errors are `{ error: ErrorCode, message?: string }` with a 4xx/5xx status. `ErrorCode` values are listed per function. Internal calls (function to function, and pg_cron via pg_net) authenticate with `Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>`.

### 8.1 `ingest` — POST `/functions/v1/ingest`

Auth, one of:
- `x-upload-token: vt_...` (the iOS Shortcut), or
- `Authorization: Bearer <user JWT>` (the in-app picker).

Body: `multipart/form-data`
- `image` (1..20 files; repeat the field for several). JPEG, PNG, HEIC-converted-to-JPEG, or WebP. Max 8 MB each. Required.
- `url` (optional, string). If present it applies to every image in the request and becomes `link_url`.
- `text` (optional, string). Stored as `shared_text`; if it contains an http(s) URL and `url` is absent, the first URL is used as `url`.

Behaviour, per image, synchronously before responding: store full image as-is (client already resized), create thumbnail, compute dHash, run dedupe against the space's active items (Hamming distance ≤ 6 → set `duplicate_of`, `dedupe_status='done'`), insert item row. Then respond, and in the background (`EdgeRuntime.waitUntil`) call `extract` for each non-duplicate item.

Response `200`:
```json
{ "added": 4, "duplicates": 1, "item_ids": ["uuid", "..."] }
```
`added` counts non-duplicate items. The Shortcut displays `"{added} added"` (and `", {duplicates} already saved"` when > 0).

Errors: `401 unauthorized`, `400 no_image`, `400 too_many_images`, `413 image_too_large`, `415 unsupported_type`, `500 internal`.

### 8.2 `extract` — POST `/functions/v1/extract` (internal)

Body: `{ "item_id": "uuid" }` or `{ "sweep": true }`. Sweep picks up to 10 items where `extraction_status in ('pending','failed') and step_attempts < 5 and created_at > now() - interval '7 days'`, oldest first.

Behaviour: set `running`, send the full image to the vision model (§9), write `brand, product_name, price_inr, store, category, extraction_confidence, extraction_raw`, set `done`. On error: `failed`, increment `step_attempts`, write `last_error`. Then call `link` for the item. Idempotent: re-running overwrites the same columns.

Response: `{ "processed": 1, "failed": 0 }`.

### 8.3 `link` — POST `/functions/v1/link` (internal)

Body: `{ "item_id": "uuid" }` or `{ "sweep": true }`.

Behaviour:
1. If `link_url` is set: `link_status='skipped'`.
2. Else if brand or product_name is known and the store has a domain: Serper query `"<brand> <product_name>" site:<domain>`, top organic result → `link_suggested`, `link_status='done'`. No result → `done` with `link_suggested` null.
3. Else `link_status='skipped'`.
4. og:image: if `link_url` (or confirmed `link_suggested`) exists, fetch it with a 5 s timeout and a mobile Safari user agent, read `og:image`, download (≤ 2 MB), resize to 1080 wide, store as `clean.jpg`, `og_status='done'`. Any failure → `og_status='failed'` and move on. No URL → `skipped`. Nothing ever waits on this.

Response: `{ "processed": 1, "failed": 0 }`.

### 8.4 `notify` — POST `/functions/v1/notify` (internal, pg_cron every 2 minutes)

- **New items**: per space, if there are items with `notified_at is null`, `duplicate_of is null`, added by the adder, and the newest of them is older than 10 minutes, send one push to the reviewer: title `Verdict`, body `"{n} new items from {adder display_name}"` (or `"1 new item from ..."`). Set `notified_at` on those items.
- **Queue cleared**: if `queue_cleared_pending` and `queue_cleared_at` is older than 10 minutes and the reviewer still has 0 unreviewed, send the adder `"{reviewer display_name} reviewed everything"`, clear the flag.
- Remove subscriptions that return 404/410.

Push payload (JSON, read by the service worker): `{ "title": string, "body": string, "url": "/" | "/feed" | "/list" }`.

### 8.5 `cleanup` — POST `/functions/v1/cleanup` (internal, pg_cron daily 03:00 IST)

Deletes `full.*` and `clean.jpg` for items whose `archived_at < now() - interval '30 days'` and `image_path is not null`, then nulls `image_path` and `clean_image_path`. Keeps thumbnails and metadata. Response `{ "cleaned": n }`.

### 8.6 Cron schedule (backend owns)

| Job | Schedule | Target |
|---|---|---|
| extract sweep | every 5 min | `extract {sweep:true}` |
| link sweep | every 5 min | `link {sweep:true}` |
| notify | every 2 min | `notify` |
| cleanup | `30 21 * * *` (03:00 IST) | `cleanup` |

---

## 9. Extraction

Model: `claude-haiku-5-5` via the Anthropic SDK, structured output (`output_config.format` with the JSON schema below), `effort: "low"`. The prompt and schema live in `supabase/functions/_shared/extraction.ts`, which must stay runtime-neutral (no Deno or Node APIs) so the spike script and the Edge Function share it.

Output JSON schema (every field required, nullable where shown):

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["brand","product_name","price_inr","mrp_inr","store","category","is_product","confidence"],
  "properties": {
    "brand":        { "type": ["string","null"] },
    "product_name": { "type": ["string","null"] },
    "price_inr":    { "type": ["integer","null"], "description": "Selling price actually payable, whole rupees" },
    "mrp_inr":      { "type": ["integer","null"], "description": "Struck-through MRP if shown" },
    "store":        { "type": "string", "enum": ["myntra","nykaa","nykaa_fashion","ajio","savana","amazon","flipkart","tata_cliq","meesho","instagram","zara","hm","uniqlo","other"] },
    "category":     { "type": "string", "enum": ["tops","bottoms","dresses","ethnic","outerwear","footwear","bags","accessories","beauty","skincare","other"] },
    "is_product":   { "type": "boolean", "description": "false if the screenshot isn't a product" },
    "confidence":   { "type": "number", "description": "0..1, overall" }
  }
}
```

`mrp_inr` and `is_product` are stored only in `extraction_raw`. Accuracy bar (spike, 20 samples): brand and price correct on ≥ 18, store correct on ≥ 19.

---

## 10. Client routes

`/` (redirects by role: reviewer → `/feed`, adder → `/list`), `/onboarding`, `/pair`, `/feed?filter=<base64 FeedFilter>`, `/list`, `/shortlists`, `/archive`, `/item/:id`, `/settings` (display name, upload token rotate + Shortcut link, notification toggle).

---

## Changelog

- v1 (2026-12-01): initial contracts.
- v1.11 (2026-12-07), any-store recognition (§9, prompt v3; no schema change): `ExtractionResult` gains `store_name` (the shop's name read off the screen, e.g. "Westside"; for Instagram the shop's account name) and `store_domain` (lowercase host, only when an address is visible). Both live in `items.extraction_raw`; older rows lack them. `store` and its recognition cues are unchanged, so known stores still map to their ids. `link` searches `store_domain` when the store has no table domain. The app shows `store_name` for 'other' and Instagram items ("₹1,334 · Westside", "Find on Westside"), and their store search is Google with `site:<store_domain>`, else `<store_name> <query>`.
- v1.10 (2026-12-07), client only (§6): Savana sells only its own label, so its store search drops the brand (and a leading "Savana" in the product name): `savana.com/search/result/sheer bodycon dress`. `StoreInfo` gains optional `houseBrand`.
- v1.9 (2026-12-07), progress per screenshot (`ux/PLAN.md` step 1, client only): a List row whose item is under 30 minutes old and still has `extraction_status` or `link_status` pending/running shows a four-segment bar on its thumbnail (uploaded, reading details, finding link, ready) and the stage in place of price and store ("Reading details…", "Finding link…"). The last stage ends as "Ready", or "Ready · search link" when there is no `link_url`/`link_suggested`, which is not a failure; the bar then fades. `failed` and `skipped` count as finished. While uploads or processing are in flight the List re-reads `get_feed` every 3 s, so rows appear one by one; the reel re-reads in-flight items by id and merges only pipeline fields, and its card shows "Reading details…" until extraction finishes. The upload banner adds "· N still reading".
- v1.8 (2026-12-06), from the UX review (client only): every iPhone browser except Safari and Chrome gets the "Open this in Safari" page with Copy link (the link keeps `?code=`). Version A's explainer reads "Screenshot anything you're thinking of buying. / A friend says yes or no. / You buy it or drop it." New route `/welcome`: a three-screen first-run tutorial per role, shown after the Pair screen; Settings replays it with `/welcome?replay=1`. While an adder has no partner, the List shows "Verdict needs a reviewer" with the code and Share.
- v1.7 (2026-12-04), shorter notification waits (§8.4): new items go out once the adder has added nothing for 1 minute (was 10), so one multi-pick upload is still one push; comments have no quiet window (sent on the next notify run); "reviewed everything" waits 1 minute (was 10). The notify cron still runs every 2 minutes. Pushes carry `Urgency: high`, and the service worker sets `renotify: true` so a replacement notification still sounds.
- v1.6 (2026-12-03), install first (§10, client only): with no space yet and not running as the installed app, Verdict shows only install steps (`Install.tsx`); naming, creating and joining a space happen in the installed app, because iOS gives the Home Screen app storage separate from Safari. Instagram/Facebook in-app browsers get "Open in Safari". Outside iOS a "Continue in this browser" link allows setup in the tab. `/?code=<pairing code>` shows the code on the install screen and pre-fills "I have a code"; the Pair screen's share text uses that link.
- v1.5 (2026-12-03), from the UX review (`ux/REVIEW.md`), client only: the reason chip `have_similar` is labelled "Have similar", and `buy_it` is no longer offered (it stays valid in stored reviews). When "Open in app" would open a store search (no `link_url` or `link_suggested`), the button reads "Find on <store>" (or "Find online"). The Review tab shows `item_counts.unreviewed` as a badge for the reviewer.
- v1.4 (2026-12-03): **§10** `/feed` takes `start=<item id>`, which opens the reel scrolled to that item. Tapping a List or Archive thumbnail opens `/feed?filter=<group filter>&start=<id>`: `{kind:'verdict', verdict}` per List group, `{kind:'archive'}` for the Archive. The List's exact ordered ids, with store/category chips applied, travel in `history.state`. Without that state the reel shows the whole group. "View as reel" is removed. `/item/:id` stays for notifications and direct links.
- v1.3 (2026-12-03), from two days of real use:
  - **Comment threads (§2, new table):** `comments`. Columns:
    - `id uuid pk default gen_random_uuid()`
    - `item_id uuid not null references items on delete cascade`
    - `space_id uuid not null default my_space_id()`
    - `author_id uuid not null default auth.uid() references members(user_id)`
    - `body text not null`, 1 to 1000 characters after trimming
    - `created_at timestamptz default now()`
    - `notified_at timestamptz`

    Index on `(item_id, created_at)`. RLS: space members can select and insert, with `author_id = auth.uid()` and the item in their space. Authors can delete their own comments. There is no update. Either member can comment on any item, the adder included. Existing non-empty `reviews.comment` values move into `comments` (author = the reviewer, `created_at` = the review's `updated_at`, `notified_at = now()`). After that `reviews.comment` is deprecated: clients stop reading and writing it. `get_feed` rows gain `comment_count int` and `last_comment_at timestamptz`.
  - **Comment notifications (§8.4):** per space, once the newest of a member's un-notified comments is more than 2 minutes old, send the other member one push. One comment: title `Verdict`, body `"{name}: {first 80 chars}"`. Several: `"{n} new comments from {name}"`. Then set `notified_at`. Push `url` may now also be `/item/{uuid}` (one item) as well as `/`, `/feed` or `/list`.
  - **Push subscriptions (§4, new RPC):** `save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void`. It upserts on `endpoint`, re-points `user_id` to the caller and refreshes the keys, so a reinstall or re-subscribe never leaves the device attached to an old user. Clients call it instead of inserting directly.
  - **Uploads (§8.1 client side, no server change):** the picker sends one image per request, sequentially, so each finished image is saved even if iOS suspends the app. Images not yet sent are kept in IndexedDB and resume automatically when the app returns to the foreground or next opens. The progress line says to keep Verdict open.
- v1.2 (2026-12-01), from Tanash's phone test:
  - **Links (§6, §8.3):** `link` sets `link_suggested` only on a confident match. A confident match is on the store's domain, the title contains the brand and nearly all of the product name's significant words, and the price matches when the result shows one. Generic names with no price evidence do not count. Otherwise `link_suggested` stays null and "Open in app" uses the store's search results. `openLink` no longer needs `link_confirmed`, and the "Is this the right product?" check is removed. Store search uses `searchQuery()` (brand plus the first 6 words of the name). Savana search is `savana.com/search/result/<q>`.
  - **To review (§4):** for a member whose role is `reviewer`, "unreviewed" includes items they added themselves. For an `adder`, it still excludes their own items. This applies to `get_feed`, `item_counts` and the queue-cleared logic.
  - **Clearing a verdict:** tapping the selected Yes/No again deletes your review, so the item goes back to Pending. Members may delete their own review.
  - **Restore (§4, new RPC):** `restore_item(p_item_id uuid) returns void`. It sets `status='active'` and `archived_at=null` and deletes every review of the item, so a restored item is Pending again. Only members of the item's space can call it.
- v1.1 (2026-12-01), from backend's implementation:
  - §3: `members` uses column grants; clients must list columns (`select('*')` fails; `upload_token_hash` is never readable). `spaces` is readable for your own space. Clients can read their own `push_subscriptions`.
  - §2 defaults: `reviews.reviewer_id = auth.uid()`, `push_subscriptions.user_id = auth.uid()`, `shortlists.space_id = my_space_id()`.
  - §4: `create_space`, `join_space`, `rotate_upload_token` return one JSON object. Errors carry the code in `error.message`: `bad_code`, `space_full`, `already_member`, `not_a_member`, `invalid_display_name`, `bad_filter`.
  - "Unreviewed" excludes items the viewer added. The `get_feed` shortlist filter returns active items only.
  - Upload token hash = lowercase hex sha256 of the full UTF-8 token, `vt_` included. Storage paths are bucket-relative.
  - §10: `/item/:id` reads `items`, `reviews` and `shortlist_items` directly by id under RLS (it covers archived items too). `VITE_SHORTCUT_URL` (the Shortcut's iCloud link, public) turns on Settings' "Get the Shortcut" button.
  - §8.1 (from qa): `item_ids` lists non-duplicate items only (same count as `added`). `ingest` answers `OPTIONS` with 204 and sends CORS headers (`*`) on every response. Gateway `verify_jwt` is off for `ingest`, because the Shortcut sends only `x-upload-token`.
  - §4 (from qa): `item_counts` counts active items only. "Unreviewed" never includes the viewer's own items. `join_space` from a user who already belongs to a space returns `already_member`.
  - §8.1 (from pipeline): `IngestResponse` gains `message: string`, a ready-to-show line such as "4 added, 1 already saved" (on errors, the error text). The Shortcut shows it as-is.
  - §8.2/8.3 (from pipeline): the extract sweep also retries rows stuck in `running` for more than 10 minutes. The link sweep picks rows with `link_status in ('pending','failed')` whose extraction is `done` or `skipped`. Duplicates get every step set to `skipped`.
  - §8: internal callers are checked with `_shared/internal.ts` `isServiceRole()`. Gateway `verify_jwt` stays on for every function except `ingest`. `notify` responds `{sent, failed, removed}`.
