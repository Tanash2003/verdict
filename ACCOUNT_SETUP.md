# Account setup (Tanash, one time)

Four accounts. All have free tiers that cover two users. Keep every key out of chat and out of git: paste them into the places listed below, not anywhere else.

## 1. Anthropic API (vision extraction) — needed first, for the spike

1. Go to console.anthropic.com and sign up.
2. Billing: add a payment method and a small prepaid credit (₹500 / $5 is months of use; one screenshot costs a fraction of a paisa on Haiku).
3. API Keys → Create key, name it `verdict`.
4. For the spike, put it in a local `.env` file in this folder (git-ignored):
   `ANTHROPIC_API_KEY=sk-ant-...`
   Later it also goes into Supabase secrets (step 2.6).

## 2. Supabase (database, storage, auth, functions)

1. supabase.com → sign up with GitHub.
2. New project: name `verdict`, region **Mumbai (ap-south-1)**, generate a strong database password and save it in your password manager.
3. Authentication → Sign In / Providers → enable **Anonymous sign-ins**.
4. Project Settings → API: copy the **Project URL** and the **anon public** key into `.env` as `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Don't copy the service_role key anywhere; Edge Functions get it automatically.
5. Install the CLI: `brew install supabase/tap/supabase`, then `supabase login` and `supabase link --project-ref <ref>` from this folder (the ref is in the project URL).
6. Secrets (I'll give you the exact command when we deploy): `ANTHROPIC_API_KEY`, `SERPER_API_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.

## 3. Serper (link search)

1. serper.dev → sign up. The free tier includes 2,500 searches, which is years of use here.
2. Copy the API key into `.env` as `SERPER_API_KEY`.

## 4. Vercel (hosting the PWA)

1. vercel.com → sign up with GitHub (Hobby plan is free).
2. Nothing else yet. At deploy time we'll import the repo and add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_VAPID_PUBLIC_KEY` as environment variables.

## 5. GitHub repo (for Vercel)

Create an empty private repo named `verdict` and tell me its name; I'll push to it when we deploy.

VAPID keys for push are generated locally (`npx web-push generate-vapid-keys`); no account needed.
