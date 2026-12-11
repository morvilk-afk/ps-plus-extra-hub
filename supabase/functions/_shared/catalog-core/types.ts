// Single source of truth for catalog types. Used by the web app, the tests and the Edge Function.
// No runtime imports here so it works in Vite (browser) and Deno (Supabase Edge Functions).

export const PLATFORMS = ['PS4', 'PS5'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const STATUSES = [
  'VERIFIED_AVAILABLE',
  'ANNOUNCED_NOT_VERIFIED',
  'UNVERIFIED',
  'LEAVING_SOON',
  'REMOVED',
  'SOURCE_ERROR',
] as const;
export type AvailabilityStatus = (typeof STATUSES)[number];

export type Tier = 'ESSENTIAL' | 'EXTRA' | 'DELUXE' | 'UNKNOWN';
export type Confidence = 'high' | 'medium' | 'low' | 'none';

/** How strong the evidence behind a record is. Higher rank wins when sources disagree. */
export type Evidence = 'official_catalog' | 'announcement' | 'manual' | 'third_party' | 'demo';
export const EVIDENCE_RANK: Record<Evidence, number> = {
  official_catalog: 4,
  manual: 3, // an administrator checked it by hand
  announcement: 2,
  third_party: 1,
  demo: 0,
};

export interface SourceRef {
  name: string;
  url?: string;
  evidence: Evidence;
}

export interface Game {
  id: string;
  title: string;
  titleHe?: string;
  originalTitle?: string;
  description?: string;
  descriptionHe?: string;
  coverUrl?: string;
  backgroundUrl?: string;
  screenshots: string[];
  /** Only real, verified YouTube/https URLs. Never invented. */
  trailerUrl?: string;
  genre: string;
  subgenres: string[];
  platforms: Platform[];
  ageRating?: string; // e.g. "PEGI 16"
  ageMin?: number; // numeric minimum age, used by the filter
  playersMin?: number;
  playersMax?: number;
  onlineMultiplayer: boolean | null; // null = unknown
  localMultiplayer: boolean | null;
  accessibility: string[];
  developer?: string;
  publisher?: string;
  releaseDate?: string; // YYYY-MM-DD
  region: string; // ISO country code, e.g. "IL"
  tier: Tier;
  addedAt?: string; // YYYY-MM-DD, date added to the subscription (only if known)
  removalDate?: string; // YYYY-MM-DD, only if officially announced
  status: AvailabilityStatus;
  source: SourceRef;
  lastVerifiedAt?: string; // ISO timestamp
  confidence: Confidence;
  storeUrl?: string;
  /** Editorial/derived tags used by Discover: story, open-world, co-op, short, indie, hidden-gem */
  tags: string[];
  /** Fields an administrator has locked: automatic updates may not overwrite them. */
  lockedFields?: string[];
  externalIds?: Record<string, string>;
  updatedAt?: string;
}

export type ChangeKind =
  | 'NEW_GAME'
  | 'STATUS_CHANGED'
  | 'REMOVED'
  | 'MISSING_FROM_SOURCE'
  | 'PLATFORM_CHANGED'
  | 'METADATA_CHANGED'
  | 'COVER_UPDATED'
  | 'TRAILER_UPDATED'
  | 'REMOVAL_ANNOUNCED'
  | 'DUPLICATE_CANDIDATE'
  | 'INVALID_RECORD';

export interface CatalogChange {
  kind: ChangeKind;
  gameId: string;
  title?: string;
  fields?: string[];
  before?: unknown;
  after?: unknown;
  note?: string;
  /** true = applied automatically, false = needs administrator review */
  applied: boolean;
}

export interface CatalogMeta {
  region: string;
  lastUpdatedAt?: string;
  lastVerifiedAt?: string;
  total: number;
  verified: number;
  lastRunStatus?: 'success' | 'partial' | 'failed' | 'never';
  dataMode: 'demo' | 'imported' | 'live';
}
