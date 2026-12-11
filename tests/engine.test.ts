import { describe, expect, it, vi } from 'vitest';
import { classifyNew, mergeGame, runCatalogUpdate, withRetry, type CatalogSourceProvider, type SourceSnapshot } from '../supabase/functions/_shared/catalog-core/engine.ts';
import { JsonFeedProvider, OfficialPlayStationProvider, StaticProvider } from '../supabase/functions/_shared/catalog-core/providers.ts';
import { validateGameRecord } from '../supabase/functions/_shared/catalog-core/validate.ts';
import type { Evidence, Game } from '../supabase/functions/_shared/catalog-core/types.ts';

const mk = (over: Record<string, unknown> = {}, evidence: Evidence = 'third_party'): Game => {
  const r = validateGameRecord({ title: 'Alpha', genre: 'action', platforms: ['PS5'], region: 'IL', source: { name: 's', evidence }, ...over }, { defaultEvidence: evidence });
  if (!r.ok) throw new Error(r.errors.join());
  return r.game;
};
const NOW = new Date('2026-06-01T10:00:00Z');
const noSleep = { attempts: 3, baseMs: 0, sleep: async () => undefined };
const prov = (id: string, records: unknown[], o: Partial<{ complete: boolean; authoritative: boolean; evidence: Evidence; priority: number }> = {}): CatalogSourceProvider => ({
  id, name: id, priority: o.priority ?? 10, defaultEvidence: o.evidence ?? 'third_party',
  fetchCatalog: async (region): Promise<SourceSnapshot> => ({ providerId: id, region, fetchedAt: NOW.toISOString(), records, complete: o.complete ?? false, authoritative: o.authoritative ?? false }),
});
const failing = (id: string): CatalogSourceProvider => ({ id, name: id, priority: 10, defaultEvidence: 'official_catalog', fetchCatalog: async () => { throw new Error('HTTP 503'); } });
const raw = (title: string, extra: Record<string, unknown> = {}) => ({ title, genre: 'action', platforms: ['PS5'], region: 'IL', ...extra });

describe('withRetry', () => {
  it('retries with backoff then succeeds', async () => {
    let n = 0;
    const sleep = vi.fn(async (_ms: number) => undefined);
    const r = await withRetry(async () => { if (++n < 3) throw new Error('x'); return 'ok'; }, { attempts: 3, baseMs: 100, sleep });
    expect(r).toEqual({ value: 'ok', attempts: 3 });
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([100, 200]);
  });
  it('gives up after max attempts', async () => {
    await expect(withRetry(async () => { throw new Error('boom'); }, noSleep)).rejects.toThrow('boom');
  });
});

describe('runCatalogUpdate - failures', () => {
  it('a failed source never changes or removes anything', async () => {
    const existing = [mk({ id: 'a', title: 'A', status: 'VERIFIED_AVAILABLE', lastVerifiedAt: '2026-01-01T00:00:00Z' }, 'official_catalog')];
    const res = await runCatalogUpdate({ region: 'IL', existing, providers: [failing('official')], now: NOW, retry: noSleep });
    expect(res.status).toBe('failed');
    expect(res.upserts).toEqual([]);
    expect(res.changes).toEqual([]);
    expect(res.providerLogs[0]).toMatchObject({ ok: false, attempts: 3, error: 'HTTP 503' });
  });
  it('one failing + one working provider is a partial run', async () => {
    const res = await runCatalogUpdate({ region: 'IL', existing: [], providers: [failing('x'), prov('y', [raw('New One')])], now: NOW, retry: noSleep });
    expect(res.status).toBe('partial');
    expect(res.upserts).toHaveLength(1);
  });
  it('the unconfigured official provider refuses instead of faking data', async () => {
    const res = await runCatalogUpdate({ region: 'IL', existing: [], providers: [new OfficialPlayStationProvider()], now: NOW, retry: noSleep });
    expect(res.status).toBe('failed');
    expect(res.providerLogs[0].error).toMatch(/not connected/i);
  });
});

describe('runCatalogUpdate - new games get status from evidence only', () => {
  it.each([
    ['official_catalog', 'VERIFIED_AVAILABLE'],
    ['announcement', 'ANNOUNCED_NOT_VERIFIED'],
    ['third_party', 'UNVERIFIED'],
  ] as const)('%s -> %s', async (evidence, status) => {
    const res = await runCatalogUpdate({ region: 'IL', existing: [], providers: [prov('p', [raw('Zed Game')], { evidence })], now: NOW, retry: noSleep });
    expect(res.upserts[0].status).toBe(status);
    expect(res.changes[0].kind).toBe('NEW_GAME');
    if (status === 'VERIFIED_AVAILABLE') expect(res.upserts[0].lastVerifiedAt).toBe(NOW.toISOString());
    else expect(res.upserts[0].lastVerifiedAt).toBeUndefined();
  });
  it('classifyNew never verifies third-party records', () => {
    expect(classifyNew(mk({}, 'third_party'), NOW.toISOString()).status).toBe('UNVERIFIED');
  });
});

describe('runCatalogUpdate - removal rules', () => {
  const existing = () => [mk({ id: 'a', title: 'Alpha', status: 'VERIFIED_AVAILABLE', lastVerifiedAt: '2026-01-01T00:00:00Z' }, 'official_catalog'), mk({ id: 'b', title: 'Beta', status: 'VERIFIED_AVAILABLE', lastVerifiedAt: '2026-01-01T00:00:00Z' }, 'official_catalog')];
  const only = (title: string) => [raw(title, { id: title.toLowerCase() === 'beta' ? 'b' : 'a' })];

  it('missing from an INCOMPLETE snapshot is ignored', async () => {
    const res = await runCatalogUpdate({ region: 'IL', existing: existing(), providers: [prov('p', only('Alpha'), { complete: false, authoritative: true, evidence: 'official_catalog' })], now: NOW, retry: noSleep });
    expect(res.changes.find((c) => c.kind === 'REMOVED' || c.kind === 'MISSING_FROM_SOURCE')).toBeUndefined();
  });
  it('missing from a complete but NON-authoritative snapshot is ignored', async () => {
    const res = await runCatalogUpdate({ region: 'IL', existing: existing(), providers: [prov('p', only('Alpha'), { complete: true, authoritative: false })], now: NOW, retry: noSleep });
    expect(res.upserts.find((g) => g.status === 'REMOVED')).toBeUndefined();
  });
  it('first miss is only flagged, second consecutive miss removes', async () => {
    const p = prov('p', only('Alpha'), { complete: true, authoritative: true, evidence: 'official_catalog' });
    const r1 = await runCatalogUpdate({ region: 'IL', existing: existing(), providers: [p], now: NOW, retry: noSleep });
    expect(r1.changes.find((c) => c.kind === 'MISSING_FROM_SOURCE')).toMatchObject({ gameId: 'b', applied: false });
    expect(r1.upserts.find((g) => g.id === 'b')).toBeUndefined();
    expect(r1.missingCounts).toEqual({ b: 1 });
    const r2 = await runCatalogUpdate({ region: 'IL', existing: existing(), providers: [p], now: NOW, retry: noSleep, missingCounts: r1.missingCounts });
    expect(r2.upserts.find((g) => g.id === 'b')?.status).toBe('REMOVED');
    expect(r2.changes.find((c) => c.kind === 'REMOVED')).toMatchObject({ gameId: 'b', applied: true });
  });
  it('a game that reappears resets its miss counter', async () => {
    const both = prov('p', [raw('Alpha', { id: 'a' }), raw('Beta', { id: 'b' })], { complete: true, authoritative: true, evidence: 'official_catalog' });
    const r = await runCatalogUpdate({ region: 'IL', existing: existing(), providers: [both], now: NOW, retry: noSleep, missingCounts: { b: 1 } });
    expect(r.missingCounts).toEqual({});
  });
  it('demo records and status-locked games are never auto-removed', async () => {
    const demo = mk({ id: 'd', title: 'Demo' }, 'demo');
    const locked = mk({ id: 'l', title: 'Locked', lockedFields: ['status'] }, 'manual');
    const p = prov('p', [raw('Other', { id: 'o' })], { complete: true, authoritative: true, evidence: 'official_catalog' });
    const r = await runCatalogUpdate({ region: 'IL', existing: [demo, locked], providers: [p], now: NOW, retry: noSleep, missingCounts: { d: 5, l: 5 } });
    expect(r.upserts.filter((g) => g.status === 'REMOVED')).toHaveLength(0);
  });
});

describe('runCatalogUpdate - change detection & precedence', () => {
  it('detects platform, cover, trailer, metadata and removal announcements', async () => {
    const existing = [mk({ id: 'a', title: 'Alpha', developer: 'Old Dev' }, 'third_party')];
    const incoming = raw('Alpha', { id: 'a', platforms: ['PS4', 'PS5'], coverUrl: 'https://img.example/c.png', trailerUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', developer: 'New Dev', removalDate: '2026-08-01', source: { name: 'blog', evidence: 'announcement' } });
    const res = await runCatalogUpdate({ region: 'IL', existing, providers: [prov('p', [incoming], { evidence: 'announcement' })], now: NOW, retry: noSleep });
    const kinds = res.changes.map((c) => c.kind);
    expect(kinds).toEqual(expect.arrayContaining(['PLATFORM_CHANGED', 'COVER_UPDATED', 'TRAILER_UPDATED', 'METADATA_CHANGED', 'REMOVAL_ANNOUNCED']));
    const g = res.upserts[0];
    expect(g.developer).toBe('New Dev');
    expect(g.status).toBe('LEAVING_SOON');
    expect(g.removalDate).toBe('2026-08-01');
  });
  it('lower-trust sources cannot overwrite higher-trust data or blank it out', () => {
    const official = mk({ id: 'a', title: 'Alpha', developer: 'Real Dev', coverUrl: 'https://img.example/official.png', status: 'VERIFIED_AVAILABLE', lastVerifiedAt: '2026-01-01T00:00:00Z' }, 'official_catalog');
    const weak = mk({ id: 'a', title: 'Alpha', developer: 'Wrong Dev', coverUrl: 'https://img.example/weak.png', platforms: ['PS4'] }, 'third_party');
    const { game, changes } = mergeGame(official, weak, NOW.toISOString());
    expect(game.developer).toBe('Real Dev');
    expect(game.coverUrl).toBe('https://img.example/official.png');
    expect(game.platforms).toEqual(['PS5']);
    expect(game.status).toBe('VERIFIED_AVAILABLE');
    expect(changes).toHaveLength(0);
  });
  it('a weaker source may fill gaps but not overwrite', () => {
    const base = mk({ id: 'a', title: 'Alpha' }, 'manual');
    const weak = mk({ id: 'a', title: 'Alpha', developer: 'Filled In' }, 'third_party');
    expect(mergeGame(base, weak, NOW.toISOString()).game.developer).toBe('Filled In');
  });
  it('locked fields are never overwritten', () => {
    const base = mk({ id: 'a', title: 'Alpha', developer: 'Mine', lockedFields: ['developer'] }, 'manual');
    const strong = mk({ id: 'a', title: 'Alpha', developer: 'Theirs' }, 'official_catalog');
    expect(mergeGame(base, strong, NOW.toISOString()).game.developer).toBe('Mine');
  });
  it('a third-party source cannot downgrade a verified game to UNVERIFIED', () => {
    const v = mk({ id: 'a', title: 'Alpha', status: 'VERIFIED_AVAILABLE', lastVerifiedAt: '2026-01-01T00:00:00Z' }, 'manual');
    expect(mergeGame(v, mk({ id: 'a', title: 'Alpha' }, 'third_party'), NOW.toISOString()).game.status).toBe('VERIFIED_AVAILABLE');
  });
  it('per-record source errors only mark games that were never verified', async () => {
    const verified = mk({ id: 'v', title: 'V', status: 'VERIFIED_AVAILABLE', lastVerifiedAt: '2026-01-01T00:00:00Z' }, 'official_catalog');
    const soft = mk({ id: 's', title: 'S' }, 'third_party');
    const p: CatalogSourceProvider = { ...prov('p', []), fetchCatalog: async (region) => ({ providerId: 'p', region, fetchedAt: NOW.toISOString(), records: [], complete: false, authoritative: false, errors: [{ id: 'v', message: 'timeout' }, { id: 's', message: 'timeout' }] }) };
    const r = await runCatalogUpdate({ region: 'IL', existing: [verified, soft], providers: [p], now: NOW, retry: noSleep });
    expect(r.upserts.map((g) => [g.id, g.status])).toEqual([['s', 'SOURCE_ERROR']]);
  });
});

describe('runCatalogUpdate - duplicates and invalid records', () => {
  it('flags same-title records with different ids for review instead of creating a duplicate', async () => {
    const existing = [mk({ id: 'a', title: 'Alpha' })];
    const r = await runCatalogUpdate({ region: 'IL', existing, providers: [prov('p', [raw('Alpha (PS5)', { id: 'alpha-ps5' })])], now: NOW, retry: noSleep });
    expect(r.upserts).toHaveLength(0);
    expect(r.changes[0]).toMatchObject({ kind: 'DUPLICATE_CANDIDATE', applied: false });
  });
  it('flags duplicates inside one snapshot', async () => {
    const r = await runCatalogUpdate({ region: 'IL', existing: [], providers: [prov('p', [raw('Same', { id: 'one' }), raw('Same', { id: 'two' })])], now: NOW, retry: noSleep });
    expect(r.upserts).toHaveLength(1);
    expect(r.changes.some((c) => c.kind === 'DUPLICATE_CANDIDATE')).toBe(true);
  });
  it('rejects invalid records but still applies valid ones', async () => {
    const r = await runCatalogUpdate({ region: 'IL', existing: [], providers: [prov('p', [raw('Good'), { title: '' }])], now: NOW, retry: noSleep });
    expect(r.upserts).toHaveLength(1);
    expect(r.changes.some((c) => c.kind === 'INVALID_RECORD' && !c.applied)).toBe(true);
    expect(r.providerLogs[0]).toMatchObject({ accepted: 1, rejected: 1 });
  });
  it('ignores records for other regions', async () => {
    const r = await runCatalogUpdate({ region: 'IL', existing: [], providers: [prov('p', [{ ...raw('US Only'), region: 'US' }])], now: NOW, retry: noSleep });
    expect(r.upserts).toHaveLength(0);
  });
  it('higher priority provider wins for the same id', async () => {
    const hi = prov('hi', [raw('Alpha', { id: 'a', developer: 'Official Dev' })], { priority: 100, evidence: 'official_catalog' });
    const lo = prov('lo', [raw('Alpha', { id: 'a', developer: 'Other Dev' })], { priority: 1 });
    const r = await runCatalogUpdate({ region: 'IL', existing: [], providers: [lo, hi], now: NOW, retry: noSleep });
    expect(r.upserts).toHaveLength(1);
    expect(r.upserts[0].developer).toBe('Official Dev');
  });
});

describe('providers', () => {
  const okRes = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
  it('JsonFeedProvider only talks https and sends the key as a bearer token', async () => {
    expect(() => new JsonFeedProvider({ id: 'f', name: 'f', url: 'http://x.example', evidence: 'manual' })).toThrow();
    const fetchImpl = vi.fn(async () => okRes({ records: [raw('A')], complete: true }));
    const p = new JsonFeedProvider({ id: 'f', name: 'Feed', url: 'https://feed.example/catalog', apiKey: 'k', evidence: 'official_catalog', complete: true, authoritative: true, fetchImpl: fetchImpl as unknown as typeof fetch });
    const snap = await p.fetchCatalog('IL');
    expect(snap).toMatchObject({ complete: true, authoritative: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toContain('region=IL');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer k');
  });
  it('JsonFeedProvider surfaces HTTP errors and bad payloads', async () => {
    const mkp = (res: Response) => new JsonFeedProvider({ id: 'f', name: 'Feed', url: 'https://feed.example', evidence: 'manual', fetchImpl: (async () => res) as unknown as typeof fetch });
    await expect(mkp({ ok: false, status: 403 } as Response).fetchCatalog('IL')).rejects.toThrow('HTTP 403');
    await expect(mkp(okRes({ nope: true })).fetchCatalog('IL')).rejects.toThrow(/payload/);
  });
  it('a feed that says complete:false is never treated as complete', async () => {
    const p = new JsonFeedProvider({ id: 'f', name: 'F', url: 'https://feed.example', evidence: 'official_catalog', complete: true, authoritative: true, fetchImpl: (async () => okRes({ records: [], complete: false })) as unknown as typeof fetch });
    expect((await p.fetchCatalog('IL')).complete).toBe(false);
  });
  it('StaticProvider hands records over untouched', async () => {
    const s = await new StaticProvider('s', 's', [raw('X')]).fetchCatalog('IL');
    expect(s.records).toHaveLength(1);
    expect(s.complete).toBe(false);
  });
});
