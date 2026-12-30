-- Lock down the market data index (20261225000100_pluco_market_index.sql).
--
-- market_listings / market_sales / market_tokens and the token_stats /
-- collection_stats views were created without row-level security, so
-- Supabase's default privileges left them readable AND writable by the
-- anon and authenticated roles through PostgREST: anyone holding the
-- public anon key could insert, update or delete listings, sales and
-- token rows and rewrite the floor/last-price/ATH/market-cap figures.
--
-- Nothing in the app reads these tables with the anon key — the only
-- writer/reader is scripts/market-index.mjs with the service-role key,
-- which bypasses RLS. So: enable RLS with no policies (deny all for
-- anon/authenticated), revoke every table/view privilege from anon,
-- authenticated and public, and make the views security_invoker so
-- they can never be used to read through the view owner's rights.
--
-- If a public read path is ever added, grant SELECT explicitly and add
-- a matching SELECT policy in the same migration — do not re-open
-- writes.
--
-- Apply this file in the Supabase SQL Editor, or apply the matching
-- migration at supabase/migrations/20261230000300_pluco_market_index_rls.sql
-- (mirrored at supabase/pluco-market-index-rls.sql).

alter table public.market_listings enable row level security;
alter table public.market_sales enable row level security;
alter table public.market_tokens enable row level security;

revoke all on table public.market_listings from anon, authenticated, public;
revoke all on table public.market_sales from anon, authenticated, public;
revoke all on table public.market_tokens from anon, authenticated, public;

alter view public.token_stats set (security_invoker = on);
alter view public.collection_stats set (security_invoker = on);

revoke all on table public.token_stats from anon, authenticated, public;
revoke all on table public.collection_stats from anon, authenticated, public;
