# Data providers

Interface: `CatalogSourceProvider` in `supabase/functions/_shared/catalog-core/engine.ts`.
Each provider declares `evidence` (official_catalog > manual > announcement > third_party > demo), `priority`, `complete` (does one fetch return the whole catalog?) and `authoritative`.

| Provider | Use |
|---|---|
| `JsonFeedProvider` | Any HTTPS JSON feed you are **licensed/permitted** to use (bearer key optional, `?region=`). Records are validated; invalid ones are rejected and logged. |
| `StaticProvider` | Fixed list (tests, one-off imports). |
| `OfficialPlayStationProvider` | Placeholder that **throws "not connected"** on purpose. No official API exists; it must not pretend. |

Feed record fields: `id, title, platforms[], genre, tier, status, addedAt, removalDate, coverUrl, trailerUrl, …` (snake_case also accepted).

Trust rules (enforced in validator, engine and DB constraints):
* `VERIFIED_AVAILABLE` needs official/manual evidence **and** `lastVerifiedAt`; otherwise it is downgraded to `UNVERIFIED`.
* A removal date needs official, announcement or manual evidence.
* A game is `REMOVED` only after 2 consecutive complete, authoritative snapshots from an official provider. Third-party feeds can only raise a review item.
* Official sources: playstation.com/he-il/ps-plus/games, blog.playstation.com. gamesnitch.net: secondary reference only, never as proof; its terms were not reviewed and nothing is scraped from it.
