# Verdict

A two-person PWA: she shares product screenshots in, he reviews them in a reel feed, she decides what to buy. Full brief: `HANDOFF.md`. Interfaces: `CONTRACTS.md`.

## Rules

1. **Query the code graph before reading files.** Use the CodeGraph MCP tools (search, callers, context) to find what you need, and open a file only for the exact lines you're about to edit.
2. **Code only against `CONTRACTS.md`.** If you need something that isn't there, message the lead with the proposed change. Don't invent columns, routes, payloads or storage paths.
3. **Stay in your folder.** If a change is needed in someone else's folder, message its owner.
4. **Claim before you start, mark done when finished** on the shared task list. When you finish something another teammate depends on, message them directly.
5. **Product principles win ties:** adding takes no effort; nothing blocks on processing (the screenshot is the card); two taps cover most reviews; every item ends Bought or Dropped; when unsure, cut UI.
6. No secrets in the client. Anthropic, Serper and VAPID private keys live in Supabase secrets only.
7. Mobile first. Everything is tested at a 390x844 viewport in iOS Safari standalone mode.
8. Re-index the code graph after finishing a major task (`codegraph sync`).

## Ownership

| Folder | Owner |
|---|---|
| `CONTRACTS.md`, `CLAUDE.md`, `src/shared/` (incl. the one Supabase client, `src/shared/supabase.ts`), `package.json`, `scripts/` | lead |
| `supabase/` (migrations, config, `notify`, `cleanup`, seed) except the pipeline folders below | backend |
| `supabase/functions/ingest`, `supabase/functions/extract`, `supabase/functions/link`, `supabase/functions/_shared/extraction.ts`, `src/capture/`, `SHORTCUT_SETUP.md` | pipeline |
| `src/features/`, `src/ui/`, `vercel.json`, app shell (`src/main.tsx`, `src/App.tsx`, `src/*.css`, `index.html`, `public/`, `vite.config.ts`: routing, PWA manifest, service worker) | frontend |

Dependencies: install what you need with `npm install <pkg>` and name it in your report; don't remove others' packages. Never print or log the contents of `.env` or any key.
| `tests/` | qa |

`supabase/functions/_shared/types.ts` re-exports `src/shared/` and is lead-owned.

## Stack

Vite + React + TypeScript PWA on Vercel. Supabase: Postgres with RLS, Storage, anonymous auth + pairing code, Edge Functions (Deno), pg_cron + pg_net. Vision: `claude-haiku-5-5` via `@anthropic-ai/sdk` with structured output. Link search: Serper. Push: Web Push with VAPID.

## Commands

- `npm run dev`: the app
- `npm run spike`: extraction accuracy run over `samples/`
- `npx playwright test`: QA suite (mobile viewport)
- `supabase start` / `supabase functions serve`: local backend

## Code graph

CodeGraph runs as a project MCP server (`.mcp.json`, telemetry off). It auto-syncs on file changes while the server is running; after big changes made outside a session, run `npm run index`. The index lives in `.codegraph/` (git-ignored).
