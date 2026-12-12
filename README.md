# Karobar AI

Smart business. Simplified. A shop assistant for Pakistani shopkeepers: write or speak in Roman Urdu and the app records udhaar, wasooli, sales, expenses, stock and orders, then gives daily and monthly reports.

## What is inside

- `src/engine.js` is the core: records, hisaab (balances, totals, reports) and the built-in Roman Urdu parser. No DOM, so it runs in Node and can move to a server.
- `src/ai.js` is the AI agent. Claude gets four tools (save entries, update stock, add orders and tasks, look up history) and the shop's data as context. It also reads photos of paper registers.
- `src/app.js` and `src/page.html` are the mobile-first UI: Aaj, Khata, Bolo, Maal, Report.
- `build.py` joins everything into one `dist/index.html`.
- `test/engine.test.js` checks the parser and the money math. `test/e2e.py` drives the built page on phone and desktop sizes (needs Playwright and Chrome).

## Build and test

```
python3 build.py
node test/engine.test.js
python3 test/e2e.py
```

## How it runs

The page was published as a Claude artifact and uses Claude's page capabilities for the AI (`sample`), cloud storage (`db`, `user`), voice (`dictation`) and file saving (`downloads`). Outside Claude none of those exist, so the app falls back to: data in the browser (localStorage), the built-in Roman Urdu engine, the browser's own speech recognition, and a plain file download.

## Before selling it to shops

- Own backend with login and a database (for example Supabase), so each shop's data lives under its own account.
- An AI endpoint on a server holding the API key. `AI.ask` in `src/ai.js` is the only place that calls the model.
- Replace the capability calls in `src/app.js` (`claude.use(...)`) with your own services.

## Deploy on Vercel

`vercel.json` serves the ready-made `dist/` folder as a static site, with no build step. In Vercel choose Add New, Project, import this repo, and press Deploy. After changing anything in `src/`, run `python3 build.py` and commit the new `dist/index.html`.

On Vercel the page runs outside Claude, so it works in local mode: data stays in that browser, the built-in Roman Urdu engine answers, and AI, cloud sync and register photo scan are off until you add your own backend.
