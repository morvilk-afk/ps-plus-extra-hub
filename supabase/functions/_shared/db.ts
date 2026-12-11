import type { Game } from './catalog-core/types.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
export function rowToGame(r: Record<string, any>): Game {
  const n = <T,>(v: T | null | undefined) => (v === null ? undefined : v);
  return {
    id: r.id, title: r.title, titleHe: n(r.title_he), originalTitle: n(r.original_title), description: n(r.description),
    descriptionHe: n(r.description_he), coverUrl: n(r.cover_url), backgroundUrl: n(r.background_url), screenshots: r.screenshots ?? [],
    trailerUrl: n(r.trailer_url), genre: r.genre, subgenres: r.subgenres ?? [], platforms: r.platforms ?? [], ageRating: n(r.age_rating),
    ageMin: n(r.age_min), playersMin: n(r.players_min), playersMax: n(r.players_max), onlineMultiplayer: r.online_multiplayer ?? null,
    localMultiplayer: r.local_multiplayer ?? null, accessibility: r.accessibility ?? [], developer: n(r.developer), publisher: n(r.publisher),
    releaseDate: n(r.release_date), region: r.region, tier: r.tier, addedAt: n(r.added_at), removalDate: n(r.removal_date), status: r.status,
    source: { name: r.source_name ?? 'unknown', url: n(r.source_url), evidence: r.evidence ?? 'third_party' }, lastVerifiedAt: n(r.last_verified_at),
    confidence: r.confidence ?? 'low', storeUrl: n(r.store_url), tags: r.tags ?? [], lockedFields: r.locked_fields ?? [],
    externalIds: n(r.external_ids), updatedAt: n(r.updated_at),
  };
}

/** Splits a Game into the rows of the normalised tables. */
export function gameToRows(g: Game) {
  return {
    game: {
      id: g.id, title: g.title, title_he: g.titleHe ?? null, original_title: g.originalTitle ?? null, description: g.description ?? null,
      description_he: g.descriptionHe ?? null, cover_url: g.coverUrl ?? null, background_url: g.backgroundUrl ?? null, screenshots: g.screenshots,
      trailer_url: g.trailerUrl ?? null, genre: g.genre, age_rating: g.ageRating ?? null, age_min: g.ageMin ?? null, players_min: g.playersMin ?? null,
      players_max: g.playersMax ?? null, online_multiplayer: g.onlineMultiplayer, local_multiplayer: g.localMultiplayer, accessibility: g.accessibility,
      developer: g.developer ?? null, publisher: g.publisher ?? null, release_date: g.releaseDate ?? null, store_url: g.storeUrl ?? null,
      tags: g.tags, external_ids: g.externalIds ?? {}, locked_fields: g.lockedFields ?? [],
    },
    platforms: g.platforms.map((platform) => ({ game_id: g.id, platform })),
    genres: g.subgenres.map((genre) => ({ game_id: g.id, genre })),
    availability: {
      game_id: g.id, region: g.region, tier: g.tier, status: g.status, added_at: g.addedAt ?? null, removal_date: g.removalDate ?? null,
      source_name: g.source.name, source_url: g.source.url ?? null, evidence: g.source.evidence, last_verified_at: g.lastVerifiedAt ?? null,
      confidence: g.confidence,
    },
  };
}
