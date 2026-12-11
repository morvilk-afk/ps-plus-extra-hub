import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from '../supabase/functions/_shared/catalog-core/csv.ts';
import { isIsoDate, normalizeText, titleKey, youtubeId } from '../supabase/functions/_shared/catalog-core/normalize.ts';
import { validateBatch, validateGameRecord } from '../supabase/functions/_shared/catalog-core/validate.ts';

const base = { title: 'Test Game', genre: 'action', platforms: ['PS5'], region: 'IL' };

describe('validateGameRecord', () => {
  it('accepts a minimal record and never invents data', () => {
    const r = validateGameRecord(base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.game.id).toBe('test-game');
    expect(r.game.status).toBe('UNVERIFIED');
    expect(r.game.trailerUrl).toBeUndefined();
    expect(r.game.coverUrl).toBeUndefined();
    expect(r.game.addedAt).toBeUndefined();
    expect(r.game.onlineMultiplayer).toBeNull();
    expect(r.game.lastVerifiedAt).toBeUndefined();
  });
  it('rejects missing title, bad platform, bad region', () => {
    expect(validateGameRecord({ ...base, title: '' }).ok).toBe(false);
    expect(validateGameRecord({ ...base, platforms: ['XBOX'] }).ok).toBe(false);
    expect(validateGameRecord({ ...base, platforms: [] }).ok).toBe(false);
    expect(validateGameRecord({ ...base, region: 'Israel' }).ok).toBe(false);
    expect(validateGameRecord('nope').ok).toBe(false);
  });
  it('cannot be VERIFIED_AVAILABLE with weak evidence', () => {
    for (const evidence of ['third_party', 'demo', 'announcement']) {
      const r = validateGameRecord({ ...base, status: 'VERIFIED_AVAILABLE', lastVerifiedAt: new Date().toISOString(), source: { name: 'x', evidence } });
      expect(r.ok && r.game.status).not.toBe('VERIFIED_AVAILABLE');
    }
  });
  it('VERIFIED_AVAILABLE needs a verification timestamp', () => {
    const r = validateGameRecord({ ...base, status: 'VERIFIED_AVAILABLE', source: { name: 'x', evidence: 'official_catalog' } });
    expect(r.ok && r.game.status).toBe('UNVERIFIED');
    const ok = validateGameRecord({ ...base, status: 'VERIFIED_AVAILABLE', lastVerifiedAt: '2026-01-02T10:00:00Z', source: { name: 'x', evidence: 'official_catalog' } });
    expect(ok.ok && ok.game.status).toBe('VERIFIED_AVAILABLE');
  });
  it('ignores removal dates that are not officially sourced and never invents one', () => {
    const weak = validateGameRecord({ ...base, removalDate: '2026-03-01', source: { name: 'x', evidence: 'third_party' } });
    expect(weak.ok && weak.game.removalDate).toBeUndefined();
    const official = validateGameRecord({ ...base, removalDate: '2026-03-01', source: { name: 'blog', evidence: 'announcement' } });
    expect(official.ok && official.game.removalDate).toBe('2026-03-01');
    expect(official.ok && official.game.status).toBe('LEAVING_SOON');
  });
  it('drops invalid urls and dates with warnings instead of keeping them', () => {
    const r = validateGameRecord({ ...base, coverUrl: 'http://insecure.example/x.png', trailerUrl: 'javascript:alert(1)', releaseDate: '2026-13-40', screenshots: ['https://ok.example/a.png', 'ftp://bad'] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.game.coverUrl).toBeUndefined();
    expect(r.game.trailerUrl).toBeUndefined();
    expect(r.game.releaseDate).toBeUndefined();
    expect(r.game.screenshots).toEqual(['https://ok.example/a.png']);
    expect(r.warnings.length).toBeGreaterThanOrEqual(3);
  });
  it('accepts snake_case keys and pipe-separated lists (CSV friendly)', () => {
    const r = validateGameRecord({ title: 'A', genre: 'rpg', platforms: 'PS4|PS5', region: 'IL', online_multiplayer: 'yes', players_max: '4', tags: 'co-op|story' });
    expect(r.ok && r.game.platforms).toEqual(['PS4', 'PS5']);
    expect(r.ok && r.game.onlineMultiplayer).toBe(true);
    expect(r.ok && r.game.playersMax).toBe(4);
    expect(r.ok && r.game.tags).toEqual(['co-op', 'story']);
  });
  it('batch validation reports rejected rows with their index', () => {
    const b = validateBatch([base, { ...base, title: '' }, null], {});
    expect(b.games).toHaveLength(1);
    expect(b.rejected.map((r) => r.index)).toEqual([1, 2]);
  });
});

describe('normalize helpers', () => {
  it('normalizes Hebrew niqqud, punctuation and case', () => {
    expect(normalizeText('  שָׁלוֹם,  Hello!! ')).toBe('שלום hello');
    expect(normalizeText("Marvel's Spider-Man")).toBe('marvels spider man');
  });
  it('titleKey ignores edition and platform words', () => {
    expect(titleKey('Ghost of Tsushima DIRECTOR\'S CUT (PS5)')).toBe(titleKey('Ghost of Tsushima'));
  });
  it('youtubeId only accepts https YouTube urls', () => {
    expect(youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeId('http://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(youtubeId('https://evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(youtubeId('https://www.youtube.com/watch?v=short')).toBeNull();
  });
  it('isIsoDate rejects impossible dates', () => {
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('2026-02-28')).toBe(true);
  });
});

describe('csv', () => {
  it('round-trips commas, quotes and newlines', () => {
    const rows = [{ a: 'x,y', b: 'say "hi"', c: 'line1\nline2' }];
    const back = parseCsv(toCsv(rows, ['a', 'b', 'c']));
    expect(back).toEqual(rows);
  });
  it('handles BOM and CRLF', () => {
    expect(parseCsv('﻿a,b\r\n1,2\r\n')).toEqual([{ a: '1', b: '2' }]);
  });
});
