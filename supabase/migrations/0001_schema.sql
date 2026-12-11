-- PS PLUS EXTRA HUB - database schema (PostgreSQL / Supabase)
-- Run with:  supabase db push      (or paste into the Supabase SQL editor)
-- Honesty rules are enforced by the DATABASE itself (see constraint verified_needs_evidence).

create extension if not exists pg_trgm;

/* ------------------------------------------------------------------ reference data */
create table if not exists public.catalog_regions (
  code           text primary key check (code ~ '^[A-Z]{2}$'),
  name           text not null,
  enabled        boolean not null default false,
  default_locale text not null default 'en'
);

create table if not exists public.catalog_sources (
  id            uuid primary key default gen_random_uuid(),
  name          text not null unique,
  kind          text not null check (kind in ('official','blog','licensed_feed','manual','external_reference','demo')),
  url           text check (url is null or url ~ '^https://'),
  evidence      text not null check (evidence in ('official_catalog','announcement','manual','third_party','demo')),
  priority      int  not null default 10,
  authoritative boolean not null default false,  -- may justify REMOVED (only for complete official snapshots)
  enabled       boolean not null default false,
  notes         text
);

/* ------------------------------------------------------------------ games (region independent) */
create table if not exists public.games (
  id                text primary key check (id ~ '^[a-z0-9][a-z0-9_.-]{0,99}$'),
  title             text not null check (char_length(title) between 1 and 200),
  title_he          text,
  original_title    text,
  description       text,
  description_he    text,
  cover_url         text check (cover_url is null or cover_url ~ '^https://'),
  background_url    text check (background_url is null or background_url ~ '^https://'),
  screenshots       text[] not null default '{}',
  trailer_url       text check (trailer_url is null or trailer_url ~ '^https://'),
  genre             text not null,
  age_rating        text,
  age_min           smallint check (age_min between 0 and 21),
  players_min       smallint check (players_min >= 0),
  players_max       smallint check (players_max >= 0),
  online_multiplayer boolean,        -- null = unknown (never guessed)
  local_multiplayer  boolean,
  accessibility     text[] not null default '{}',
  developer         text,
  publisher         text,
  release_date      date,
  store_url         text check (store_url is null or store_url ~ '^https://'),
  tags              text[] not null default '{}',
  external_ids      jsonb not null default '{}'::jsonb,
  locked_fields     text[] not null default '{}',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint players_order check (players_min is null or players_max is null or players_min <= players_max)
);

create table if not exists public.game_platforms (
  game_id  text not null references public.games(id) on delete cascade,
  platform text not null check (platform in ('PS4','PS5')),
  primary key (game_id, platform)
);

create table if not exists public.game_genres (   -- sub-genres (the primary genre is games.genre)
  game_id text not null references public.games(id) on delete cascade,
  genre   text not null,
  primary key (game_id, genre)
);

/* ------------------------------------------------------------------ availability per region */
create table if not exists public.catalog_availability (
  game_id          text not null references public.games(id) on delete cascade,
  region           text not null references public.catalog_regions(code),
  tier             text not null default 'UNKNOWN' check (tier in ('ESSENTIAL','EXTRA','DELUXE','UNKNOWN')),
  status           text not null default 'UNVERIFIED' check (status in
                     ('VERIFIED_AVAILABLE','ANNOUNCED_NOT_VERIFIED','UNVERIFIED','LEAVING_SOON','REMOVED','SOURCE_ERROR')),
  added_at         date,
  removal_date     date,                       -- only when officially announced
  source_id        uuid references public.catalog_sources(id) on delete set null,
  source_name      text not null default 'unknown',
  source_url       text check (source_url is null or source_url ~ '^https://'),
  evidence         text not null default 'third_party' check (evidence in ('official_catalog','announcement','manual','third_party','demo')),
  last_verified_at timestamptz,
  confidence       text not null default 'low' check (confidence in ('high','medium','low','none')),
  missing_count    int  not null default 0,    -- consecutive complete+official snapshots that did not list the game
  updated_at       timestamptz not null default now(),
  primary key (game_id, region),
  -- A game can only be "verified available" with official/manual evidence AND a verification timestamp.
  constraint verified_needs_evidence check (
    status <> 'VERIFIED_AVAILABLE' or (evidence in ('official_catalog','manual') and last_verified_at is not null)),
  -- Removal dates may only come from official/announced/manual sources, never from third parties or demo data.
  constraint removal_needs_evidence check (
    removal_date is null or evidence in ('official_catalog','announcement','manual'))
);

/* ------------------------------------------------------------------ update logs & review queue */
create table if not exists public.catalog_update_logs (
  id            bigint generated always as identity primary key,
  region        text not null,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  status        text not null check (status in ('success','partial','failed','manual')),
  summary       text,
  provider_logs jsonb,
  changes       jsonb,
  triggered_by  text
);

create table if not exists public.catalog_changes (
  id          bigint generated always as identity primary key,
  log_id      bigint references public.catalog_update_logs(id) on delete cascade,
  region      text not null,
  game_id     text not null,
  title       text,
  kind        text not null,
  applied     boolean not null,
  note        text,
  fields      text[],
  payload     jsonb,
  created_at  timestamptz not null default now(),
  resolution  text check (resolution in ('accepted','dismissed')),
  resolved_at timestamptz,
  resolved_by uuid
);

/* ------------------------------------------------------------------ users */
create table if not exists public.users (        -- profile row for each auth user (no email or other PII stored here)
  id         uuid primary key references auth.users(id) on delete cascade,
  lang       text not null default 'he' check (lang in ('he','en')),
  created_at timestamptz not null default now()
);

create table if not exists public.admin_users (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- User tables intentionally have no FK to games: a saved game must survive catalog changes.
create table if not exists public.favorites (
  user_id    uuid not null references auth.users(id) on delete cascade,
  game_id    text not null check (game_id ~ '^[a-z0-9][a-z0-9_.-]{0,99}$'),
  active     boolean not null default true,       -- false = tombstone, needed for multi-device sync
  updated_at timestamptz not null default now(),
  primary key (user_id, game_id)
);
create table if not exists public.played_games (
  user_id    uuid not null references auth.users(id) on delete cascade,
  game_id    text not null check (game_id ~ '^[a-z0-9][a-z0-9_.-]{0,99}$'),
  active     boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (user_id, game_id)
);
create table if not exists public.user_ratings (
  user_id    uuid not null references auth.users(id) on delete cascade,
  game_id    text not null check (game_id ~ '^[a-z0-9][a-z0-9_.-]{0,99}$'),
  stars      smallint not null check (stars between 0 and 5),   -- 0 = removed
  updated_at timestamptz not null default now(),
  primary key (user_id, game_id)
);

/* ------------------------------------------------------------------ indexes */
create index if not exists games_title_lower_idx      on public.games (lower(title));
create index if not exists games_title_trgm_idx       on public.games using gin (title gin_trgm_ops);
create index if not exists games_title_he_trgm_idx    on public.games using gin (title_he gin_trgm_ops);
create index if not exists games_original_trgm_idx    on public.games using gin (original_title gin_trgm_ops);
create index if not exists games_developer_trgm_idx   on public.games using gin (developer gin_trgm_ops);
create index if not exists games_publisher_trgm_idx   on public.games using gin (publisher gin_trgm_ops);
create index if not exists games_genre_idx            on public.games (genre);
create index if not exists games_tags_idx             on public.games using gin (tags);
create index if not exists game_platforms_platform_idx on public.game_platforms (platform);
create index if not exists game_genres_genre_idx      on public.game_genres (genre);
create index if not exists availability_region_status_idx on public.catalog_availability (region, status);
create index if not exists availability_region_added_idx  on public.catalog_availability (region, added_at desc nulls last);
create index if not exists availability_region_removal_idx on public.catalog_availability (region, removal_date);
create index if not exists logs_region_started_idx    on public.catalog_update_logs (region, started_at desc);
create index if not exists changes_open_idx           on public.catalog_changes (region, created_at desc) where applied = false and resolution is null;
create index if not exists favorites_game_idx         on public.favorites (game_id) where active;
create index if not exists ratings_game_idx           on public.user_ratings (game_id) where stars > 0;

/* ------------------------------------------------------------------ helper functions */
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admin_users where user_id = auth.uid());
$$;

create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists games_touch on public.games;
create trigger games_touch before update on public.games for each row execute function public.touch_updated_at();
drop trigger if exists availability_touch on public.catalog_availability;
create trigger availability_touch before update on public.catalog_availability for each row execute function public.touch_updated_at();

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin insert into public.users (id) values (new.id) on conflict do nothing; return new; end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

/* ------------------------------------------------------------------ public views */
create or replace view public.v_catalog with (security_invoker = true) as
select g.id, g.title, g.title_he, g.original_title, g.description, g.description_he,
       g.cover_url, g.background_url, g.screenshots, g.trailer_url, g.genre,
       coalesce((select array_agg(x.genre order by x.genre) from public.game_genres x where x.game_id = g.id), '{}') as subgenres,
       coalesce((select array_agg(p.platform order by p.platform) from public.game_platforms p where p.game_id = g.id), '{}') as platforms,
       g.age_rating, g.age_min, g.players_min, g.players_max, g.online_multiplayer, g.local_multiplayer,
       g.accessibility, g.developer, g.publisher, g.release_date, g.store_url, g.tags, g.external_ids, g.locked_fields,
       a.region, a.tier, a.status, a.added_at, a.removal_date, a.source_name, a.source_url, a.evidence,
       a.last_verified_at, a.confidence, greatest(g.updated_at, a.updated_at) as updated_at
from public.games g join public.catalog_availability a on a.game_id = g.id;

-- Aggregates only (no user ids). Runs with the view owner's rights on purpose so it can count across users.
-- The average is withheld until at least 3 people rated the game.
create or replace view public.v_game_stats as
select s.game_id,
       coalesce(f.c, 0)::int as favorite_count,
       case when coalesce(r.n, 0) >= 3 then r.avg_stars end as rating_avg,
       coalesce(r.n, 0)::int as rating_count
from (select game_id from public.favorites where active union select game_id from public.user_ratings where stars > 0) s
left join (select game_id, count(*) c from public.favorites where active group by game_id) f on f.game_id = s.game_id
left join (select game_id, count(*) n, round(avg(stars)::numeric, 2)::float8 avg_stars from public.user_ratings where stars > 0 group by game_id) r on r.game_id = s.game_id;

create or replace function public.catalog_meta(p_region text)
returns table (total bigint, verified bigint, last_updated_at timestamptz, last_verified_at timestamptz, last_run_status text)
language sql stable security definer set search_path = public as $$   -- definer: exposes only the last run's status word, not the logs
  select count(*) filter (where a.status <> 'REMOVED'),
         count(*) filter (where a.status = 'VERIFIED_AVAILABLE'),
         max(a.updated_at), max(a.last_verified_at),
         (select l.status from public.catalog_update_logs l where l.region = p_region and l.status <> 'manual' order by l.started_at desc limit 1)
  from public.catalog_availability a where a.region = p_region;
$$;

-- Typo tolerant search (pg_trgm). Returns ranked ids; the app applies the other filters on top.
create or replace function public.search_catalog_ids(q text, p_region text, lim int default 300)
returns table (id text, score real)
language sql stable set search_path = public as $$
  with p as (select lower(btrim(left(q, 80))) as nq,
                    '%' || regexp_replace(lower(btrim(left(q, 80))), '([\\%_])', '\\\1', 'g') || '%' as pat)
  select g.id,
         (greatest(similarity(lower(g.title), p.nq), similarity(lower(coalesce(g.title_he, '')), p.nq),
                   similarity(lower(coalesce(g.original_title, '')), p.nq), word_similarity(p.nq, lower(g.title)),
                   similarity(lower(coalesce(g.developer, '')), p.nq), similarity(lower(coalesce(g.publisher, '')), p.nq))
          + case when lower(g.title) like p.pat or lower(coalesce(g.title_he, '')) like p.pat then 1 else 0 end)::real as score
  from public.games g
  join public.catalog_availability a on a.game_id = g.id and a.region = p_region and a.status <> 'REMOVED', p
  where char_length(p.nq) >= 2 and (
        lower(g.title) like p.pat or lower(coalesce(g.title_he, '')) like p.pat or lower(coalesce(g.original_title, '')) like p.pat
     or lower(coalesce(g.developer, '')) like p.pat or lower(coalesce(g.publisher, '')) like p.pat
     or similarity(lower(g.title), p.nq) > 0.25 or word_similarity(p.nq, lower(g.title)) > 0.45
     or similarity(lower(coalesce(g.title_he, '')), p.nq) > 0.3)
  order by score desc, g.title
  limit least(greatest(lim, 1), 500);
$$;

-- "Popular" is computed from REAL favourites only.
create or replace function public.popular_game_ids(p_region text, lim int default 12)
returns table (id text)
language sql stable security definer set search_path = public as $$
  select s.game_id from public.v_game_stats s
  join public.catalog_availability a on a.game_id = s.game_id and a.region = p_region and a.status <> 'REMOVED'
  where s.favorite_count > 0
  order by s.favorite_count desc, s.game_id
  limit least(greatest(lim, 1), 50);
$$;

/* ------------------------------------------------------------------ admin functions (checked server-side) */
create or replace function public.admin_log(p_region text, p_summary text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  insert into public.catalog_update_logs (region, finished_at, status, summary, triggered_by)
  values (p_region, now(), 'manual', left(p_summary, 500), auth.uid()::text);
end $$;

create or replace function public.admin_upsert_game(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id text := p->>'id';
  v_region text := upper(p->>'region');
  v_is_new boolean;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  select not exists (select 1 from public.games where id = v_id) into v_is_new;

  insert into public.games (id, title, title_he, original_title, description, description_he, cover_url, background_url, screenshots,
      trailer_url, genre, age_rating, age_min, players_min, players_max, online_multiplayer, local_multiplayer, accessibility,
      developer, publisher, release_date, store_url, tags, locked_fields)
  values (v_id, p->>'title', p->>'title_he', p->>'original_title', p->>'description', p->>'description_he', p->>'cover_url', p->>'background_url',
      coalesce(array(select jsonb_array_elements_text(p->'screenshots')), '{}'), p->>'trailer_url', p->>'genre', p->>'age_rating',
      (p->>'age_min')::smallint, (p->>'players_min')::smallint, (p->>'players_max')::smallint,
      (p->>'online_multiplayer')::boolean, (p->>'local_multiplayer')::boolean,
      coalesce(array(select jsonb_array_elements_text(p->'accessibility')), '{}'), p->>'developer', p->>'publisher',
      (p->>'release_date')::date, p->>'store_url', coalesce(array(select jsonb_array_elements_text(p->'tags')), '{}'),
      coalesce(array(select jsonb_array_elements_text(p->'locked_fields')), '{}'))
  on conflict (id) do update set
      title = excluded.title, title_he = excluded.title_he, original_title = excluded.original_title, description = excluded.description,
      description_he = excluded.description_he, cover_url = excluded.cover_url, background_url = excluded.background_url,
      screenshots = excluded.screenshots, trailer_url = excluded.trailer_url, genre = excluded.genre, age_rating = excluded.age_rating,
      age_min = excluded.age_min, players_min = excluded.players_min, players_max = excluded.players_max,
      online_multiplayer = excluded.online_multiplayer, local_multiplayer = excluded.local_multiplayer, accessibility = excluded.accessibility,
      developer = excluded.developer, publisher = excluded.publisher, release_date = excluded.release_date, store_url = excluded.store_url,
      tags = excluded.tags, locked_fields = excluded.locked_fields;

  delete from public.game_platforms where game_id = v_id;
  insert into public.game_platforms (game_id, platform)
    select v_id, x from jsonb_array_elements_text(p->'platforms') x on conflict do nothing;
  delete from public.game_genres where game_id = v_id;
  insert into public.game_genres (game_id, genre)
    select v_id, x from jsonb_array_elements_text(coalesce(p->'subgenres', '[]'::jsonb)) x on conflict do nothing;

  insert into public.catalog_availability (game_id, region, tier, status, added_at, removal_date, source_name, source_url, evidence,
      last_verified_at, confidence)
  values (v_id, v_region, coalesce(p->>'tier', 'UNKNOWN'), coalesce(p->>'status', 'UNVERIFIED'), (p->>'added_at')::date, (p->>'removal_date')::date,
      coalesce(p->>'source_name', 'Administrator'), p->>'source_url', coalesce(p->>'evidence', 'manual'), (p->>'last_verified_at')::timestamptz,
      coalesce(p->>'confidence', 'low'))
  on conflict (game_id, region) do update set
      tier = excluded.tier, status = excluded.status, added_at = excluded.added_at, removal_date = excluded.removal_date,
      source_name = excluded.source_name, source_url = excluded.source_url, evidence = excluded.evidence,
      last_verified_at = excluded.last_verified_at, confidence = excluded.confidence;

  perform public.admin_log(v_region, (case when v_is_new then 'Added ' else 'Edited ' end) || '"' || left(p->>'title', 120) || '"');
end $$;

create or replace function public.admin_set_status(p_id text, p_region text, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  if p_status = 'VERIFIED_AVAILABLE' then
    perform public.admin_verify_game(p_id, p_region);
    return;
  end if;
  update public.catalog_availability set status = p_status where game_id = p_id and region = p_region;
  update public.games set locked_fields = array(select distinct unnest(locked_fields || array['status'])) where id = p_id;
  perform public.admin_log(p_region, 'Status of ' || p_id || ' -> ' || p_status || coalesce(' (' || p_note || ')', ''));
end $$;

create or replace function public.admin_verify_game(p_id text, p_region text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  update public.catalog_availability
     set status = case when removal_date is not null then 'LEAVING_SOON' else 'VERIFIED_AVAILABLE' end,
         evidence = 'manual', last_verified_at = now(), confidence = 'high', source_name = 'Administrator (manual check)', missing_count = 0
   where game_id = p_id and region = p_region;
  perform public.admin_log(p_region, 'Verified ' || p_id || ' manually');
end $$;

create or replace function public.admin_resolve_change(p_id bigint, p_resolution text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  update public.catalog_changes set resolution = p_resolution, resolved_at = now(), resolved_by = auth.uid() where id = p_id;
end $$;

/* ------------------------------------------------------------------ Row Level Security */
alter table public.catalog_regions      enable row level security;
alter table public.catalog_sources      enable row level security;
alter table public.games                enable row level security;
alter table public.game_platforms       enable row level security;
alter table public.game_genres          enable row level security;
alter table public.catalog_availability enable row level security;
alter table public.catalog_update_logs  enable row level security;
alter table public.catalog_changes      enable row level security;
alter table public.users                enable row level security;
alter table public.admin_users          enable row level security;
alter table public.favorites            enable row level security;
alter table public.played_games         enable row level security;
alter table public.user_ratings         enable row level security;

-- public catalog: everyone reads, only admins write
do $$
declare t text;
begin
  foreach t in array array['catalog_regions','games','game_platforms','game_genres','catalog_availability'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select using (true)', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_write', t);
    execute format('create policy %I on public.%I for all using (public.is_admin()) with check (public.is_admin())', t || '_admin_write', t);
  end loop;
  foreach t in array array['catalog_sources','catalog_update_logs','catalog_changes'] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin', t);
    execute format('create policy %I on public.%I for all using (public.is_admin()) with check (public.is_admin())', t || '_admin', t);
  end loop;
  foreach t in array array['favorites','played_games','user_ratings'] loop
    execute format('drop policy if exists %I on public.%I', t || '_own', t);
    execute format('create policy %I on public.%I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t || '_own', t);
  end loop;
end $$;

drop policy if exists users_own on public.users;
create policy users_own on public.users for all using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists admin_users_self on public.admin_users;
create policy admin_users_self on public.admin_users for select using (user_id = auth.uid());   -- no write policy: managed in SQL only

/* ------------------------------------------------------------------ privileges */
revoke all on all tables in schema public from anon, authenticated;
grant select on public.catalog_regions, public.games, public.game_platforms, public.game_genres, public.catalog_availability, public.v_catalog, public.v_game_stats to anon, authenticated;
grant select, insert, update, delete on public.catalog_sources, public.catalog_update_logs, public.catalog_changes to authenticated;  -- RLS limits to admins
grant insert, update, delete on public.games, public.game_platforms, public.game_genres, public.catalog_availability to authenticated; -- RLS limits to admins
grant select, insert, update, delete on public.favorites, public.played_games, public.user_ratings, public.users to authenticated;
grant select on public.admin_users to authenticated;
revoke all on function public.admin_upsert_game(jsonb), public.admin_set_status(text, text, text, text), public.admin_verify_game(text, text),
  public.admin_resolve_change(bigint, text), public.admin_log(text, text) from public, anon;
grant execute on function public.admin_upsert_game(jsonb), public.admin_set_status(text, text, text, text), public.admin_verify_game(text, text),
  public.admin_resolve_change(bigint, text), public.admin_log(text, text) to authenticated;   -- each one re-checks is_admin()
grant execute on function public.is_admin(), public.catalog_meta(text), public.search_catalog_ids(text, text, int), public.popular_game_ids(text, int) to anon, authenticated;

/* ------------------------------------------------------------------ seed reference rows */
insert into public.catalog_regions (code, name, enabled, default_locale) values
  ('IL', 'Israel', true, 'he'), ('US', 'United States', false, 'en'), ('GB', 'United Kingdom', false, 'en'), ('DE', 'Germany', false, 'de')
on conflict (code) do nothing;

insert into public.catalog_sources (name, kind, url, evidence, priority, authoritative, enabled, notes) values
  ('PlayStation (official catalog, IL)', 'official', 'https://www.playstation.com/he-il/ps-plus/games/', 'official_catalog', 100, false, false,
   'No public API and the page does not label tiers: not connected. Enable only through a permitted feed.'),
  ('PlayStation Blog', 'blog', 'https://blog.playstation.com/', 'announcement', 50, false, false,
   'Announcements are NOT proof of availability in Israel.'),
  ('Licensed / own JSON feed', 'licensed_feed', null, 'official_catalog', 90, false, false,
   'Configure PROVIDER_FEED_URL for the catalog-update function (docs/DATA_PROVIDERS.md).'),
  ('Gamesnitch (external reference)', 'external_reference', 'https://gamesnitch.net/playstation/il/ps-plus/extra', 'third_party', 10, false, false,
   'Secondary reference only. Not scraped; use only if its terms allow a feed.'),
  ('Administrator (manual check)', 'manual', null, 'manual', 60, false, true, 'Imports and edits made in the admin page.')
on conflict (name) do nothing;
