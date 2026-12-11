import { titleKey } from './normalize.ts';
import { validateBatch } from './validate.ts';
import {
  EVIDENCE_RANK,
  type AvailabilityStatus,
  type CatalogChange,
  type Evidence,
  type Game,
} from './types.ts';

/* ------------------------------------------------------------------ providers */

export interface SourceSnapshot {
  providerId: string;
  region: string;
  fetchedAt: string; // ISO
  /** The provider asserts that `records` covers the ENTIRE catalog for the region. */
  complete: boolean;
  /** The provider is an official / licensed source and may justify removals. */
  authoritative: boolean;
  records: unknown[];
  /** Per-record problems reported by the provider (e.g. a detail page failed to load). */
  errors?: { id?: string; message: string }[];
  sourceUrl?: string;
}

export interface CatalogSourceProvider {
  id: string;
  name: string;
  /** Higher = processed first (and wins ties). */
  priority: number;
  defaultEvidence: Evidence;
  fetchCatalog(region: string): Promise<SourceSnapshot>;
}

/* ------------------------------------------------------------------ retry */

export interface RetryOptions {
  attempts?: number;
  baseMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<{ value: T; attempts: number }> {
  const attempts = opts.attempts ?? 3;
  const base = opts.baseMs ?? 500;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      return { value: await fn(), attempts: i };
    } catch (e) {
      last = e;
      if (i < attempts) await sleep(base * 2 ** (i - 1));
    }
  }
  const err = new Error(last instanceof Error ? last.message : String(last));
  (err as Error & { attempts?: number }).attempts = attempts;
  throw err;
}

/* ------------------------------------------------------------------ merge */

const lower = (e: Evidence | undefined) => EVIDENCE_RANK[e ?? 'demo'];
const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const canon = (v: unknown): unknown => (Array.isArray(v) ? [...v].map(String).sort() : v ?? null);
const empty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

const METADATA_FIELDS = [
  'title', 'titleHe', 'originalTitle', 'description', 'descriptionHe', 'genre', 'subgenres', 'ageRating', 'ageMin',
  'playersMin', 'playersMax', 'onlineMultiplayer', 'localMultiplayer', 'accessibility', 'developer', 'publisher',
  'releaseDate', 'tier', 'addedAt', 'screenshots', 'backgroundUrl', 'storeUrl',
] as const;

/** Statuses an automatic run may freely improve. */
const SOFT_STATUSES: AvailabilityStatus[] = ['UNVERIFIED', 'ANNOUNCED_NOT_VERIFIED', 'SOURCE_ERROR'];

export function mergeGame(existing: Game, incoming: Game, fetchedAt: string): { game: Game; changes: CatalogChange[] } {
  const locked = new Set(existing.lockedFields ?? []);
  const canOverwrite = lower(incoming.source.evidence) >= lower(existing.source.evidence);
  const changes: CatalogChange[] = [];
  const next: Game = { ...existing };
  const base = { gameId: existing.id, title: existing.title, applied: true } as const;

  const metaChanged: string[] = [];
  for (const f of METADATA_FIELDS) {
    const inc = incoming[f];
    if (empty(inc) || locked.has(f) || same(inc, existing[f])) continue;
    // Never blank-out data; lower-trust sources only fill gaps.
    if (canOverwrite || empty(existing[f])) {
      (next as unknown as Record<string, unknown>)[f] = inc;
      metaChanged.push(f);
    }
  }
  if (metaChanged.length) changes.push({ ...base, kind: 'METADATA_CHANGED', fields: metaChanged });

  if (!empty(incoming.coverUrl) && !locked.has('coverUrl') && incoming.coverUrl !== existing.coverUrl && (canOverwrite || empty(existing.coverUrl))) {
    next.coverUrl = incoming.coverUrl;
    changes.push({ ...base, kind: 'COVER_UPDATED', before: existing.coverUrl, after: incoming.coverUrl });
  }
  if (!empty(incoming.trailerUrl) && !locked.has('trailerUrl') && incoming.trailerUrl !== existing.trailerUrl && (canOverwrite || empty(existing.trailerUrl))) {
    next.trailerUrl = incoming.trailerUrl;
    changes.push({ ...base, kind: 'TRAILER_UPDATED', before: existing.trailerUrl, after: incoming.trailerUrl });
  }
  if (!locked.has('platforms') && !same(incoming.platforms, existing.platforms) && canOverwrite) {
    next.platforms = incoming.platforms;
    changes.push({ ...base, kind: 'PLATFORM_CHANGED', before: existing.platforms, after: incoming.platforms });
  }
  if (incoming.removalDate && incoming.removalDate !== existing.removalDate && !locked.has('removalDate') && canOverwrite) {
    next.removalDate = incoming.removalDate;
    changes.push({ ...base, kind: 'REMOVAL_ANNOUNCED', before: existing.removalDate, after: incoming.removalDate });
  }

  // Status: official evidence can move things forward; weaker evidence can only improve "soft" statuses.
  if (!locked.has('status') && incoming.status !== existing.status) {
    const soft = SOFT_STATUSES.includes(existing.status);
    const ok = (canOverwrite && existing.status !== 'REMOVED') || (soft && incoming.status !== 'REMOVED');
    const downgradeOfVerified = existing.status === 'VERIFIED_AVAILABLE' && incoming.status === 'UNVERIFIED';
    if (ok && !downgradeOfVerified) {
      next.status = incoming.status;
      changes.push({ ...base, kind: 'STATUS_CHANGED', before: existing.status, after: incoming.status });
    }
  }
  if (next.status === 'VERIFIED_AVAILABLE' && incoming.status === 'VERIFIED_AVAILABLE') {
    next.lastVerifiedAt = incoming.lastVerifiedAt ?? fetchedAt;
    next.confidence = incoming.confidence;
    next.source = incoming.source;
  } else if (changes.length && canOverwrite) {
    next.source = incoming.source;
  }
  if (changes.length) next.updatedAt = fetchedAt;
  return { game: next, changes };
}

/* ------------------------------------------------------------------ engine */

export interface RunInput {
  region: string;
  existing: Game[];
  providers: CatalogSourceProvider[];
  now?: Date;
  retry?: RetryOptions;
  /** Consecutive complete+authoritative snapshots a game must be missing from before it becomes REMOVED. */
  missingRunsBeforeRemoval?: number;
  /** Persisted counters from previous runs (gameId -> consecutive misses). */
  missingCounts?: Record<string, number>;
}

export interface ProviderRunLog {
  providerId: string;
  ok: boolean;
  attempts: number;
  error?: string;
  received: number;
  accepted: number;
  rejected: number;
  complete?: boolean;
}

export interface RunResult {
  status: 'success' | 'partial' | 'failed';
  providerLogs: ProviderRunLog[];
  changes: CatalogChange[];
  /** Games to insert/update. Games not listed here are left untouched. */
  upserts: Game[];
  missingCounts: Record<string, number>;
}

export async function runCatalogUpdate(input: RunInput): Promise<RunResult> {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const threshold = input.missingRunsBeforeRemoval ?? 2;
  const providers = [...input.providers].sort((a, b) => b.priority - a.priority);
  const byId = new Map(input.existing.map((g) => [g.id, g]));
  const byKey = new Map<string, Game>();
  for (const g of input.existing) byKey.set(titleKey(g.title), g);

  const providerLogs: ProviderRunLog[] = [];
  const changes: CatalogChange[] = [];
  const upserts = new Map<string, Game>();
  const missingCounts = { ...(input.missingCounts ?? {}) };
  const seenIds = new Set<string>();
  let anyOk = false;
  let completeAuthoritative = false;

  for (const p of providers) {
    let snap: SourceSnapshot;
    try {
      const r = await withRetry(() => p.fetchCatalog(input.region), input.retry);
      snap = r.value;
      providerLogs.push({ providerId: p.id, ok: true, attempts: r.attempts, received: snap.records.length, accepted: 0, rejected: 0, complete: snap.complete });
    } catch (e) {
      // A failed source NEVER changes catalog data. It is only logged.
      providerLogs.push({
        providerId: p.id, ok: false, attempts: (e as { attempts?: number }).attempts ?? 1,
        error: e instanceof Error ? e.message : String(e), received: 0, accepted: 0, rejected: 0,
      });
      continue;
    }
    anyOk = true;
    const log = providerLogs[providerLogs.length - 1];
    const batch = validateBatch(snap.records, { defaultRegion: input.region, defaultEvidence: p.defaultEvidence, defaultSourceName: p.name, now });
    log.accepted = batch.games.length;
    log.rejected = batch.rejected.length;
    for (const r of batch.rejected) {
      changes.push({ kind: 'INVALID_RECORD', gameId: r.id ?? `#${r.index}`, note: r.errors.join('; '), applied: false });
    }

    const seenKeysThisSnap = new Map<string, string>();
    for (const inc of batch.games) {
      if (inc.region !== input.region) continue;
      if (upserts.has(inc.id) && seenIds.has(inc.id)) continue; // higher-priority provider already handled this id
      const key = titleKey(inc.title);
      const dupOf = seenKeysThisSnap.get(key);
      if (dupOf && dupOf !== inc.id) {
        changes.push({ kind: 'DUPLICATE_CANDIDATE', gameId: inc.id, title: inc.title, note: `same title as "${dupOf}" in the same snapshot`, applied: false });
        continue;
      }
      seenKeysThisSnap.set(key, inc.id);

      const match = byId.get(inc.id);
      if (!match) {
        const sameTitle = byKey.get(key);
        if (sameTitle && !(inc.externalIds && sameTitle.externalIds && Object.entries(inc.externalIds).some(([k, v]) => sameTitle.externalIds?.[k] === v))) {
          changes.push({ kind: 'DUPLICATE_CANDIDATE', gameId: inc.id, title: inc.title, note: `looks like existing "${sameTitle.id}" - needs administrator review`, applied: false });
          seenIds.add(sameTitle.id);
          continue;
        }
        const game = classifyNew(inc, snap.fetchedAt);
        upserts.set(game.id, game);
        seenIds.add(game.id);
        changes.push({ kind: 'NEW_GAME', gameId: game.id, title: game.title, after: game.status, applied: true });
        continue;
      }
      seenIds.add(match.id);
      const { game, changes: ch } = mergeGame(upserts.get(match.id) ?? match, inc, snap.fetchedAt);
      if (ch.length) {
        upserts.set(game.id, game);
        changes.push(...ch);
      }
    }

    for (const err of snap.errors ?? []) {
      const g = err.id ? byId.get(err.id) : undefined;
      if (g && SOFT_STATUSES.includes(g.status) && g.status !== 'SOURCE_ERROR') {
        upserts.set(g.id, { ...(upserts.get(g.id) ?? g), status: 'SOURCE_ERROR', updatedAt: nowIso });
        changes.push({ kind: 'STATUS_CHANGED', gameId: g.id, title: g.title, before: g.status, after: 'SOURCE_ERROR', note: err.message, applied: true });
      }
      // Verified games are deliberately left alone when a lookup fails.
    }

    if (snap.complete && snap.authoritative) {
      completeAuthoritative = true;
      for (const g of input.existing) {
        if (g.region !== input.region || g.status === 'REMOVED' || seenIds.has(g.id)) continue;
        if (g.source.evidence === 'demo') continue;
        const n = (missingCounts[g.id] ?? 0) + 1;
        missingCounts[g.id] = n;
        const locked = g.lockedFields?.includes('status');
        if (n >= threshold && !locked) {
          upserts.set(g.id, { ...(upserts.get(g.id) ?? g), status: 'REMOVED', updatedAt: nowIso });
          changes.push({ kind: 'REMOVED', gameId: g.id, title: g.title, before: g.status, after: 'REMOVED', note: `missing from ${n} consecutive complete official snapshots`, applied: true });
        } else {
          changes.push({ kind: 'MISSING_FROM_SOURCE', gameId: g.id, title: g.title, note: `missing ${n}/${threshold} - not removed yet`, applied: false });
        }
      }
    }
  }
  if (completeAuthoritative) for (const id of seenIds) delete missingCounts[id];

  const okCount = providerLogs.filter((l) => l.ok).length;
  const status: RunResult['status'] = !anyOk ? 'failed' : okCount === providerLogs.length ? 'success' : 'partial';
  return { status, providerLogs, changes, upserts: [...upserts.values()], missingCounts };
}

/** Status assignment for a brand-new record: strictly derived from the strength of the evidence. */
export function classifyNew(inc: Game, fetchedAt: string): Game {
  const g: Game = { ...inc };
  const ev = inc.source.evidence;
  if (g.status === 'LEAVING_SOON' || g.status === 'REMOVED') {
    /* keep what the validator derived from an official removal date */
  } else if (ev === 'official_catalog') {
    g.status = 'VERIFIED_AVAILABLE';
    g.lastVerifiedAt = inc.lastVerifiedAt ?? fetchedAt;
    g.confidence = 'high';
  } else if (ev === 'announcement') {
    g.status = 'ANNOUNCED_NOT_VERIFIED';
    g.confidence = 'medium';
  } else if (ev !== 'manual') {
    g.status = 'UNVERIFIED';
    g.confidence = 'low';
  }
  g.updatedAt = fetchedAt;
  return g;
}
