# PS PLUS EXTRA HUB

*Every PlayStation Plus Extra game. One place.* — an installable PWA (Hebrew RTL + English) for browsing, searching and tracking a PlayStation Plus Extra catalog, starting with Israel.

> Unofficial fan project. Not affiliated with, endorsed by or connected to Sony Interactive Entertainment. Contains no PlayStation logo.

## IMPORTANT — read this first (honest status)

* **The shipped catalog (`public/catalog/il.json`) has 38 games taken from the official PlayStation Blog "Game Catalog" posts of Aug–Dec 2026** (Extra + Premium section only). Each record links to its post. See `docs/CATALOG_SOURCES.md`.
* **None is marked as verified for Israel.** The posts say lineups "may differ by region" and give dated exceptions only for the US, UK and Japan. Games can also leave the catalog without a post. So every record is `ANNOUNCED_NOT_VERIFIED`; the app says so everywhere and the "verified" filter is empty until you verify games in the Admin page against the official store.
* No covers, trailers, developers, age ratings or removal dates are included, because the posts do not state them. Genre is an editorial label.
* **No official API exists**, and the official page playstation.com/he-il/ps-plus/games shows no tier labels, so a complete Extra catalog cannot be derived from it. Nothing is scraped. To extend the data: re-run `python3 scripts/build_announced.py` after adding a new month's post, import a file in Admin, or connect a permitted provider (`docs/DATA_PROVIDERS.md`).
* The old 42-game demo list lives only in `tests/fixtures/` for tests.

## Quick start (no backend needed)

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # 98 unit + SQL tests
npm run build        # production build with service worker
npm run preview &    # http://127.0.0.1:4173
npm run e2e          # real-Chrome smoke test (needs Chrome; set CHROME=/path if not /usr/bin/google-chrome)
```

Without Supabase the app runs in **local mode**: catalog from `public/catalog/il.json`, user data in the browser's localStorage, the Admin page is an unprotected local sandbox (clearly labelled).

## Full mode (Supabase)

1. Create a Supabase project, run `supabase/migrations/0001_schema.sql` in the SQL editor.
2. Copy `.env.example` → `.env`, fill `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (public values only). Rebuild.
3. Make yourself admin: after signing in once, `insert into admins(user_id) values ('<your auth.users id>');`
4. Deploy the updater: `supabase functions deploy catalog-update` and set secrets (`CATALOG_UPDATE_SECRET`, `PROVIDER_FEED_URL`, `PROVIDER_FEED_KEY`, …). Schedule it with `supabase/cron.example.sql`.

The service-role key lives only inside the Edge Function environment. Never put it in `.env` files of the frontend.

## What is implemented

10 pages + Admin; fixed bottom nav (mobile) / sidebar (desktop); filters (platform, genre, multiplayer, age, recent, leaving, verified) with reset; typo-tolerant Hebrew/English search with suggestions and recent searches; favorites, played (with undo), personal 1–5 ratings (never mixed with other ratings); Discover categories from metadata only; privacy-friendly YouTube embeds (only for admin-supplied URLs); settings (language, region, theme ×3, local leaving-soon notifications, export/import/clear); manifest + service worker + install prompt + offline shell; strict production CSP; Supabase schema with RLS, honesty CHECK constraints, admin-only functions; update engine with providers, retries, validation, duplicate/change detection, logs and a human review queue.

## Known limitations

* The catalog covers only games announced Aug–Dec 2026 (not the full Extra library, which has hundreds more) and is unverified for Israel. Some may have left the catalog since. Hebrew titles are absent.
* The Supabase code paths (client, sync, Edge Function) are **not tested against a live project**. The SQL schema **is** tested against a real Postgres engine (PGlite) incl. RLS and permissions; the update engine is unit-tested with fake providers.
* Admin in local mode is not secure by design; real admin protection exists only with Supabase (`is_admin()` checks in every admin function + RLS).
* "Popular" and community averages appear only with a shared Supabase database (average hidden below 3 ratings).
* Leaving-soon notifications are local (while the app is open); real push needs a push server, not included.
* Tested in Chrome (Chromium) only; not verified on a physical Android device or in the installed-app state. iOS not tested.
* Region switching: only Israel is enabled; the schema and providers are region-aware.

## Docs

`docs/DATA_PROVIDERS.md` · `docs/CATALOG_UPDATE.md` · `docs/DEPLOYMENT.md` · `docs/TESTING.md`
