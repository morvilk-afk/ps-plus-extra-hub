import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateBatch } from '../supabase/functions/_shared/catalog-core/validate.ts';

const file = JSON.parse(readFileSync('public/catalog/il.json', 'utf8'));
const res = validateBatch(file.games, { defaultRegion: 'IL', defaultEvidence: 'announcement' });

describe('shipped catalog (official announcements)', () => {
  it('every record passes validation (only warning allowed: an announced date that is still upcoming)', () => {
    expect(res.rejected ?? []).toHaveLength(0);
    expect(res.games).toHaveLength(file.games.length);
    const other = (res.warnings ?? []).flatMap((w: { warnings: string[] }) => w.warnings).filter((m: string) => m !== 'addedAt is in the future');
    expect(other).toEqual([]);
  });
  it('nothing is claimed as verified, and every record cites an official PlayStation Blog post', () => {
    for (const g of res.games) {
      expect(g.status).toBe('ANNOUNCED_NOT_VERIFIED');
      expect(g.source.evidence).toBe('announcement');
      expect(g.source.url).toMatch(/^https:\/\/blog\.playstation\.com\/2026\//);
      expect(g.lastVerifiedAt).toBeUndefined();
    }
  });
  it('no invented metadata: no removal dates, covers, trailers, developers or age ratings', () => {
    for (const g of file.games) {
      for (const k of ['removalDate', 'coverUrl', 'trailerUrl', 'developer', 'publisher', 'ageRating', 'releaseDate']) expect(g[k]).toBeUndefined();
    }
  });
  it('addedAt exists only where the post gives a single general date', () => {
    for (const g of file.games) {
      if (g.addedAt) expect(g.description).toContain('no regional exception stated');
      else expect(g.description).toContain('Israel is not mentioned');
    }
  });
  it('ids are unique and platforms are PS4/PS5 only', () => {
    expect(new Set(file.games.map((g: { id: string }) => g.id)).size).toBe(file.games.length);
    for (const g of file.games) for (const p of g.platforms) expect(['PS4', 'PS5']).toContain(p);
  });
});
