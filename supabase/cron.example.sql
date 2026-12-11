-- Example: run the catalog update every day at 03:15 UTC with pg_cron + pg_net (enable both extensions in the Supabase dashboard).
-- Store the two secrets in Supabase Vault first (Dashboard -> Project Settings -> Vault), never in this file.
--   select vault.create_secret('<your CATALOG_UPDATE_SECRET>', 'catalog_update_secret');
--   select vault.create_secret('<your anon key>',               'anon_key');
select cron.schedule(
  'catalog-update-il',
  '15 3 * * *',
  $$
  select net.http_post(
    url     := 'https://<PROJECT_REF>.supabase.co/functions/v1/catalog-update',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'anon_key'),
      'x-update-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'catalog_update_secret')),
    body    := '{"region":"IL"}'::jsonb
  );
  $$
);
-- Remove it:  select cron.unschedule('catalog-update-il');
