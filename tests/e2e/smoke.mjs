// End-to-end smoke test in a real Chrome (Playwright). Run:  npm run build && npm run preview &  node tests/e2e/smoke.mjs
import { chromium, devices } from 'playwright-core';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:4173/';
const SHOTS = process.env.SHOTS ?? '/tmp/shots';
mkdirSync(SHOTS, { recursive: true });
const FIXTURE = readFileSync('tests/fixtures/demo-il.json', 'utf8');
const demoRoute = (ctx) => ctx.route('**/catalog/il.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: FIXTURE }));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + detail}`); };

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const phone = { ...devices['Pixel 7'] };
const errors = [];
const watch = (page, label) => {
  page.on('pageerror', (e) => errors.push(`[${label}] pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${label}] console.error: ${m.text()}`); });
};
const go = async (page, hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(350); };
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const countText = async (page) => (await page.locator('main p').filter({ hasText: /^\d+ (משחקים|games)$/ }).first().textContent())?.trim();

/* ------------------------------------------------------------------ mobile, Hebrew */
const ctx = await browser.newContext({ ...phone, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', permissions: ['notifications'], acceptDownloads: true });
await demoRoute(ctx);
const page = await ctx.newPage();
watch(page, 'mobile');
await page.goto(BASE);
await page.waitForSelector('main h1, main h2');
check('Hebrew is the default: html lang=he dir=rtl', (await page.evaluate(() => [document.documentElement.lang, document.documentElement.dir].join())) === 'he,rtl');
check('splash removed after load', (await page.locator('#splash').count()) === 0);
check('home shows demo-data warning (no false catalog claims)', await page.getByText('נתוני הדגמה - לא הקטלוג האמיתי').isVisible());
check('no horizontal overflow on home (mobile)', (await overflow(page)) <= 1, String(await overflow(page)));
await page.screenshot({ path: `${SHOTS}/01-home-he-mobile.png` });

const pages = [['/', 'בית'], ['/games', 'כל המשחקים'], ['/search', 'חיפוש'], ['/favorites', 'מועדפים'], ['/recent', 'נוספו לאחרונה'], ['/leaving', 'עוזבים בקרוב'], ['/discover', 'גילוי'], ['/settings', 'הגדרות'], ['/about', 'אודות'], ['/admin', 'ניהול קטלוג']];
for (const [h, title] of pages) {
  await go(page, h);
  const h1 = await page.locator('main h1').first().textContent().catch(() => '');
  const ok = h === '/' ? true : h1?.includes(title);
  check(`page ${h} renders its heading`, ok, h1 ?? '');
  check(`page ${h} has no horizontal overflow`, (await overflow(page)) <= 1, String(await overflow(page)));
}

// bottom nav + more sheet
await go(page, '/');
check('bottom nav visible on mobile', await page.locator('nav[aria-label="ניווט ראשי"]').last().isVisible());
await page.getByRole('button', { name: 'עוד' }).click();
check('More sheet lists the other pages', await page.getByRole('link', { name: 'עוזבים בקרוב' }).isVisible());
await page.getByRole('link', { name: 'גילוי' }).click();
await page.waitForTimeout(400);
check('More sheet navigation works', page.url().endsWith('#/discover'));
await page.screenshot({ path: `${SHOTS}/02-discover-he.png` });

/* ------------------------------------------------------------------ filters */
await go(page, '/games');
await page.waitForSelector('article');
const total = await countText(page);
check('All games shows the demo catalog count', /42/.test(total ?? ''), total ?? '');
const firstPage = await page.locator('article').count();
check('first page is paginated (not the whole catalog)', firstPage === 24, String(firstPage));
await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await page.waitForTimeout(800);
check('infinite scroll loads the next page', (await page.locator('article').count()) === 42, String(await page.locator('article').count()));
await page.getByRole('button', { name: /מסננים/ }).click();
await page.getByRole('button', { name: 'PS5', exact: true }).click();
await page.getByRole('button', { name: 'מירוצים' }).click();
const showBtn = page.getByRole('button', { name: /^הצג \d+ משחקים$/ });
const shown = await showBtn.textContent();
await showBtn.click();
const filtered = await page.locator('article').count();
check('PS5 + Racing combine', filtered >= 1 && filtered < 10, `${shown} / ${filtered}`);
check('every filtered card is PS5', (await page.locator('article').evaluateAll((els) => els.every((e) => e.textContent.includes('PS5')))) === true);
await page.screenshot({ path: `${SHOTS}/03-games-filtered.png` });
await page.getByRole('button', { name: /מסננים/ }).click();
await page.getByRole('button', { name: 'איפוס מסננים' }).click();
await page.getByRole('button', { name: /^הצג \d+ משחקים$/ }).click();
await page.waitForTimeout(300);
check('Reset filters restores the full list', /42/.test((await countText(page)) ?? ''));
await page.getByRole('button', { name: /מסננים/ }).click();
await page.getByRole('button', { name: 'זמינות מאומתת' }).click();
await page.getByRole('button', { name: /^הצג \d+ משחקים$/ }).click();
check('"Verified availability" filter shows nothing for unverified demo data', (await page.getByText('לא נמצאו משחקים').count()) === 1);

/* ------------------------------------------------------------------ search */
await go(page, '/search');
const input = page.getByRole('searchbox');
await input.fill('gost of tsushma');
await page.waitForSelector('article');
check('typo-tolerant search finds Ghost of Tsushima', (await page.locator('article h3').first().textContent()) === 'Ghost of Tsushima');
check('instant suggestions appear', await page.getByRole('listbox').isVisible());
await input.fill('מירוצים');
await page.waitForTimeout(500);
check('Hebrew genre search finds racing games', (await page.locator('article h3').allTextContents()).some((t) => t.includes('Gran Turismo')));
await input.fill('zzzqqq');
await page.waitForTimeout(500);
check('no-results state offers genre suggestions', (await page.getByText('אין תוצאות').isVisible()) && (await page.getByRole('button', { name: 'פעולה' }).count()) > 0);
await page.getByRole('button', { name: 'ניקוי חיפוש' }).click();
check('clear search empties the box', (await input.inputValue()) === '');
await input.fill('capcom');
await page.waitForTimeout(1500);
await page.reload();
await page.waitForSelector('main h1');
check('recent searches are remembered', await page.getByRole('button', { name: /capcom/i }).isVisible());

/* ------------------------------------------------------------------ details, favorites, played, ratings */
await go(page, '/game/god-of-war');
await page.waitForSelector('article h1');
check('details page shows title, platforms and source', (await page.locator('article h1').textContent()) === 'God of War' && (await page.getByText('Demo seed').count()) > 0);
check('unverified warning is shown', await page.getByText('הזמינות לא אומתה').first().isVisible());
check('no invented trailer', await page.getByText('אין טריילר מאומת למשחק הזה.').isVisible());
check('Open PlayStation Store link is an https store URL', (await page.getByRole('link', { name: 'פתיחה ב-PlayStation Store' }).getAttribute('href'))?.startsWith('https://store.playstation.com/he-il/search/'));
await page.screenshot({ path: `${SHOTS}/04-details-he.png`, fullPage: false });
await page.getByRole('button', { name: 'הוספה למועדפים' }).first().click();
await page.getByRole('button', { name: 'סימון כ"שיחקתי"' }).click();
check('played toast offers Undo', await page.getByRole('button', { name: 'ביטול', exact: true }).first().isVisible());
await page.getByRole('radio', { name: '4 כוכבים' }).click();
check('personal rating saved', (await page.getByRole('radio', { name: '4 כוכבים' }).getAttribute('aria-checked')) === 'true');
check('no community rating shown without a real rating database', (await page.getByText('דירוג הקהילה').count()) === 0);
await page.reload();
await page.waitForSelector('article h1');
check('favorite, played and rating persist after reload', (await page.getByRole('button', { name: 'הסרה מהמועדפים' }).count()) > 0 && (await page.getByRole('button', { name: 'ביטול "שיחקתי"' }).count()) > 0 && (await page.getByRole('radio', { name: '4 כוכבים' }).getAttribute('aria-checked')) === 'true');
await page.getByRole('button', { name: 'ביטול "שיחקתי"' }).click();
check('played can be undone', (await page.getByRole('button', { name: 'סימון כ"שיחקתי"' }).count()) === 1);
await page.getByRole('button', { name: 'סימון כ"שיחקתי"' }).click();
await go(page, '/game/stray');
await page.getByRole('button', { name: 'הוספה למועדפים' }).first().click();
await go(page, '/favorites');
await page.waitForSelector('article');
check('favorites page lists both saved games', (await page.locator('article').count()) === 2);
await page.getByRole('combobox', { name: 'סינון לפי שיחקתי' }).selectOption('played');
check('played filter narrows favorites', (await page.locator('article').count()) === 1);
await page.getByRole('tab', { name: 'שיחקתי' }).click();
check('played tab lists played games', (await page.locator('article h3').first().textContent()) === 'God of War');
await go(page, '/');
check('home shows personal stats and favorites row', (await page.getByText('המועדפים שלך').count()) === 1);
check('home recommends by the genres of saved games', (await page.getByText('מומלצים בשבילך').count()) === 1 && (await page.getByText('לפי הז\'אנרים של המועדפים והמשחקים ששיחקת').count()) === 1);
check('recently viewed appears', (await page.getByText('נצפו לאחרונה').count()) === 1);

/* ------------------------------------------------------------------ date driven pages are honest */
await go(page, '/recent');
check('Recently added shows an honest empty state (no invented dates)', await page.getByText('אין עדיין תאריכי הוספה מאומתים').isVisible());
await go(page, '/leaving');
check('Leaving soon shows an honest empty state', await page.getByText('אין הסרות שהוכרזו').isVisible());
await go(page, '/settings');
await page.locator('label', { hasText: 'מצב תצוגה מקדימה' }).click();
await go(page, '/recent');
await page.waitForSelector('article');
check('preview mode: Recently added lists SAMPLE-labelled games, newest first', (await page.locator('article').count()) === 8 && (await page.locator('article').first().getByText('דוגמה').count()) === 1);
await page.screenshot({ path: `${SHOTS}/05-recent-preview.png` });
await go(page, '/leaving');
await page.waitForSelector('li.card');
const leavingText = await page.locator('main ul').first().textContent();
check('preview mode: Leaving soon shows remaining days and "Date not announced"', /נשארו \d+ ימים/.test(leavingText) && leavingText.includes('התאריך לא הוכרז'), leavingText.slice(0, 200));
await page.screenshot({ path: `${SHOTS}/06-leaving-preview.png` });
await go(page, '/settings');
await page.locator('label', { hasText: 'מצב תצוגה מקדימה' }).click();

/* ------------------------------------------------------------------ settings: export / import / clear / theme */
await page.screenshot({ path: `${SHOTS}/07-settings-he.png`, fullPage: true });
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'ייצוא' }).click()]);
const backupPath = `${SHOTS}/backup.json`;
await dl.saveAs(backupPath);
const backup = JSON.parse(readFileSync(backupPath, 'utf8'));
check('export contains favorites, played and ratings', backup.app === 'ps-plus-extra-hub' && backup.user.favorites['god-of-war'].v === true && backup.user.ratings['god-of-war'].v === 4);
await page.getByRole('button', { name: 'ניקוי נתונים מקומיים' }).click();
await page.getByRole('button', { name: 'לחצו שוב כדי למחוק הכול' }).click();
check('clear local data confirms twice and wipes data', (await page.evaluate(() => JSON.parse(localStorage.getItem('psx.user.v1')).favorites)) && Object.keys(await page.evaluate(() => JSON.parse(localStorage.getItem('psx.user.v1')).favorites)).length === 0);
await page.locator('input[type=file]').setInputFiles(backupPath);
await page.waitForTimeout(300);
check('import restores the backup', (await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('psx.user.v1')).favorites).length)) === 2);
writeFileSync(`${SHOTS}/bad.json`, '{"app":"other"}');
await page.locator('input[type=file]').setInputFiles(`${SHOTS}/bad.json`);
await page.getByText('זה לא גיבוי של האפליקציה הזו').waitFor({ timeout: 4000 }).catch(() => {});
check('import rejects a foreign file with a message', await page.getByText('זה לא גיבוי של האפליקציה הזו').isVisible());
await page.getByRole('button', { name: 'בהיר' }).click();
check('light theme applies', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light');
await page.screenshot({ path: `${SHOTS}/08-light-theme.png` });
await page.getByRole('button', { name: 'כחול כהה' }).click();
check('region Israel is default; other regions are disabled', (await page.locator('select[aria-label="אזור"] option:not([disabled])').count()) === 1);

/* ------------------------------------------------------------------ admin sandbox: import rules, missing images */
await go(page, '/admin');
await page.waitForSelector('[role=tablist]');
check('admin sandbox warns that it is not protected', await page.getByText(/ארגז חול מקומי/).isVisible());
await page.getByRole('tab', { name: 'ייבוא' }).click();
writeFileSync(`${SHOTS}/import.json`, JSON.stringify([
  { id: 'fake-verified', title: 'Fake Verified', genre: 'action', platforms: ['PS5'], status: 'VERIFIED_AVAILABLE', lastVerifiedAt: '2026-01-01T00:00:00Z', source: { name: 'Some blog', evidence: 'third_party' }, coverUrl: 'https://invalid.invalid/missing-cover.png' },
  { title: '', genre: 'action', platforms: ['PS5'] },
  { id: 'god-of-war', title: 'God of War', genre: 'action', platforms: ['PS4'], developer: 'Edited Dev' },
]));
await page.locator('input[type=file]').setInputFiles(`${SHOTS}/import.json`);
await page.waitForSelector('text=/דחו/');
check('import preview reports valid / rejected / warnings', await page.getByText('2 תקינות · 1 נדחו · 1 עם אזהרות').isVisible());
await page.getByRole('button', { name: 'החלת 2 רשומות' }).click();
check('import result summary', await page.getByText('יובאו: 1 חדשות, 1 עודכנו, 1 נדחו').isVisible());
await page.getByRole('tab', { name: 'משחקים' }).click();
await page.getByPlaceholder('חיפוש').fill('Fake Verified');
await page.waitForTimeout(500);
const row = page.locator('li.card', { hasText: 'Fake Verified' });
check('weak evidence import is NOT shown as verified', (await row.getByText('לא מאומת').count()) > 0 && (await row.getByText('זמינות מאומתת').count()) === 0);
await page.getByRole('tab', { name: 'היסטוריה' }).click();
check('admin history logs the import', await page.getByText(/Import: 1 new, 1 updated, 1 rejected/).isVisible());
await go(page, '/game/fake-verified');
await page.waitForSelector('article h1');
await page.waitForTimeout(800);
check('broken cover image falls back to a generated cover (no broken image)', (await page.locator('article [role=img][aria-label="Fake Verified"]').count()) >= 1);
await page.screenshot({ path: `${SHOTS}/09-fallback-cover.png` });

/* ------------------------------------------------------------------ language switch */
await page.getByRole('button', { name: 'החלפת שפה' }).first().click();
await page.waitForTimeout(300);
check('English: dir=ltr, lang=en', (await page.evaluate(() => [document.documentElement.lang, document.documentElement.dir].join())) === 'en,ltr');
check('English: buttons and warnings are translated (not only headings)', (await page.getByRole('button', { name: 'Add to favorites' }).count()) > 0 && (await page.getByText('Availability not verified').count()) > 0);
await go(page, '/games');
check('English navigation labels', (await page.getByRole('link', { name: 'All games' }).count()) > 0);
await page.screenshot({ path: `${SHOTS}/10-games-en-mobile.png` });
await page.reload();
await page.waitForSelector('main h1');
check('language choice persists after reload', (await page.evaluate(() => document.documentElement.lang)) === 'en');
await go(page, '/discover');
await page.waitForTimeout(800);
check('Discover builds categories from metadata and states the basis', (await page.getByText('editorial tag, not a ranking').count()) > 0 && (await page.getByText('Genre: Racing').count()) > 0);

/* ------------------------------------------------------------------ PWA */
const manifest = await (await ctx.request.get(BASE + 'manifest.webmanifest')).json();
check('manifest: standalone, name, colours, start_url', manifest.display === 'standalone' && manifest.name === 'PS PLUS EXTRA HUB' && manifest.theme_color === '#07152F' && manifest.background_color === '#07152F' && manifest.start_url === './');
check('manifest: 192, 512 and maskable icons', ['192x192', '512x512'].every((s) => manifest.icons.some((i) => i.sizes === s)) && manifest.icons.some((i) => i.purpose === 'maskable'));
let iconsOk = true;
for (const i of manifest.icons) iconsOk &&= (await ctx.request.get(BASE + i.src)).ok();
check('manifest icons are reachable', iconsOk);
const sw = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return { scope: r.scope, active: Boolean(r.active) }; });
check('service worker is active', sw.active, JSON.stringify(sw));
const csp = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? '');
check('production build ships a strict CSP', csp.includes("script-src 'self'") && csp.includes('frame-src https://www.youtube-nocookie.com'));

/* ------------------------------------------------------------------ offline */
await page.reload();
await page.waitForSelector('main h1');
await page.waitForTimeout(1500);
await ctx.setOffline(true);
await page.reload();
await page.waitForSelector('main', { timeout: 15000 });
await go(page, '/games');
await page.waitForSelector('article', { timeout: 15000 });
check('offline: app shell and last catalog still load from cache', (await page.locator('article').count()) > 0);
check('offline: an offline banner is shown', await page.getByText(/You're offline/).isVisible());
await page.screenshot({ path: `${SHOTS}/11-offline.png` });
await ctx.setOffline(false);
await page.waitForTimeout(500);
check('offline banner disappears when back online', (await page.getByText(/You're offline/).count()) === 0);
await ctx.close();

/* ------------------------------------------------------------------ catalog failure (no service worker) */
const ctx2 = await browser.newContext({ ...phone, locale: 'he-IL', serviceWorkers: 'block' });
const p2 = await ctx2.newPage();
watch(p2, 'error-state');
let fail = true;
await p2.route('**/catalog/il.json', (r) => (fail ? r.fulfill({ status: 500, body: 'boom' }) : r.continue()));
await p2.goto(BASE + '#/games');
await p2.waitForSelector('[role=alert]');
check('catalog failure shows a friendly error state with Retry', await p2.getByRole('button', { name: 'ניסיון חוזר' }).isVisible());
fail = false;
await p2.getByRole('button', { name: 'ניסיון חוזר' }).click();
await p2.waitForSelector('article');
check('Retry recovers once the source is back', (await p2.locator('article').count()) > 0);
await p2.screenshot({ path: `${SHOTS}/12-recovered.png` });
await ctx2.close();

/* ------------------------------------------------------------------ desktop */
const ctx3 = await browser.newContext({ viewport: { width: 1366, height: 800 }, locale: 'he-IL', serviceWorkers: 'block' });
await demoRoute(ctx3);
const p3 = await ctx3.newPage();
watch(p3, 'desktop');
await p3.goto(BASE);
await p3.waitForSelector('main h1, main h2');
check('desktop: sidebar visible, bottom nav hidden', (await p3.locator('aside').isVisible()) && !(await p3.locator('nav').last().isVisible()));
check('desktop: no horizontal overflow', (await overflow(p3)) <= 1);
await p3.screenshot({ path: `${SHOTS}/13-home-desktop.png` });
await p3.evaluate(() => { location.hash = '/games'; });
await p3.waitForSelector('article');
check('desktop: filter panel is inline next to the grid', await p3.getByRole('button', { name: 'PS5', exact: true }).first().isVisible());
await p3.getByRole('button', { name: 'משפחה' }).first().click();
await p3.waitForTimeout(400);
check('desktop: filtering works inline', (await p3.locator('article').count()) > 0 && (await p3.locator('article').count()) < 42);
check('desktop: page can still scroll (no stuck scroll lock)', (await p3.evaluate(() => getComputedStyle(document.body).overflow)) !== 'hidden');
await p3.screenshot({ path: `${SHOTS}/14-games-desktop.png` });
await ctx3.close();

/* ------------------------------------------------------------------ English desktop LTR check */
const ctx4 = await browser.newContext({ viewport: { width: 1366, height: 800 }, locale: 'en-GB', serviceWorkers: 'block' });
const p4 = await ctx4.newPage();
await p4.addInitScript(() => localStorage.setItem('psx.settings.v1', JSON.stringify({ lang: 'en' })));
watch(p4, 'desktop-en');
await p4.goto(BASE + '#/about');
await p4.waitForSelector('main h1');
const sidebarLeft = await p4.locator('aside').evaluate((e) => e.getBoundingClientRect().left);
check('English desktop: sidebar on the left (LTR)', sidebarLeft < 5);
await ctx4.close();

/* ------------------------------------------------------------------ console errors */
/* ------------------------------------------------------------------ the REAL shipped catalog */
const ctx5 = await browser.newContext({ ...phone, locale: 'he-IL', serviceWorkers: 'block' });
const p5 = await ctx5.newPage();
watch(p5, 'real-data');
await p5.goto(BASE + '#/games');
await p5.waitForSelector('article');
const shipped = JSON.parse(readFileSync('public/catalog/il.json', 'utf8'));
check('real catalog: count matches the shipped file', (await countText(p5))?.startsWith(String(shipped.games.length)), await countText(p5));
check('real catalog: NOT labelled as demo, labelled as unverified', (await p5.getByText('נתוני הדגמה').count()) === 0 && (await p5.getByText('הזמינות לא אומתה').count()) > 0);
await p5.evaluate(() => { location.hash = '/game/astro-bot'; });
await p5.waitForSelector('article h1');
check('real catalog: details cite the official blog post', (await p5.locator('a[href^="https://blog.playstation.com/2026/12/09/"]').count()) > 0);
check('real catalog: details never show "verified available"', (await p5.getByText('זמין (מאומת)').count()) === 0 && (await p5.getByText('לא מאומת').count()) > 0);
await p5.evaluate(() => { location.hash = '/game/lego-party'; });
await p5.waitForSelector('article h1');
check('real catalog: regional-only announcement says Israel is not mentioned', (await p5.getByText('ישראל לא מוזכרת').count()) > 0);
await p5.evaluate(() => { location.hash = '/leaving'; });
await p5.waitForTimeout(500);
check('real catalog: no invented leaving-soon dates', (await p5.locator('main li.card').count()) === 0);
await ctx5.close();

const real = errors.filter((e) => !/Failed to load resource: the server responded with a status of 500/.test(e) && !/net::ERR_FAILED|net::ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|Failed to fetch/.test(e));
check('no uncaught errors or console errors during the whole run', real.length === 0, real.slice(0, 5).join(' | '));
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
writeFileSync(`${SHOTS}/results.json`, JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
