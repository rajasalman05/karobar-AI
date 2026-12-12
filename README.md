# Karobar AI

Smart business. Simplified. A shop assistant for Pakistani shopkeepers: write or speak in Roman Urdu and the app records udhaar, wasooli, sales, expenses, stock and orders, then gives daily and monthly reports.

Live site: https://karobar-ai-rho.vercel.app

## What is inside

- `src/engine.js` is the core: records, hisaab (balances, totals, reports) and the built-in Roman Urdu parser. No DOM, so it runs in Node.
- `src/ai.js` is the AI agent. Claude gets four tools (save entries, update stock, add orders and tasks, look up history) and the shop's data as context. It also reads photos of paper registers.
- `src/web.js` is the website backend client: login (Supabase Auth over plain fetch), cloud sync of the shop's data, and the server AI call with the tool loop.
- `src/report.js` builds the monthly report and writes it as a PDF (no libraries). It lists every month with purchases, sales, expenses, collections, estimated saving, stock and balances.
- `src/app.js` and `src/page.html` are the mobile-first UI: Aaj, Khata, Bolo, Maal, Report.
- `src/sw.js` and `src/manifest.webmanifest` make it an installable PWA that starts offline.
- `supabase/functions/ai` is the Edge Function that holds the Anthropic key and calls Claude. `supabase/migrations` is the database schema (row level security, one shop per login). `supabase/tests/rls_check.sql` checks that one shop cannot read another.
- `build.py` joins everything into one `dist/index.html`, writes the service worker, and writes `vercel.json` with a Content-Security-Policy that matches the inline scripts by hash.

## How it runs

The app picks its backend when it starts:

1. Inside Claude as an artifact (`window.claude` exists): Claude's own AI, storage, voice and downloads.
2. On the website with Supabase configured: login, cloud sync across phones, AI through the Edge Function.
3. Otherwise, or after "Bina login ke try karein": data stays in that browser and the built-in Roman Urdu engine answers.

When the AI is not available (no key set, daily limit reached, offline) the app says so in the status line and keeps working with the built-in engine.

## Set up the AI (one step)

The Anthropic key never goes in the app or the repo. In the Supabase dashboard open the `karobar-ai` project, Edge Functions, Secrets, and add:

- `ANTHROPIC_API_KEY` (required)
- `ALLOWED_ORIGINS` (optional, comma separated; default is the Vercel site plus localhost)
- `AI_MODEL` (default `claude-sonnet-5-5`, used for advice and register scans)
- `AI_MODEL_QUICK` (default `claude-haiku-5-5`, used for chat; set it to a Sonnet model for stronger answers at higher cost)
- `AI_DAILY_CALLS` (default 300) and `AI_DAILY_SCANS` (default 15), per user per day

Also in Supabase, Authentication, URL Configuration: set Site URL to the live site so confirmation and password reset emails return to the app. Email confirmation is on by default and the built-in email sender is rate limited, so for real customers add your own SMTP.

Deploy the function after editing it with `supabase functions deploy ai`.

## Build and test

```
python3 build.py
node test/engine.test.js      # parser and money math
node test/fn.test.mjs         # Edge Function rules (tools, limits, images, CORS)
node test/report.test.js      # monthly report numbers and PDF
python3 test/e2e.py           # app without login, phone and desktop sizes
python3 test/e2e_web.py       # login, sync between two phones, AI limits, PWA, CSP
```

The browser tests need Playwright and Chrome. `e2e_web.py` runs against a fake Supabase, so it never touches the real project; the real Claude call is not exercised by any test. The tests serve `dist/` over http because headless Chrome sometimes loses localStorage on a reload of a `file://` page.

## Deploy on Vercel

`vercel.json` serves the ready-made `dist/` folder as a static site, with no build step. Vercel deploys on every push to `main`. After changing anything in `src/`, run `python3 build.py` and commit `dist/` and `vercel.json` together, because the CSP hashes in `vercel.json` must match the built page.

## Known limits

- The saving in the monthly report is an estimate (sales minus goods bought minus expenses), not an accounting or tax figure.
- Urdu-script names show as "?" in the PDF; Roman Urdu names print fine.
- The monthly report is made when the app is opened (a card appears at month end), not by a background job.
- Chat history is kept on the phone only; shop data is in the cloud.
