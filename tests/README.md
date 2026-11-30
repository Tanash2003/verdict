# QA suite

Playwright, config in `tests/playwright.config.ts`. Run everything from the repo root.

```sh
npx playwright install webkit          # once
npx playwright test -c tests           # whole suite
npx playwright test -c tests --project=contract   # API/RLS checks only, no browser
npx playwright test -c tests --project=iphone     # UI e2e, WebKit at 390x844
RUN_SPIKE=1 npx playwright test -c tests --project=spike   # extraction accuracy, ~1 cent
npx playwright show-report             # HTML report
```

Reads `.env` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `ANTHROPIC_API_KEY` for the spike). The `iphone` project starts `npm run dev` on port 5173 unless one is already running; set `QA_BASE_URL` to test a deployed build instead.

## What's covered

| Folder | Checks | Source |
|---|---|---|
| `contract/` | pairing, RLS isolation, upload tokens, ingest shape and error codes, `get_feed` filters, `item_counts` | CONTRACTS §2-§4, §7, §8.1 |
| `spike/` | brand >= 18/20, price >= 18/20, store >= 19/20 via `npm run spike` | CONTRACTS §9 |
| `e2e/` | onboarding and pairing, add via picker, feed verdicts and chips, All caught up, list Bought/Dropped to Archive, shortlists | CONTRACTS §10, HANDOFF screens |

Contract tests skip with a reason when the table, RPC or Edge Function under test isn't deployed yet, so the suite runs at any stage. UI tests run against the real screens with role/text locators.

Image fixtures come from `samples/` (git-ignored, local only) and are resized with macOS `sips` into the OS temp dir.

## Anonymous sign-in rate limit

A full contract run signs in about 15 anonymous users (more once the UI tests are live). Supabase allows 30 anonymous sign-ins per hour per IP by default. When the limit is hit, affected tests skip with a message saying so. For the dev project, raise it under Dashboard > Authentication > Rate Limits.

## Test data

Every created user and space id is appended to `<os tmpdir>/verdict-qa-created.jsonl`. Every API-created test user is an anonymous user tagged `user_metadata.qa_test = true` and named `qa-*`. Clients can't delete spaces, items or users, so cleanup runs in the global teardown only when `SUPABASE_SERVICE_ROLE_KEY` is set in your shell (keep it out of `.env` VITE vars):

```sh
SUPABASE_SERVICE_ROLE_KEY=... npx playwright test -c tests
```
