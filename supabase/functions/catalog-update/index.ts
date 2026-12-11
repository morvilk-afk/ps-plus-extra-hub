// Supabase Edge Function: scheduled / on-demand catalog update.
//
//   supabase functions deploy catalog-update
//   supabase secrets set --env-file supabase/.env.secrets
//
// Called by pg_cron (header x-update-secret) or by a signed-in administrator from the admin page.
// SERVICE-ROLE credentials stay inside this function. They are never sent to the browser.
//
// Safety rules (implemented in _shared/catalog-core/engine.ts and unit-tested):
//  * a failed source never changes catalog data
//  * a game is only REMOVED after being absent from several complete, authoritative, official snapshots
//  * weaker evidence can never overwrite or downgrade stronger evidence
// deno-lint-ignore-file no-explicit-any
import { createClient } from 'npm:@supabase/supabase-js@2';
import { runCatalogUpdate, type CatalogSourceProvider } from '../_shared/catalog-core/engine.ts';
import { JsonFeedProvider } from '../_shared/catalog-core/providers.ts';
import type { Evidence } from '../_shared/catalog-core/types.ts';
import { gameToRows, rowToGame } from '../_shared/db.ts';

const cors = {
  'Access-Control-Allow-Origin': Deno.env.get('ALLOWED_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-update-secret',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SECRET = Deno.env.get('CATALOG_UPDATE_SECRET');

function buildProviders(): CatalogSourceProvider[] {
  const out: CatalogSourceProvider[] = [];
  const feed = Deno.env.get('PROVIDER_FEED_URL');
  if (feed) {
    // The operator decides how much to trust the feed. Default is the SAFE one (third_party => records stay UNVERIFIED).
    const evidence = (Deno.env.get('PROVIDER_FEED_EVIDENCE') ?? 'third_party') as Evidence;
    out.push(new JsonFeedProvider({
      id: 'licensed-feed', name: Deno.env.get('PROVIDER_FEED_NAME') ?? 'licensed-feed', url: feed, apiKey: Deno.env.get('PROVIDER_FEED_KEY'),
      evidence, priority: 90, complete: Deno.env.get('PROVIDER_FEED_COMPLETE') === 'true',
      authoritative: Deno.env.get('PROVIDER_FEED_AUTHORITATIVE') === 'true' && evidence === 'official_catalog',
    }));
  }
  return out;
}

async function authorize(req: Request): Promise<'secret' | 'admin' | null> {
  if (SECRET && req.headers.get('x-update-secret') === SECRET) return 'secret';
  const auth = req.headers.get('Authorization');
  if (!auth) return null;
  const userClient = createClient(URL_, ANON, { global: { headers: { Authorization: auth } } });
  const { data: u } = await userClient.auth.getUser();
  if (!u.user) return null;
  const { data: isAdmin } = await userClient.rpc('is_admin');
  return isAdmin === true ? 'admin' : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ message: 'POST only' }, 405);
  const who = await authorize(req);
  if (!who) return json({ message: 'Unauthorized' }, 401);

  let region = 'IL';
  try {
    const body = await req.json();
    if (typeof body?.region === 'string' && /^[A-Z]{2}$/.test(body.region)) region = body.region;
  } catch { /* default region */ }

  const db = createClient(URL_, SERVICE, { auth: { persistSession: false } });

  // basic abuse protection: at most one automatic run per minute
  const { data: recent } = await db.from('catalog_update_logs').select('id').eq('region', region).neq('status', 'manual')
    .gte('started_at', new Date(Date.now() - 60_000).toISOString()).limit(1);
  if (recent?.length) return json({ status: 'skipped', message: 'An update ran less than a minute ago.' }, 429);

  const startedAt = new Date().toISOString();
  const providers = buildProviders();
  if (!providers.length) {
    await db.from('catalog_update_logs').insert({ region, started_at: startedAt, finished_at: new Date().toISOString(), status: 'failed', summary: 'No data provider configured (set PROVIDER_FEED_URL). Catalog left untouched.', triggered_by: who });
    return json({ status: 'failed', message: 'No data provider configured. Catalog left untouched.' });
  }

  // load current catalog (paged)
  const existing = [] as ReturnType<typeof rowToGame>[];
  const missingCounts: Record<string, number> = {};
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('v_catalog').select('*').eq('region', region).range(from, from + 999);
    if (error) return json({ status: 'failed', message: `Could not read catalog: ${error.message}` }, 500);
    existing.push(...data.map(rowToGame));
    if (data.length < 1000) break;
  }
  const { data: counts } = await db.from('catalog_availability').select('game_id, missing_count').eq('region', region).gt('missing_count', 0);
  for (const c of counts ?? []) missingCounts[c.game_id] = c.missing_count;

  const result = await runCatalogUpdate({ region, existing, providers, missingCounts });

  // apply (each game independently: one bad record never blocks the others)
  const applyErrors: string[] = [];
  for (const g of result.upserts) {
    const rows = gameToRows(g);
    const steps = [
      () => db.from('games').upsert(rows.game, { onConflict: 'id' }),
      () => db.from('game_platforms').delete().eq('game_id', g.id).then(() => db.from('game_platforms').insert(rows.platforms)),
      () => db.from('game_genres').delete().eq('game_id', g.id).then(() => rows.genres.length ? db.from('game_genres').insert(rows.genres) : { error: null }),
      () => db.from('catalog_availability').upsert({ ...rows.availability, missing_count: 0 }, { onConflict: 'game_id,region' }),
    ];
    for (const step of steps) {
      const { error } = (await step()) as { error: { message: string } | null };
      if (error) { applyErrors.push(`${g.id}: ${error.message}`); break; }
    }
  }
  for (const [id, n] of Object.entries(result.missingCounts)) {
    await db.from('catalog_availability').update({ missing_count: n }).eq('game_id', id).eq('region', region);
  }
  for (const id of Object.keys(missingCounts)) {
    if (!(id in result.missingCounts) && !result.upserts.some((u) => u.id === id)) {
      await db.from('catalog_availability').update({ missing_count: 0 }).eq('game_id', id).eq('region', region);
    }
  }

  const status = applyErrors.length && result.status === 'success' ? 'partial' : result.status;
  const summary = `${result.upserts.length} games changed, ${result.changes.filter((c) => !c.applied).length} need review` +
    (applyErrors.length ? `, ${applyErrors.length} failed to save` : '') +
    result.providerLogs.filter((l) => !l.ok).map((l) => `; ${l.providerId} failed after ${l.attempts} attempts (${l.error})`).join('');
  const { data: log } = await db.from('catalog_update_logs').insert({
    region, started_at: startedAt, finished_at: new Date().toISOString(), status, summary: summary.slice(0, 1000),
    provider_logs: result.providerLogs, changes: result.changes.slice(0, 500), triggered_by: who,
  }).select('id').single();
  if (log && result.changes.length) {
    await db.from('catalog_changes').insert(result.changes.slice(0, 500).map((c) => ({
      log_id: log.id, region, game_id: c.gameId, title: c.title ?? null, kind: c.kind, applied: c.applied, note: c.note ?? null, fields: c.fields ?? null,
      payload: c.before !== undefined || c.after !== undefined ? { before: c.before, after: c.after } : null,
    })));
  }
  return json({ status, message: summary, changes: result.changes.length, errors: applyErrors.slice(0, 10) });
});
