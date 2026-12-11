// Runs the REAL migration in an in-process PostgreSQL (PGlite) with a minimal Supabase "auth" stub,
// then checks constraints, RLS, admin functions and search. It does not need a Supabase project.
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ADMIN = '00000000-0000-0000-0000-0000000000a1';
const USER_A = '00000000-0000-0000-0000-0000000000b1';
const USER_B = '00000000-0000-0000-0000-0000000000b2';
let db: PGlite;

async function as(role: 'anon' | 'authenticated' | 'postgres', uid?: string) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  if (role !== 'postgres') await db.exec(`set role ${role}`);
}
const rec = (over: Record<string, unknown> = {}) => JSON.stringify({
  id: 'test-game', title: 'Test Game', genre: 'action', platforms: ['PS5'], subgenres: ['indie'], region: 'IL', tier: 'UNKNOWN',
  status: 'UNVERIFIED', evidence: 'manual', source_name: 'Admin', confidence: 'low', tags: ['story'], screenshots: [], ...over,
});
const upsert = (over?: Record<string, unknown>) => db.query('select public.admin_upsert_game($1::jsonb)', [rec(over)]);

beforeAll(async () => {
  db = new PGlite({ extensions: { pg_trgm } });
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
  `);
  await db.exec(readFileSync('supabase/migrations/0001_schema.sql', 'utf8'));
  await db.exec(`insert into auth.users (id) values ('${ADMIN}'), ('${USER_A}'), ('${USER_B}'); insert into public.admin_users (user_id) values ('${ADMIN}');`);
}, 60_000);
afterAll(async () => { await db?.close(); });

describe('migration', () => {
  it('creates all required tables with RLS enabled', async () => {
    await as('postgres');
    const want = ['games', 'game_platforms', 'game_genres', 'catalog_regions', 'catalog_availability', 'catalog_sources', 'catalog_update_logs', 'favorites', 'played_games', 'user_ratings', 'users', 'admin_users'];
    const r = await db.query<{ relname: string; relrowsecurity: boolean }>(`select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'`);
    const by = new Map(r.rows.map((x) => [x.relname, x.relrowsecurity]));
    for (const t of want) expect(by.get(t), t).toBe(true);
  });
  it('creates the required indexes', async () => {
    const r = await db.query<{ indexdef: string }>(`select indexdef from pg_indexes where schemaname = 'public'`);
    const all = r.rows.map((x) => x.indexdef).join('\n');
    expect(all).toMatch(/lower\(title\)/);
    expect(all).toMatch(/game_platforms USING btree \(platform\)/);
    expect(all).toMatch(/game_genres USING btree \(genre\)/);
    expect(all).toMatch(/\(region, status\)/);
    expect(all).toMatch(/added_at/);
    expect(all).toMatch(/games USING btree \(genre\)/);
  });
  it('is idempotent (can be applied twice)', async () => {
    await as('postgres');
    await expect(db.exec(readFileSync('supabase/migrations/0001_schema.sql', 'utf8'))).resolves.toBeDefined();
  }, 30_000);
});

describe('honesty rules enforced by the database', () => {
  it('rejects VERIFIED_AVAILABLE with third-party evidence or without a timestamp', async () => {
    await as('postgres');
    await db.exec(`insert into games (id, title, genre) values ('hx', 'HX', 'action');`);
    await expect(db.exec(`insert into catalog_availability (game_id, region, status, evidence, last_verified_at) values ('hx','IL','VERIFIED_AVAILABLE','third_party', now())`)).rejects.toThrow(/verified_needs_evidence/);
    await expect(db.exec(`insert into catalog_availability (game_id, region, status, evidence) values ('hx','IL','VERIFIED_AVAILABLE','official_catalog')`)).rejects.toThrow(/verified_needs_evidence/);
    await expect(db.exec(`insert into catalog_availability (game_id, region, status, evidence, last_verified_at) values ('hx','IL','VERIFIED_AVAILABLE','official_catalog', now())`)).resolves.toBeDefined();
  });
  it('rejects removal dates from third-party or demo sources', async () => {
    await as('postgres');
    await db.exec(`insert into games (id, title, genre) values ('hy', 'HY', 'action');`);
    await expect(db.exec(`insert into catalog_availability (game_id, region, evidence, removal_date) values ('hy','IL','third_party','2027-01-01')`)).rejects.toThrow(/removal_needs_evidence/);
    await expect(db.exec(`insert into catalog_availability (game_id, region, evidence, removal_date, status) values ('hy','IL','announcement','2027-01-01','LEAVING_SOON')`)).resolves.toBeDefined();
  });
  it('rejects non-https urls and bad ids', async () => {
    await as('postgres');
    await expect(db.exec(`insert into games (id, title, genre, trailer_url) values ('bad1', 'x', 'action', 'javascript:alert(1)')`)).rejects.toThrow();
    await expect(db.exec(`insert into games (id, title, genre) values ('Bad Id!', 'x', 'action')`)).rejects.toThrow();
  });
});

describe('admin functions + RLS', () => {
  it('a non-admin cannot write catalog data (function or table)', async () => {
    await as('authenticated', USER_A);
    await expect(upsert()).rejects.toThrow(/admin only/);
    await expect(db.exec(`insert into games (id, title, genre) values ('hack', 'x', 'action')`)).rejects.toThrow(/row-level security/);
    await expect(db.exec(`select public.admin_verify_game('hx', 'IL')`)).rejects.toThrow(/admin only/);
  });
  it('anon cannot call admin functions at all', async () => {
    await as('anon');
    await expect(upsert()).rejects.toThrow(/permission denied/);
  });
  it('an admin can add a game, which shows up in v_catalog for everyone', async () => {
    await as('authenticated', ADMIN);
    await upsert();
    await upsert({ title: 'Test Game Renamed' });
    await as('anon');
    const r = await db.query<{ title: string; platforms: string[]; subgenres: string[]; status: string; tags: string[] }>(`select * from v_catalog where id = 'test-game' and region = 'IL'`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ title: 'Test Game Renamed', platforms: ['PS5'], subgenres: ['indie'], status: 'UNVERIFIED', tags: ['story'] });
  });
  it('admin_verify_game stamps manual evidence + time and respects removal dates', async () => {
    await as('authenticated', ADMIN);
    await db.exec(`select public.admin_verify_game('test-game', 'IL')`);
    const r = await db.query<{ status: string; evidence: string; last_verified_at: string; confidence: string }>(`select * from catalog_availability where game_id = 'test-game'`);
    expect(r.rows[0]).toMatchObject({ status: 'VERIFIED_AVAILABLE', evidence: 'manual', confidence: 'high' });
    expect(r.rows[0].last_verified_at).toBeTruthy();
    await upsert({ id: 'leaving-game', title: 'Leaving Game', status: 'LEAVING_SOON', removal_date: '2027-02-01', evidence: 'announcement' });
    await db.exec(`select public.admin_verify_game('leaving-game', 'IL')`);
    const l = await db.query<{ status: string }>(`select status from catalog_availability where game_id = 'leaving-game'`);
    expect(l.rows[0].status).toBe('LEAVING_SOON');
  });
  it('admin_set_status locks the status field and logs history', async () => {
    await as('authenticated', ADMIN);
    await db.exec(`select public.admin_set_status('test-game', 'IL', 'REMOVED', 'test')`);
    const g = await db.query<{ locked_fields: string[] }>(`select locked_fields from games where id = 'test-game'`);
    expect(g.rows[0].locked_fields).toContain('status');
    const logs = await db.query<{ n: number }>(`select count(*)::int n from catalog_update_logs where status = 'manual'`);
    expect(logs.rows[0].n).toBeGreaterThan(2);
  });
  it('admin_upsert_game cannot smuggle a fake verification (constraint still applies)', async () => {
    await as('authenticated', ADMIN);
    await expect(upsert({ id: 'sneaky', title: 'Sneaky', status: 'VERIFIED_AVAILABLE', evidence: 'third_party', last_verified_at: new Date().toISOString() })).rejects.toThrow(/verified_needs_evidence/);
  });
  it('update logs and sources are invisible to normal users', async () => {
    await as('authenticated', USER_A);
    expect((await db.query(`select * from catalog_update_logs`)).rows).toHaveLength(0);
    expect((await db.query(`select * from catalog_sources`)).rows).toHaveLength(0);
    await as('authenticated', ADMIN);
    expect((await db.query(`select * from catalog_sources`)).rows.length).toBeGreaterThan(0);
  });
  it('admin_users cannot be edited through the API', async () => {
    await as('authenticated', USER_A);
    await expect(db.exec(`insert into admin_users (user_id) values ('${USER_A}')`)).rejects.toThrow();
    expect((await db.query(`select * from admin_users`)).rows).toHaveLength(0);
    await as('authenticated', ADMIN);
    expect((await db.query(`select * from public.is_admin()`)).rows[0]).toMatchObject({ is_admin: true });
  });
});

describe('user data privacy', () => {
  it('each user only sees and writes their own rows', async () => {
    await as('authenticated', USER_A);
    await db.exec(`insert into favorites (user_id, game_id) values ('${USER_A}', 'test-game')`);
    await db.exec(`insert into user_ratings (user_id, game_id, stars) values ('${USER_A}', 'test-game', 5)`);
    await expect(db.exec(`insert into favorites (user_id, game_id) values ('${USER_B}', 'test-game')`)).rejects.toThrow(/row-level security/);
    await as('authenticated', USER_B);
    expect((await db.query(`select * from favorites`)).rows).toHaveLength(0);
    expect((await db.query(`select * from user_ratings`)).rows).toHaveLength(0);
    await as('anon');
    await expect(db.query(`select * from favorites`)).rejects.toThrow(/permission denied/);
  });
  it('ratings are range-checked', async () => {
    await as('authenticated', USER_A);
    await expect(db.exec(`insert into user_ratings (user_id, game_id, stars) values ('${USER_A}', 'g2', 6)`)).rejects.toThrow();
  });
  it('community stats expose aggregates only, and withhold the average below 3 ratings', async () => {
    await as('authenticated', USER_B);
    await db.exec(`insert into favorites (user_id, game_id) values ('${USER_B}', 'test-game')`);
    await db.exec(`insert into user_ratings (user_id, game_id, stars) values ('${USER_B}', 'test-game', 3)`);
    await as('anon');
    const s = await db.query<Record<string, unknown>>(`select * from v_game_stats where game_id = 'test-game'`);
    expect(s.rows[0]).toMatchObject({ favorite_count: 2, rating_count: 2, rating_avg: null });
    expect(Object.keys(s.rows[0])).not.toContain('user_id');
    await as('postgres');
    await db.exec(`insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000b3'); insert into user_ratings (user_id, game_id, stars) values ('00000000-0000-0000-0000-0000000000b3', 'test-game', 4)`);
    await as('anon');
    const s3 = await db.query<{ rating_avg: number }>(`select rating_avg from v_game_stats where game_id = 'test-game'`);
    expect(s3.rows[0].rating_avg).toBe(4);
  });
  it('popular_game_ids is based on real favourites only', async () => {
    await as('anon');
    const r = await db.query<{ id: string }>(`select * from popular_game_ids('IL', 10)`);
    expect(r.rows.map((x) => x.id)).toEqual([]); // test-game is REMOVED above, so it is excluded
  });
  it('a new auth user gets a profile row automatically', async () => {
    await as('postgres');
    const r = await db.query(`select id from public.users where id = '${USER_A}'`);
    expect(r.rows).toHaveLength(1);
  });
});

describe('search_catalog_ids', () => {
  it('finds exact, partial, typo and publisher queries; hides removed games', async () => {
    await as('authenticated', ADMIN);
    await upsert({ id: 'ghost-of-tsushima', title: 'Ghost of Tsushima', developer: 'Sucker Punch Productions', publisher: 'Sony Interactive Entertainment' });
    await upsert({ id: 'horizon-zero-dawn', title: 'Horizon Zero Dawn', developer: 'Guerrilla Games' });
    await upsert({ id: 'hebrew-game', title: 'Some Game', title_he: 'משחק לדוגמה' });
    await as('anon');
    const ids = async (q: string) => (await db.query<{ id: string }>(`select id from search_catalog_ids($1, 'IL')`, [q])).rows.map((r) => r.id);
    expect((await ids('ghost'))[0]).toBe('ghost-of-tsushima');
    expect((await ids('gost of tsushma'))[0]).toBe('ghost-of-tsushima');
    expect(await ids('sucker punch')).toContain('ghost-of-tsushima');
    expect(await ids('guerrilla')).toContain('horizon-zero-dawn');
    expect(await ids('horizen zero dawn')).toContain('horizon-zero-dawn');
    expect(await ids('משחק לדוגמא')).toContain('hebrew-game');
    expect(await ids('zzzzqqq')).toEqual([]);
    expect(await ids('test game renamed')).toEqual([]); // that game is REMOVED
    expect(await ids("100%_'; drop table games;--")).toEqual([]); // wildcard / injection characters are inert
    expect(await ids('a')).toEqual([]);
  });
  it('catalog_meta counts only non-removed games and reports verified ones', async () => {
    await as('anon');
    const m = await db.query<{ total: number; verified: number }>(`select total::int, verified::int from catalog_meta('IL')`);
    expect(m.rows[0].total).toBeGreaterThanOrEqual(4);
    expect(m.rows[0].verified).toBe(1); // only "hx" (official) - "test-game" was removed again
  });
});
