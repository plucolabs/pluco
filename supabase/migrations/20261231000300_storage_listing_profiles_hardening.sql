-- PLUCO storage listing + profiles hardening.
--
-- STATUS: NOT APPLIED. Apply manually in the Supabase SQL Editor (as the
-- project owner) or via the Supabase CLI migration flow, AFTER
-- 20261231000100_upload_quota_moderation.sql and
-- 20261231000200_upload_update_quota_moderation.sql, then verify:
--   1. a public artwork/metadata URL still resolves with no session
--      (the bucket is public, so /storage/v1/object/public/... reads do
--      not go through storage.objects RLS);
--   2. listing the bucket with the anon key returns nothing, and an
--      authenticated wallet account can list only its own uid folder
--      (lib/artwork-storage.ts assertUploadQuota lists that folder);
--   3. a normal artwork upload from the app still succeeds;
--   4. anon/authenticated can select only id, username, avatar_url
--      from public.profiles (selecting updated_at is denied).
--
-- Why: 20261230000200 / 20261231000100 / 20261231000200 created a broad
-- public SELECT policy on storage.objects for the whole pluco-artwork
-- bucket. Public-bucket object URLs do not need that policy, but the
-- Storage list API does use it -- so anyone holding the public anon key
-- could enumerate every uploaded object name (every user's uid folder,
-- every metadata/artwork path) instead of only fetching URLs they were
-- given. Dropping it stops enumeration; public URLs keep working.
--
-- Moderation honesty note: because the bucket is public, a 'blocked'
-- verdict in pluco_upload_moderation cannot hide an already-known
-- public URL -- no storage.objects policy can. The previous policy's
-- `not pluco_upload_blocked(name)` only filtered list/API reads. A
-- scanner that blocks an object must also delete it (or move it to a
-- private bucket) with the service role; the queue row alone is not a
-- takedown. This migration does not change that, it stops pretending
-- otherwise.
--
-- Profiles: the public-read policy from 20261231000100 is row-level
-- only; Supabase default privileges grant table-wide SELECT, so every
-- current and future column (updated_at today) was anon-readable.
-- Column grants below limit anon/authenticated reads to the public
-- profile fields (id, username, avatar_url). Authenticated users keep
-- insert/update of their own row's public fields (RLS still pins
-- id = auth.uid()); updated_at is server-maintained only.
--
-- Self-contained + idempotent: safe to re-run, and safe whether or not
-- 20261231000100 was applied (profiles is created if missing). Nothing
-- here deletes existing uploads or profile rows. The new CHECK
-- constraints are added NOT VALID: they bind new/updated rows
-- immediately but never fail this migration over pre-existing rows;
-- validate them later once any legacy rows are cleaned up:
--   alter table public.profiles validate constraint <name>;

-- ---------------------------------------------------------------------
-- Storage: no broad public SELECT (no bucket listing for anon/public).
-- ---------------------------------------------------------------------
drop policy if exists "PLUCO artwork is public to read" on storage.objects;

-- Authenticated wallet accounts may read/list ONLY their own uid
-- folder. This is what the client upload-quota check
-- (storage.list(userId) in lib/artwork-storage.ts) needs; it does not
-- let one account enumerate another account's uploads. Public object
-- URLs are unaffected (public bucket, no RLS on that path).
drop policy if exists "PLUCO users read their own artwork" on storage.objects;
create policy "PLUCO users read their own artwork"
on storage.objects for select to authenticated
using (
  bucket_id = 'pluco-artwork'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

-- ---------------------------------------------------------------------
-- Profiles: public fields only, via column grants.
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text unique,
  avatar_url text,
  updated_at timestamptz not null default now()
);
alter table public.profiles add column if not exists username text;
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists updated_at timestamptz not null default now();
alter table public.profiles enable row level security;

drop policy if exists "PLUCO profiles are public to read" on public.profiles;
create policy "PLUCO profiles are public to read"
on public.profiles for select to public using (true);
drop policy if exists "PLUCO users update their own profile" on public.profiles;
create policy "PLUCO users update their own profile"
on public.profiles for update to authenticated
using (id = (select auth.uid())) with check (id = (select auth.uid()));
drop policy if exists "PLUCO users insert their own profile" on public.profiles;
create policy "PLUCO users insert their own profile"
on public.profiles for insert to authenticated
with check (id = (select auth.uid()));

-- Column-level privileges: revoke the table-wide grants Supabase
-- defaults hand out, then grant back only the public columns. RLS
-- policies above still apply on top of these grants. (The service
-- role bypasses both, as before.)
revoke all on table public.profiles from anon, authenticated, public;
grant select (id, username, avatar_url) on table public.profiles
  to anon, authenticated;
grant insert (id, username, avatar_url) on table public.profiles
  to authenticated;
grant update (username, avatar_url) on table public.profiles
  to authenticated;
-- No delete grant: profile rows cascade from auth.users; a client
-- session must not delete its profile row out from under the account.

-- Shape constraints for new/updated rows (NOT VALID, see header):
-- bounded, non-blank username; avatar is an https URL of bounded
-- length (never data:/javascript:/http: smuggled into an <img>).
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_username_shape'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_username_shape
      check (
        username is null
        or (char_length(btrim(username)) between 1 and 64
            and username = btrim(username))
      ) not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_avatar_url_shape'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_avatar_url_shape
      check (
        avatar_url is null
        or (char_length(avatar_url) <= 2048
            and avatar_url ~ '^https://[^[:space:]]+$')
      ) not valid;
  end if;
end $$;
