# Deployment (static hosting, HTTPS required for PWA install)

`npm run build` → upload `dist/`. The app uses hash routing and relative paths, so it works from any folder or domain without rewrite rules.

* **Netlify / Cloudflare Pages / Vercel:** build `npm run build`, output `dist`. Set `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` as build env vars if using Supabase.
* **GitHub Pages:** publish `dist/` (branch or Action).
* If you use Supabase, add your site origin to `ALLOWED_ORIGIN` of the Edge Function and to Auth redirect URLs (magic link).
* Install on Android: open the HTTPS URL in Chrome → menu → "Install app".
* Updating the catalog JSON in local mode: replace `public/catalog/il.json` (or run `python3 scripts/build_seed.py` for the demo seed) and rebuild. Catalog files are network-first, never stale-first.
