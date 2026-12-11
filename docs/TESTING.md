# Testing — actual results

| Suite | Result |
|---|---|
| `npx tsc --noEmit` (strict) | clean |
| Vitest: validation (14), update engine (29), app logic on the demo fixture (29), SQL schema on PGlite (21), shipped-catalog honesty (5) | 98/98 pass |
| `npm run e2e` — real Chrome (Playwright), Pixel 7 mobile + 1366px desktop, he/en, offline, plus the shipped real catalog | 99/99 checks pass |

E2E covers: all pages render without horizontal overflow; RTL/LTR switching; pagination + infinite scroll; combined filters + reset; typo-tolerant and Hebrew search; favorites / played-undo / rating persistence; honest empty states; sample preview mode; export / import / clear / bad-file rejection; admin import honesty (weak evidence cannot become verified); broken cover fallback; manifest + icons + service worker + CSP; offline reload from cache; catalog failure → retry; desktop sidebar layout.

Bugs found by testing and fixed: catalog_meta permission (anon could not call it), desktop filter panel locking mobile scroll, supabase SDK being precached for everyone, duplicate title on fallback hero cover.

NOT tested: live Supabase, Edge Function execution, magic-link sign-in, physical devices, iOS, real push.
