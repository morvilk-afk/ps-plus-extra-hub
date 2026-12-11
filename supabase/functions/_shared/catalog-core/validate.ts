import { isHttpsUrl, isIsoDate, slugify } from './normalize.ts';
import {
  PLATFORMS,
  STATUSES,
  type AvailabilityStatus,
  type Confidence,
  type Evidence,
  type Game,
  type Platform,
  type Tier,
} from './types.ts';

export interface ValidationOptions {
  defaultRegion?: string;
  now?: Date;
  /** Evidence to use when the record does not say (imports from an admin => 'manual'). */
  defaultEvidence?: Evidence;
  defaultSourceName?: string;
}

export type ValidationResult =
  | { ok: true; game: Game; warnings: string[] }
  | { ok: false; errors: string[] };

const TIERS: Tier[] = ['ESSENTIAL', 'EXTRA', 'DELUXE', 'UNKNOWN'];
const CONFIDENCES: Confidence[] = ['high', 'medium', 'low', 'none'];
const EVIDENCES: Evidence[] = ['official_catalog', 'announcement', 'manual', 'third_party', 'demo'];

const str = (v: unknown, max = 4000): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

const strList = (v: unknown, max = 40): string[] => {
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.split('|') : [];
  return arr.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean).slice(0, max);
};

const triBool = (v: unknown): boolean | null => {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (['true', 'yes', '1', 'y'].includes(s)) return true;
    if (['false', 'no', '0', 'n'].includes(s)) return false;
  }
  return null;
};

const int = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : (v as number);
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < 1000 ? n : undefined;
};

/** snake_case → camelCase so CSV/JSON from different tools both work. */
export function camelizeKeys(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) out[k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = v;
  return out;
}

/**
 * Validates and sanitises one raw record. NEVER invents data: unknown fields stay undefined/null,
 * invalid optional values are dropped with a warning, and weak evidence can never produce VERIFIED_AVAILABLE.
 */
export function validateGameRecord(rawIn: unknown, opts: ValidationOptions = {}): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!rawIn || typeof rawIn !== 'object' || Array.isArray(rawIn)) return { ok: false, errors: ['record is not an object'] };
  const raw = camelizeKeys(rawIn as Record<string, unknown>);
  const now = opts.now ?? new Date();

  const title = str(raw.title, 200);
  if (!title) errors.push('title is required');
  const id = str(raw.id, 100) ?? (title ? slugify(title) : undefined);
  if (id && !/^[a-z0-9][a-z0-9-_.]*$/i.test(id)) errors.push(`id "${id}" has invalid characters`);

  const platforms = strList(raw.platforms).map((p) => p.toUpperCase()) as Platform[];
  const badPlatforms = platforms.filter((p) => !PLATFORMS.includes(p));
  if (badPlatforms.length) errors.push(`unknown platform(s): ${badPlatforms.join(', ')}`);
  if (!platforms.length) errors.push('at least one platform (PS4/PS5) is required');

  const region = (str(raw.region, 5) ?? opts.defaultRegion ?? '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(region)) errors.push('region must be a 2-letter country code');

  const genre = str(raw.genre, 40)?.toLowerCase();
  if (!genre) errors.push('genre is required');

  const dateField = (name: string): string | undefined => {
    const v = raw[name];
    if (v === undefined || v === null || v === '') return undefined;
    if (isIsoDate(v)) return v;
    warnings.push(`${name} "${String(v)}" is not YYYY-MM-DD and was ignored`);
    return undefined;
  };
  const urlField = (name: string): string | undefined => {
    const v = raw[name];
    if (v === undefined || v === null || v === '') return undefined;
    if (isHttpsUrl(v)) return v;
    warnings.push(`${name} must be an https URL and was ignored`);
    return undefined;
  };

  const tier = ((str(raw.tier, 20) ?? 'UNKNOWN').toUpperCase() as Tier);
  if (!TIERS.includes(tier)) errors.push(`unknown tier "${String(raw.tier)}"`);

  let status = ((str(raw.status, 40) ?? 'UNVERIFIED').toUpperCase() as AvailabilityStatus);
  if (!STATUSES.includes(status)) {
    errors.push(`unknown status "${String(raw.status)}"`);
    status = 'UNVERIFIED';
  }

  const srcRaw = (typeof raw.source === 'object' && raw.source ? (raw.source as Record<string, unknown>) : {}) as Record<string, unknown>;
  const evidenceIn = (str(srcRaw.evidence ?? raw.sourceEvidence ?? raw.evidence, 30) ?? opts.defaultEvidence ?? 'third_party') as Evidence;
  const evidence: Evidence = EVIDENCES.includes(evidenceIn) ? evidenceIn : 'third_party';
  const source = {
    name: str(srcRaw.name ?? raw.sourceName, 100) ?? opts.defaultSourceName ?? 'unknown',
    url: isHttpsUrl(srcRaw.url ?? raw.sourceUrl) ? ((srcRaw.url ?? raw.sourceUrl) as string) : undefined,
    evidence,
  };
  if ((srcRaw.url ?? raw.sourceUrl) && !source.url) warnings.push('source url must be https and was ignored');

  const lastVerifiedAt = str(raw.lastVerifiedAt, 40);
  if (lastVerifiedAt && Number.isNaN(Date.parse(lastVerifiedAt))) {
    warnings.push('lastVerifiedAt is not a valid timestamp and was ignored');
  }
  const verifiedTs = lastVerifiedAt && !Number.isNaN(Date.parse(lastVerifiedAt)) ? lastVerifiedAt : undefined;

  // Honesty rule: VERIFIED_AVAILABLE needs official/manual evidence AND a verification timestamp.
  if (status === 'VERIFIED_AVAILABLE' && !(evidence === 'official_catalog' || evidence === 'manual')) {
    warnings.push(`status VERIFIED_AVAILABLE downgraded: evidence "${evidence}" cannot prove availability`);
    status = evidence === 'announcement' ? 'ANNOUNCED_NOT_VERIFIED' : 'UNVERIFIED';
  } else if (status === 'VERIFIED_AVAILABLE' && !verifiedTs) {
    warnings.push('status VERIFIED_AVAILABLE downgraded to UNVERIFIED: lastVerifiedAt is missing');
    status = 'UNVERIFIED';
  }

  let confidence = ((str(raw.confidence, 10) ?? '').toLowerCase() as Confidence);
  if (!CONFIDENCES.includes(confidence)) confidence = status === 'VERIFIED_AVAILABLE' ? 'high' : 'low';
  if (status !== 'VERIFIED_AVAILABLE' && confidence === 'high') confidence = 'medium';

  const addedAt = dateField('addedAt');
  const removalDate = dateField('removalDate');
  const releaseDate = dateField('releaseDate');
  if (removalDate && !(evidence === 'official_catalog' || evidence === 'announcement' || evidence === 'manual')) {
    warnings.push('removalDate ignored: only officially announced dates are accepted');
  }
  const removalOk = removalDate && ['official_catalog', 'announcement', 'manual'].includes(evidence) ? removalDate : undefined;
  if (addedAt && addedAt > now.toISOString().slice(0, 10)) warnings.push('addedAt is in the future');

  const trailerUrl = urlField('trailerUrl');
  const playersMin = int(raw.playersMin);
  const playersMax = int(raw.playersMax);
  if (playersMin !== undefined && playersMax !== undefined && playersMin > playersMax) {
    errors.push('playersMin cannot be greater than playersMax');
  }
  const ageMin = int(raw.ageMin);
  if (ageMin !== undefined && ageMin > 21) errors.push('ageMin looks wrong');

  if (errors.length || !title || !id || !genre) return { ok: false, errors };

  const game: Game = {
    id,
    title,
    titleHe: str(raw.titleHe, 200),
    originalTitle: str(raw.originalTitle, 200),
    description: str(raw.description),
    descriptionHe: str(raw.descriptionHe),
    coverUrl: urlField('coverUrl'),
    backgroundUrl: urlField('backgroundUrl'),
    screenshots: strList(raw.screenshots, 20).filter((u) => isHttpsUrl(u)),
    trailerUrl,
    genre,
    subgenres: strList(raw.subgenres, 10).map((s) => s.toLowerCase()),
    platforms: [...new Set(platforms)],
    ageRating: str(raw.ageRating, 20),
    ageMin,
    playersMin,
    playersMax,
    onlineMultiplayer: triBool(raw.onlineMultiplayer),
    localMultiplayer: triBool(raw.localMultiplayer),
    accessibility: strList(raw.accessibility, 20),
    developer: str(raw.developer, 150),
    publisher: str(raw.publisher, 150),
    releaseDate,
    region,
    tier,
    addedAt,
    removalDate: removalOk,
    status,
    source,
    lastVerifiedAt: verifiedTs,
    confidence,
    storeUrl: urlField('storeUrl'),
    tags: strList(raw.tags, 20).map((s) => s.toLowerCase()),
    lockedFields: strList(raw.lockedFields, 40),
  };
  // A removal date always means "leaving soon" unless the game is already marked removed.
  if (game.removalDate && game.status !== 'REMOVED' && game.status !== 'SOURCE_ERROR') game.status = 'LEAVING_SOON';
  return { ok: true, game, warnings };
}

export interface BatchValidation {
  games: Game[];
  rejected: { index: number; id?: string; errors: string[] }[];
  warnings: { index: number; id?: string; warnings: string[] }[];
}

export function validateBatch(records: unknown[], opts: ValidationOptions = {}): BatchValidation {
  const out: BatchValidation = { games: [], rejected: [], warnings: [] };
  records.forEach((r, index) => {
    const res = validateGameRecord(r, opts);
    const idGuess = (r as { id?: string })?.id;
    if (res.ok) {
      out.games.push(res.game);
      if (res.warnings.length) out.warnings.push({ index, id: res.game.id, warnings: res.warnings });
    } else out.rejected.push({ index, id: idGuess, errors: res.errors });
  });
  return out;
}
