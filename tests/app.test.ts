import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateBatch } from '../supabase/functions/_shared/catalog-core/validate.ts';
import type { Game } from '../supabase/functions/_shared/catalog-core/types.ts';
import { daysUntil, formatDay, isoDay } from '../src/lib/dates';
import { activeFilterCount, EMPTY_FILTERS, filtersToQuery } from '../src/lib/filters';
import { en } from '../src/i18n/en';
import { he } from '../src/i18n/he';
import { applyPreview } from '../src/services/catalog/localProvider';
import { buildSearchIndex, matchesFilters, runLocalQuery, searchIds } from '../src/services/catalog/query';
import * as U from '../src/services/user/userData';
import { DEFAULT_SETTINGS } from '../src/state/AppState';

const seed = JSON.parse(readFileSync('tests/fixtures/demo-il.json', 'utf8'));
const games: Game[] = validateBatch(seed.games, { defaultRegion: 'IL', defaultEvidence: 'demo' }).games;
const index = buildSearchIndex(games);
const q = (over: object = {}) => ({ region: 'IL', pageSize: 100, ...over });
const titles = (r: { items: Game[] }) => r.items.map((g) => g.title);

describe('demo seed honesty', () => {
  it('every record validates and ids are unique', () => {
    const v = validateBatch(seed.games, { defaultRegion: 'IL', defaultEvidence: 'demo' });
    expect(v.rejected).toEqual([]);
    expect(new Set(v.games.map((g) => g.id)).size).toBe(v.games.length);
    expect(v.games.length).toBeGreaterThan(30);
  });
  it('nothing is claimed as verified or invented', () => {
    for (const g of games) {
      expect(g.status).toBe('UNVERIFIED');
      expect(g.tier).toBe('UNKNOWN');
      expect(g.source.evidence).toBe('demo');
      expect(g.lastVerifiedAt).toBeUndefined();
      expect(g.addedAt).toBeUndefined();
      expect(g.removalDate).toBeUndefined();
      expect(g.trailerUrl).toBeUndefined();
      expect(g.coverUrl).toBeUndefined();
      expect(g.screenshots).toEqual([]);
    }
    expect(seed.dataMode).toBe('demo');
  });
});

describe('filters', () => {
  it('combine with AND across groups', () => {
    const r = runLocalQuery(games, null, q({ genres: ['racing'], platforms: ['PS5'] }));
    expect(r.items.length).toBeGreaterThan(0);
    expect(r.items.every((g) => (g.genre === 'racing' || g.subgenres.includes('racing')) && g.platforms.includes('PS5'))).toBe(true);
  });
  it('BOTH requires PS4 and PS5', () => {
    const r = runLocalQuery(games, null, q({ platforms: ['BOTH'] }));
    expect(r.items.length).toBeGreaterThan(0);
    expect(r.items.every((g) => g.platforms.length === 2)).toBe(true);
  });
  it('PS4 or PS5 tokens are OR-ed', () => {
    const only4 = runLocalQuery(games, null, q({ platforms: ['PS4'] })).total;
    const only5 = runLocalQuery(games, null, q({ platforms: ['PS5'] })).total;
    const either = runLocalQuery(games, null, q({ platforms: ['PS4', 'PS5'] })).total;
    expect(either).toBe(games.length);
    expect(either).toBeLessThanOrEqual(only4 + only5);
  });
  it('multiplayer / single-player / age', () => {
    const multi = runLocalQuery(games, null, q({ multiplayer: true }));
    expect(multi.items.every((g) => g.onlineMultiplayer || g.localMultiplayer || (g.playersMax ?? 1) > 1)).toBe(true);
    const single = runLocalQuery(games, null, q({ singlePlayer: true }));
    expect(single.items.every((g) => (g.playersMin ?? 99) <= 1)).toBe(true);
    const kids = runLocalQuery(games, null, q({ maxAge: 7 }));
    expect(kids.items.length).toBeGreaterThan(0);
    expect(kids.items.every((g) => g.ageMin !== undefined && g.ageMin <= 7)).toBe(true);
  });
  it('verified-only and leaving-soon are empty for unverified demo data (never faked)', () => {
    expect(runLocalQuery(games, null, q({ verifiedOnly: true })).total).toBe(0);
    expect(runLocalQuery(games, null, q({ leavingSoon: true })).total).toBe(0);
    expect(runLocalQuery(games, null, q({ recentlyAdded: true })).total).toBe(0);
    expect(runLocalQuery(games, null, q({ hasAddDate: true })).total).toBe(0);
  });
  it('removed games are hidden unless asked for', () => {
    const list = games.map((g, i) => (i === 0 ? { ...g, status: 'REMOVED' as const } : g));
    expect(matchesFilters(list[0], q())).toBe(false);
    expect(matchesFilters(list[0], q({ includeRemoved: true }))).toBe(true);
  });
  it('region is respected: another region returns nothing', () => {
    expect(runLocalQuery(games, null, { region: 'US', pageSize: 50 }).total).toBe(0);
  });
  it('reset: EMPTY_FILTERS has no active filters and an empty query', () => {
    expect(activeFilterCount(EMPTY_FILTERS)).toBe(0);
    expect(activeFilterCount({ ...EMPTY_FILTERS, genres: ['a', 'b'], verifiedOnly: true, maxAge: 12 })).toBe(4);
    expect(filtersToQuery(EMPTY_FILTERS).genres).toBeUndefined();
  });
  it('paginates instead of returning everything', () => {
    const p0 = runLocalQuery(games, null, { region: 'IL', pageSize: 10, page: 0 });
    const p1 = runLocalQuery(games, null, { region: 'IL', pageSize: 10, page: 1 });
    expect(p0.items).toHaveLength(10);
    expect(p0.hasMore).toBe(true);
    expect(p0.total).toBe(games.length);
    expect(p0.items.map((g) => g.id)).not.toEqual(p1.items.map((g) => g.id));
  });
});

describe('search', () => {
  it('finds by title, developer, publisher', () => {
    expect(titles(runLocalQuery(games, index, q({ text: 'ghost of tsushima' })))[0]).toBe('Ghost of Tsushima');
    expect(titles(runLocalQuery(games, index, q({ text: 'Insomniac' }))).some((t) => t.includes('Spider-Man'))).toBe(true);
    expect(titles(runLocalQuery(games, index, q({ text: 'Capcom' }))).some((t) => t.includes('Resident Evil'))).toBe(true);
  });
  it('tolerates typos', () => {
    expect(titles(runLocalQuery(games, index, q({ text: 'gost of tsushma' }))).includes('Ghost of Tsushima')).toBe(true);
    expect(titles(runLocalQuery(games, index, q({ text: 'horizen zero dawn' }))).includes('Horizon Zero Dawn')).toBe(true);
  });
  it('searches by genre in Hebrew and English', () => {
    expect(titles(runLocalQuery(games, index, q({ text: 'מירוצים' }))).some((t) => t.includes('Gran Turismo'))).toBe(true);
    expect(titles(runLocalQuery(games, index, q({ text: 'racing' }))).some((t) => t.includes('Gran Turismo'))).toBe(true);
    expect(titles(runLocalQuery(games, index, q({ text: 'אימה' }))).some((t) => t.includes('Resident Evil'))).toBe(true);
  });
  it('matches Hebrew titles when the catalog has them', () => {
    const g: Game = { ...games[0], id: 'he-1', title: 'Some Game', titleHe: 'משחק לדוגמה' };
    const idx = buildSearchIndex([g]);
    expect(searchIds(idx, 'משחק לדוגמא')).toEqual(['he-1']);
    expect(searchIds(idx, 'מִשְׂחָק')).toEqual(['he-1']);
  });
  it('returns nothing for gibberish and for empty input', () => {
    expect(runLocalQuery(games, index, q({ text: 'zzzqqqxxx' })).total).toBe(0);
    expect(searchIds(index, '   ')).toEqual([]);
  });
  it('search combines with filters', () => {
    const r = runLocalQuery(games, index, q({ text: 'resident', platforms: ['PS5'], maxAge: 16 }));
    expect(r.total).toBe(0); // Resident Evil titles are 18+
  });
});

describe('preview mode', () => {
  it('adds clearly tagged sample dates without touching the real records', () => {
    const p = applyPreview(games, new Date('2026-06-01T12:00:00'));
    const dated = p.filter((g) => g.addedAt);
    const leaving = p.filter((g) => g.status === 'LEAVING_SOON');
    expect(dated.length).toBe(8);
    expect(leaving.length).toBe(4);
    expect(leaving.some((g) => !g.removalDate)).toBe(true);
    expect([...dated, ...leaving].every((g) => g.tags.includes('preview'))).toBe(true);
    expect(games.every((g) => !g.addedAt && g.status === 'UNVERIFIED')).toBe(true);
    expect(runLocalQuery(p, null, q({ recentlyAdded: true }), new Date('2026-06-01T12:00:00')).total).toBe(8);
    expect(runLocalQuery(p, null, q({ leavingSoon: true, sort: 'removal' })).items.at(-1)?.removalDate).toBeUndefined();
  });
});

describe('user data', () => {
  const T = 1_000;
  it('favorites, played (with undo) and ratings', () => {
    let d = U.emptyUserData();
    d = U.setFavorite(d, 'a', true, T);
    d = U.setPlayed(d, 'a', true, T);
    d = U.setRating(d, 'a', 4, T);
    expect(U.favoriteIds(d)).toEqual(['a']);
    expect(U.playedIds(d)).toEqual(['a']);
    expect(U.ratingOf(d, 'a')).toBe(4);
    d = U.setPlayed(d, 'a', false, T + 1);
    d = U.setFavorite(d, 'a', false, T + 1);
    expect(U.playedIds(d)).toEqual([]);
    expect(U.favoriteIds(d)).toEqual([]);
  });
  it('clamps ratings to 0..5', () => {
    expect(U.ratingOf(U.setRating(U.emptyUserData(), 'a', 99), 'a')).toBe(5);
    expect(U.ratingOf(U.setRating(U.emptyUserData(), 'a', -3), 'a')).toBe(0);
  });
  it('stats', () => {
    let d = U.emptyUserData();
    d = U.setRating(U.setRating(U.setFavorite(d, 'a', true), 'a', 5), 'b', 4);
    expect(U.userStats(d)).toMatchObject({ favorites: 1, rated: 2, avgRating: 4.5 });
  });
  it('recent views and searches are de-duplicated and capped', () => {
    let d = U.emptyUserData();
    for (let i = 0; i < 30; i++) d = U.addView(d, `g${i}`);
    d = U.addView(d, 'g5');
    expect(d.recentViews).toHaveLength(20);
    expect(d.recentViews[0].id).toBe('g5');
    for (let i = 0; i < 12; i++) d = U.addSearch(d, `query ${i}`);
    d = U.addSearch(d, 'QUERY 11');
    expect(d.recentSearches).toHaveLength(8);
    expect(d.recentSearches[0]).toBe('QUERY 11');
    expect(U.addSearch(d, 'a')).toBe(d); // too short
    expect(U.clearSearches(d).recentSearches).toEqual([]);
  });
  it('merge is last-write-wins and removals (tombstones) win over older adds', () => {
    const a = U.setFavorite(U.emptyUserData(), 'x', true, 100);
    const b = U.setFavorite(U.emptyUserData(), 'x', false, 200);
    expect(U.favoriteIds(U.mergeUserData(a, b))).toEqual([]);
    expect(U.favoriteIds(U.mergeUserData(b, a))).toEqual([]);
    const c = U.setFavorite(U.emptyUserData(), 'x', true, 300);
    expect(U.favoriteIds(U.mergeUserData(b, c))).toEqual(['x']);
    const r1 = U.setRating(U.emptyUserData(), 'x', 2, 100);
    const r2 = U.setRating(U.emptyUserData(), 'x', 5, 200);
    expect(U.ratingOf(U.mergeUserData(r1, r2), 'x')).toBe(5);
  });
  it('export -> import round trip', () => {
    let d = U.setRating(U.setPlayed(U.setFavorite(U.emptyUserData(), 'god-of-war', true, T), 'god-of-war', true, T), 'god-of-war', 5, T);
    d = U.addSearch(d, 'zelda');
    const file = JSON.stringify(U.buildExport(d, DEFAULT_SETTINGS));
    const res = U.parseImport(file);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.user).toEqual(d);
  });
  it('import rejects junk, wrong files and hostile keys', () => {
    expect(U.parseImport('not json')).toEqual({ ok: false, error: 'not-json' });
    expect(U.parseImport('{"app":"other"}')).toEqual({ ok: false, error: 'wrong-format' });
    const hostile = JSON.stringify({
      app: 'ps-plus-extra-hub', version: 1,
      user: { favorites: { ok: { v: true, at: 5 }, '__proto__': { v: true, at: 5 }, '<script>': { v: true, at: 5 }, bad: { v: 'yes', at: 5 } }, ratings: { g: { v: 9, at: 5 }, h: { v: 3, at: 5 } }, recentViews: 'x', recentSearches: [1, 'ok'] },
    });
    const res = U.parseImport(hostile);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(Object.keys(res.user.favorites)).toEqual(['ok']);
    expect(Object.keys(res.user.ratings)).toEqual(['h']);
    expect(res.user.recentSearches).toEqual(['ok']);
    expect(res.skipped).toBeGreaterThan(0);
    expect(({} as Record<string, unknown>).v).toBeUndefined(); // prototype not polluted
  });
});

describe('dates', () => {
  it('daysUntil is calendar-based', () => {
    const now = new Date(2026, 5, 1, 23, 59);
    expect(daysUntil('2026-06-01', now)).toBe(0);
    expect(daysUntil('2026-06-11', now)).toBe(10);
    expect(daysUntil('2026-05-30', now)).toBe(-2);
    expect(daysUntil(undefined, now)).toBeNull();
  });
  it('isoDay / formatDay', () => {
    expect(isoDay(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(formatDay('2026-01-05', 'en-GB')).toMatch(/5 Jan 2026/);
  });
});

describe('i18n', () => {
  const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
  it('Hebrew and English have the same keys, none empty, same placeholders', () => {
    expect(Object.keys(he).sort()).toEqual(Object.keys(en).sort());
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      expect(he[k], k).not.toBe('');
      expect(ph(he[k]), `placeholders of ${k}`).toBe(ph(en[k]));
    }
  });
  it('Hebrew strings actually contain Hebrew (not left in English) for UI labels', () => {
    const untranslated = (Object.keys(en) as (keyof typeof en)[]).filter((k) => !/[֐-׿]/.test(he[k]) && /[a-z]{4,}/i.test(en[k]) && !['app.name', 'fact.playersAtLeast'].includes(k));
    expect(untranslated).toEqual([]);
  });
});
