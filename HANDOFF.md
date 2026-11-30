# Handoff: Shared shopping feed app

You are the lead on this build. Read this whole file before writing any code. Ask me (Tanash) the questions in "Open questions" before you start Phase 1.

## What we're building

A two-person mobile app. My friend saves products she's considering (from Myntra, Nykaa, Savana, Instagram shops, anywhere) by sharing screenshots into the app. I review them in a reels-style vertical feed and give verdicts. She then uses my verdicts and her own shortlists to decide what to buy. Her main problem is losing track of a long wishlist spread across many apps. Mine is answering "what do you think of this?" one item at a time on WhatsApp.

The product principles, in priority order:

1. Adding an item must take no effort. Share a screenshot (or many at once) and you're done. No form, no required fields, no confirmation screen.
2. Nothing blocks on processing. The screenshot itself is the card. Extracted data (brand, name, price, store, category, link) is enrichment that arrives later. If extraction fails, the item still works.
3. Reviewing is fast. Two taps cover most reviews.
4. Lists don't grow forever. Every item ends as Bought or Dropped and leaves the active views.
5. Minimal UI. When unsure, cut it.

## Users and screens

Two users in one shared space, joined with a pairing code. No email/password flow.

**Capture (her, mostly).** Both of us use iPhones, and iOS Safari doesn't support Web Share Target, so there are two capture paths:

1. **Primary: an iOS Shortcut in the share sheet.** She takes screenshots, selects one or more, taps Share and picks "Add to [app]". The Shortcut accepts images, URLs and text. It resizes each image to 1080 pixels wide, converts it to JPEG, and POSTs it to an `ingest` Edge Function with her member upload token in a header. Any shared URL or text goes along with it. It then shows a "4 added" notification. That's one tap from any app's share sheet. Apple doesn't let us generate a signed .shortcut file from code, so write `SHORTCUT_SETUP.md`: exact step-by-step build instructions (action by action) that I follow once in the Shortcuts app and then send to her as an iCloud link. Keep it to as few actions as possible.
2. **Fallback: an in-app "Add" button** in the PWA that opens a multi-select photo picker, for when she's already in the app.

After either path, show nothing beyond a short "N added" confirmation.

**Review feed (both of us).** A full-screen vertical feed with one item per screen, swiped up and down, using CSS scroll-snap. Each card shows:
- the screenshot
- price, store and brand when they've been extracted
- Yes / No buttons
- one-tap reason chips: "Buy it", "Overpriced", "You have something similar", "Wrong colour", "Not your style"
- an optional free-text comment
- an "Open in app" link
- an "Add to shortlist" action

By default my feed shows only items I haven't reviewed and ends with an "All caught up" state. She can open the same feed filtered to all items, a shortlist, a store, or a verdict.

**List view (her).** A plain list of thumbnails grouped by verdict (Approved, Rejected, Pending), with filter chips for store and category. Tapping an item opens it. Each item has Bought and Dropped actions, which move it to the Archive.

**Shortlists (her).** She can create, rename and delete shortlists. A new shortlist is named with its creation date by default (for example "Shortlist · 30 Nov"). If she renames it, the creation date stays visible under the new name. Shortlists hold references to items, not copies. One item can be in several shortlists, and deleting a shortlist never deletes its items. Opening a shortlist gives the reel feed filtered to it.

**Archive.** Bought and Dropped items stay browsable as thumbnails plus their details.

**Notifications.** Use Web Push. On iOS this works only when the PWA is installed to the Home Screen (iOS 16.4 or later) and the user grants permission from inside the installed app. The onboarding flow must walk each of us through "Add to Home Screen" and then a notification-permission button. Batch notifications. I get "8 new items from her", not eight separate notifications. She gets one notification when I've cleared my queue. Debounce adds into a single notification sent after about 10 minutes of quiet.

## Processing pipeline (runs async after upload)

1. **Resize and thumbnails.** Uploads arrive already resized to about 1080 pixels wide, as JPEG from the Shortcut or WebP at around quality 80 from the in-app picker (compressed in the browser). Either way, target 100 to 300 KB. The `ingest` function stores the image, creates a thumbnail about 300 pixels wide (around 20 KB) using a pure-JS image library that runs in Deno, creates the item row, and queues the steps below.
2. **Dedupe.** Compute a perceptual hash. If it's near an existing active item, mark the new one as a duplicate and hide it instead of showing it twice.
3. **Extraction.** A server function sends the screenshot to a cheap vision model (Gemini Flash or Claude Haiku, depending on which key I provide). It returns JSON with these fields: brand, product_name, price_inr, store, category, and confidence. Infer the store from the app's UI. Choose the category from a fixed list: tops, bottoms, dresses, ethnic, outerwear, footwear, bags, accessories, beauty, skincare, other.
4. **Link.** If she shared a URL along with the screenshot, use it. If not, call a search API (Serper) with `"<brand> <product_name>" site:<store domain>` and take the top result as `link_suggested`. The UI shows a small "Is this the right product?" check before trusting a suggested link. The fallback is always a store search URL built from the brand and name.
5. Optionally, if a real URL exists, try fetching its og:image in the background. If that works, store it as a clean product photo. If it fails, ignore it. Never depend on this step, because Indian e-commerce sites often block automated requests.

Every step is idempotent and retryable, with its status stored on the item.

## Suggested stack (change it if you have a strong reason, but tell me)

- Frontend: Vite + React + TypeScript, installable PWA (manifest and service worker, tuned for iOS Safari standalone mode, with safe-area insets and no bounce scroll inside the feed). Host on Vercel. Don't build a native app; it would need a paid Apple developer account for anything beyond 7-day sideloads.
- Capture: an iOS Shortcut posts to the `ingest` Edge Function, authenticated by a per-member upload token that can be rotated from the app's settings.
- Backend: Supabase, using Postgres with row-level security scoped to the space, Storage for images, anonymous auth plus a pairing code for the space, Edge Functions for extraction, link matching and push, and pg_cron for scheduled jobs.
- Image compression: in the browser (canvas, or browser-image-compression).
- Secrets: vision API key, Serper key and VAPID keys go in Supabase secrets, never in the client.

## Data model (starting point)

- `spaces`: id, pairing_code, created_at
- `members`: user_id, space_id, display_name, role (`adder` | `reviewer`; both can use every screen, the role only sets defaults and notification routing)
- `items`: id, space_id, added_by, image_path, thumb_path, clean_image_path, phash, duplicate_of, link_url, link_suggested, link_confirmed (bool), store, brand, product_name, price_inr, category, extraction_status, extraction_confidence, status (`active` | `bought` | `dropped`), archived_at, created_at
- `reviews`: id, item_id, reviewer_id, verdict (`yes` | `no`), reasons (text[]), comment, created_at, unique on (item_id, reviewer_id), editable
- `shortlists`: id, space_id, name, created_at, updated_at
- `shortlist_items`: shortlist_id, item_id, added_at, primary key on both

**Storage rules:** the feed only loads the current item plus the next two, and list views use thumbnails only. A daily cron deletes the full image (`image_path` and `clean_image_path`) 30 days after an item is archived and keeps the thumbnail and metadata.

## How to run the build: agent team

Use Claude Code agent teams so the teammates can message each other directly rather than only reporting back to you. Turn it on with `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` in settings.json env or the shell. If agent teams aren't available in this version, use subagents instead and act as the relay between them yourself.

**Phase 0, you alone, before spawning anyone:**
1. Scaffold the repo and folder structure.
2. Write `CONTRACTS.md`. It holds the SQL schema, the shared TypeScript types (`src/shared/types.ts`), every Edge Function's request and response shape, storage paths, and the extraction JSON schema. Nobody codes against anything that isn't in `CONTRACTS.md`.
3. Write a short `CLAUDE.md` covering project rules, the folder each teammate owns, and the instruction to "query the code graph before reading files".
4. Set up the knowledge graph (see below).

**Phase 1: spawn the teammates.** Each teammate owns one folder and doesn't edit another teammate's folder. If something has to change across folders, message the owner. Changes to `CONTRACTS.md` go through you.

| Teammate | Owns | Delivers |
|---|---|---|
| backend | `supabase/` | migrations, RLS policies, storage buckets, pairing-code auth, push function, archive-cleanup cron, seed data |
| pipeline | `supabase/functions/ingest`, `supabase/functions/extract`, `supabase/functions/link`, `src/capture/`, `SHORTCUT_SETUP.md` | ingest endpoint and upload tokens, Shortcut build guide, in-app picker with compression, thumbnails, phash dedupe, vision extraction, Serper link match, og:image attempt, retry logic |
| frontend | `src/features/`, `src/ui/` | reel feed, review UI and chips, list view, filters, shortlists (create, rename, delete, date stamp), archive, "all caught up" state, pairing screen |
| qa | `tests/` | Playwright tests at a mobile viewport, contract checks against `CONTRACTS.md`, the extraction accuracy test below, and a review of each teammate's work before it's merged |

Coordination rules:
- Use the shared task list. Claim a task before starting it and mark it done when it's finished.
- When a teammate finishes something another teammate depends on (for example, backend finishes the schema), they message that teammate directly.
- QA can send work back to its owner with a specific failing case.
- Keep the team at these four. More teammates means more tokens for an app this size.

**Phase 2, you:** integrate, run the full flow end to end, fix the seams, and deploy.

## Knowledge graph for token savings

Set up a local code knowledge graph so agents query structure instead of grepping and reading whole files. CodeGraph (`@colbymchenry/codegraph`) is the first choice and graphify is the alternative. Check each project's README for current install and MCP setup before running anything.

- Index after Phase 0 scaffolding, then re-index after each phase or whenever a teammate finishes a major task. Add a re-index step to the task checklist.
- Add `.codegraph/` (or the equivalent folder) to `.gitignore`.
- Every teammate uses graph queries first and opens files only when it needs the exact lines it's about to edit.
- This repo is small, so expect modest savings at first that grow as the code grows. Don't spend more than about 15 minutes on setup. If it fights you, skip it and say so.

## Build order and acceptance checks

1. **Extraction accuracy spike. Do this first, before any UI.** I'll put about 20 real screenshots in `samples/`. Run them through the extraction function. It passes if brand and price are correct on at least 18 of 20 and the store is correct on at least 19 of 20. Report the results before continuing. If it fails, change the prompt or model before building anything else.
2. Pairing, then capture through both the Shortcut (tested on a real iPhone with a batch of 5 screenshots) and the in-app picker. The item appears in the feed with just the screenshot.
3. Review feed with verdicts, chips and comments, plus the "all caught up" state.
4. Async enrichment: extraction, dedupe and link matching show up on the cards.
5. List view, filters, Bought/Dropped and Archive.
6. Shortlists.
7. Batched push notifications.
8. Archive-cleanup cron.

Each step is done only when QA's tests pass on a mobile viewport and I can do it myself on my phone.

## Out of scope for v1

Price-drop tracking, comparison sets ("this one or that one"), real accounts or email login, anything beyond two users, and in-app purchasing.

## Open questions (ask me before Phase 1)

1. Which vision model key will I provide: Gemini or Anthropic?
2. Do I already have Supabase, Vercel and Serper accounts, or should you list the setup steps for me?
3. What's the app called?
