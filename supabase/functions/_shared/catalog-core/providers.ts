import type { CatalogSourceProvider, SourceSnapshot } from './engine.ts';
import type { Evidence } from './types.ts';

/**
 * Generic adapter for a PERMITTED data feed (your own export, a licensed API, a staged admin import).
 * It speaks plain JSON over HTTPS only. It never parses HTML, never logs in to anything and never tries to
 * get around authentication, paywalls or bot protection. If a feed is not configured, nothing is fetched.
 *
 * Expected payload:  [ {...game}, ... ]   or   { records: [...], complete?: boolean, generatedAt?: string }
 */
export interface JsonFeedConfig {
  id: string;
  name: string;
  url: string;
  apiKey?: string;
  priority?: number;
  evidence: Evidence;
  /** Treat the feed as covering the full catalog (needed before it may justify REMOVED). */
  complete?: boolean;
  authoritative?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class JsonFeedProvider implements CatalogSourceProvider {
  id: string;
  name: string;
  priority: number;
  defaultEvidence: Evidence;
  constructor(private cfg: JsonFeedConfig) {
    this.id = cfg.id;
    this.name = cfg.name;
    this.priority = cfg.priority ?? 10;
    this.defaultEvidence = cfg.evidence;
    if (!/^https:\/\//i.test(cfg.url)) throw new Error('feed url must be https');
  }

  async fetchCatalog(region: string): Promise<SourceSnapshot> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.cfg.timeoutMs ?? 15000);
    try {
      const u = new URL(this.cfg.url);
      u.searchParams.set('region', region);
      const res = await (this.cfg.fetchImpl ?? fetch)(u, {
        headers: { Accept: 'application/json', ...(this.cfg.apiKey ? { Authorization: `Bearer ${this.cfg.apiKey}` } : {}) },
        signal: ctl.signal,
      });
      if (!res.ok) throw new Error(`${this.name}: HTTP ${res.status}`);
      const body = await res.json();
      const records = Array.isArray(body) ? body : Array.isArray(body?.records) ? body.records : null;
      if (!records) throw new Error(`${this.name}: unexpected payload shape`);
      return {
        providerId: this.id,
        region,
        fetchedAt: new Date().toISOString(),
        complete: Boolean(this.cfg.complete && (Array.isArray(body) || body.complete !== false)),
        authoritative: Boolean(this.cfg.authoritative),
        records,
        sourceUrl: this.cfg.url,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Records handed over directly (admin JSON/CSV import staged in the database, or tests). */
export class StaticProvider implements CatalogSourceProvider {
  constructor(
    public id: string,
    public name: string,
    private records: unknown[],
    public defaultEvidence: Evidence = 'manual',
    public priority = 50,
    private flags: { complete?: boolean; authoritative?: boolean } = {},
  ) {}
  async fetchCatalog(region: string): Promise<SourceSnapshot> {
    return {
      providerId: this.id, region, fetchedAt: new Date().toISOString(), records: this.records,
      complete: Boolean(this.flags.complete), authoritative: Boolean(this.flags.authoritative),
    };
  }
}

/**
 * Placeholder for the official PlayStation catalog. There is NO public API for it, and the HTML pages are
 * dynamic and do not label subscription tiers, so this provider intentionally refuses to run until a permitted
 * feed is configured. See docs/DATA_PROVIDERS.md.
 */
export class OfficialPlayStationProvider implements CatalogSourceProvider {
  id = 'playstation-official';
  name = 'PlayStation (official)';
  priority = 100;
  defaultEvidence: Evidence = 'official_catalog';
  async fetchCatalog(): Promise<SourceSnapshot> {
    throw new Error('Official provider not connected: no public API is available. Configure PROVIDER_FEED_URL with a permitted feed.');
  }
}
