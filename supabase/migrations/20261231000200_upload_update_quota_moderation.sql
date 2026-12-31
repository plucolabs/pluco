-- PLUCO upload UPDATE quota + moderation reset + per-user advisory lock.
--
-- STATUS: NOT APPLIED. Apply manually in the Supabase SQL Editor (as the
-- project owner) or via the Supabase CLI migration flow, then verify:
--   1. a normal artwork upload and an upsert/replace of it still succeed;
--   2. public metadata/image URLs still resolve;
--   3. a replace past a quota limit, or with a disallowed MIME/extension,
--      is rejected by RLS;
--   4. replacing an approved object puts its moderation row back to
--      'pending' (reviewed_at/reason cleared);
--   5. two concurrent uploads at the quota edge: only one succeeds.
--
-- Why: 20261231000100 put quota + MIME/extension checks on INSERT only.
-- The UPDATE (upsert/replace) policy from 20261230000100 checked only
-- folder + wallet account, so a caller using the Storage API directly
-- could replace an object with arbitrarily large / wrong-type content,
-- bypassing quota, and the replacement kept the old object's moderation
-- verdict (an approved object could be swapped for blocked content and
-- stay publicly readable as "approved"). Concurrent INSERTs could also
-- both pass the quota count before either committed.
--
-- This file is self-contained and idempotent: it (re)creates every
-- object it depends on, so it is safe whether or not 20261231000100 was
-- applied, and safe to re-run. Nothing here deletes existing uploads.
-- Limits must stay in sync with UPLOAD_QUOTA in lib/artwork.ts:
-- <= 500 objects, <= 250 MiB total, <= 60 objects / <= 100 MiB per
-- rolling 24h, image/JSON MIME + extension allowlist.

-- Bucket + wallet-account helper the policies call.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pluco-artwork', 'pluco-artwork', true, 10485760,
  array['image/jpeg','image/png','image/webp','image/gif','application/json'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.pluco_is_wallet_account()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from auth.identities i
    where i.user_id = auth.uid() and i.provider = 'web3');
$$;
revoke all on function public.pluco_is_wallet_account() from public;
grant execute on function public.pluco_is_wallet_account() to authenticated;

create table if not exists public.pluco_upload_moderation (
  object_name text primary key,
  owner_id uuid not null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'blocked')),
  reason text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
alter table public.pluco_upload_moderation enable row level security;
drop policy if exists "PLUCO users read their own moderation rows"
  on public.pluco_upload_moderation;
create policy "PLUCO users read their own moderation rows"
on public.pluco_upload_moderation for select to authenticated
using (owner_id = (select auth.uid()));
-- No insert/update/delete policies: only the triggers below (definer)
-- and the service role / project owner write verdicts.

-- Quota core. SECURITY DEFINER: authenticated cannot aggregate
-- storage.objects across the bucket directly. Counts only the caller's
-- own uid folder, matching the client check.
--
-- Advisory lock: taken per uid for the rest of the transaction BEFORE
-- the counts are read, so concurrent uploads/replaces by one account
-- serialize and the second one re-reads counts that include the first
-- (READ COMMITTED: each statement in this plpgsql body takes a fresh
-- snapshot after the lock wait). The lock is transaction-scoped, so it
-- releases on commit/rollback with no cleanup path to forget.
--
-- Replacement semantics (exclude_name = the object being replaced):
-- its old size is excluded from both byte sums (the incoming bytes
-- take its place), while object counts still include it -- a replace
-- creates no new object, so count limits are "<= limit", not the
-- INSERT form's "count < limit before adding one more". If the
-- replaced object is older than 24h, the incoming bytes still count
-- toward the rolling-24h byte budget: new content is new upload
-- volume even when the name is old.
create or replace function public.pluco_upload_quota_core(
  incoming_bytes bigint,
  exclude_name text,
  is_replacement boolean
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid_text text := (select auth.uid()::text);
  total_count bigint;
  total_bytes bigint;
  day_count bigint;
  day_bytes bigint;
  incoming bigint := greatest(coalesce(incoming_bytes, 0), 0);
begin
  if uid_text is null then
    return false;
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('pluco-upload:' || uid_text, 0)
  );
  select
    count(*),
    coalesce(sum((metadata ->> 'size')::bigint)
      filter (where exclude_name is null or name <> exclude_name), 0),
    count(*) filter (where created_at >= now() - interval '24 hours'),
    coalesce(sum((metadata ->> 'size')::bigint)
      filter (where created_at >= now() - interval '24 hours'
        and (exclude_name is null or name <> exclude_name)), 0)
  into total_count, total_bytes, day_count, day_bytes
  from storage.objects
  where bucket_id = 'pluco-artwork'
    and (storage.foldername(name))[1] = uid_text;
  if is_replacement then
    return total_count <= 500
      and total_bytes + incoming <= 250 * 1024 * 1024
      and day_count <= 60
      and day_bytes + incoming <= 100 * 1024 * 1024;
  end if;
  return total_count < 500
    and total_bytes + incoming <= 250 * 1024 * 1024
    and day_count < 60
    and day_bytes + incoming <= 100 * 1024 * 1024;
end;
$$;
revoke all on function public.pluco_upload_quota_core(bigint, text, boolean) from public;
grant execute on function public.pluco_upload_quota_core(bigint, text, boolean) to authenticated;

-- INSERT form (signature kept from 20261231000100).
create or replace function public.pluco_upload_quota_ok(incoming_bytes bigint)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select public.pluco_upload_quota_core(incoming_bytes, null, false);
$$;
revoke all on function public.pluco_upload_quota_ok(bigint) from public;
grant execute on function public.pluco_upload_quota_ok(bigint) to authenticated;

-- UPDATE/replace form: same quota, replaced object's size excluded.
create or replace function public.pluco_upload_quota_ok(
  incoming_bytes bigint,
  replaced_name text
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select public.pluco_upload_quota_core(incoming_bytes, replaced_name, true);
$$;
revoke all on function public.pluco_upload_quota_ok(bigint, text) from public;
grant execute on function public.pluco_upload_quota_ok(bigint, text) to authenticated;

create or replace function public.pluco_upload_blocked(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.pluco_upload_moderation m
    where m.object_name = pluco_upload_blocked.object_name
      and m.status = 'blocked'
  );
$$;
revoke all on function public.pluco_upload_blocked(text) from public;
grant execute on function public.pluco_upload_blocked(text) to public;

-- Enqueue every new artwork object for moderation review.
create or replace function public.pluco_enqueue_upload_moderation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.bucket_id = 'pluco-artwork' then
    insert into public.pluco_upload_moderation (object_name, owner_id)
    values (
      new.name,
      nullif((storage.foldername(new.name))[1], '')::uuid
    )
    on conflict (object_name) do nothing;
  end if;
  return new;
exception when others then
  -- A malformed folder name must not break storage writes for everyone;
  -- the insert policy below already restricts names to uid folders.
  return new;
end;
$$;

drop trigger if exists pluco_upload_moderation_enqueue on storage.objects;
create trigger pluco_upload_moderation_enqueue
after insert on storage.objects
for each row execute function public.pluco_enqueue_upload_moderation();

-- A replaced object is new content: its old verdict must not carry
-- over. Reset to pending (clearing reason/reviewed_at) on every
-- UPDATE of an artwork object, inserting the queue row if the object
-- predates the queue. A rename moves the row to the new name as
-- pending and drops the stale old-name row.
create or replace function public.pluco_reset_upload_moderation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  folder_uid text := (storage.foldername(new.name))[1];
begin
  if new.bucket_id <> 'pluco-artwork' then
    return new;
  end if;
  if old.name is distinct from new.name then
    delete from public.pluco_upload_moderation
    where object_name = old.name;
  end if;
  if folder_uid ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    insert into public.pluco_upload_moderation (object_name, owner_id, status)
    values (new.name, folder_uid::uuid, 'pending')
    on conflict (object_name) do update
      set status = 'pending',
          reason = null,
          reviewed_at = null,
          owner_id = excluded.owner_id;
  else
    -- Unparseable owner folder (service-role write outside the uid
    -- layout): still reset any existing verdict for this name.
    update public.pluco_upload_moderation
    set status = 'pending', reason = null, reviewed_at = null
    where object_name = new.name;
  end if;
  return new;
end;
$$;

drop trigger if exists pluco_upload_moderation_reset on storage.objects;
create trigger pluco_upload_moderation_reset
after update on storage.objects
for each row execute function public.pluco_reset_upload_moderation();

-- Upload policy: own uid folder + wallet account, quota (advisory-
-- locked), declared MIME and extension allowlists. (Declared MIME can
-- be lied about; byte verification is the moderation scanner's job.)
drop policy if exists "PLUCO users upload their own artwork" on storage.objects;
create policy "PLUCO users upload their own artwork"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'pluco-artwork'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and public.pluco_is_wallet_account()
  and coalesce(metadata ->> 'mimetype', '') in
      ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/json')
  and lower(name) ~ '\.(jpg|jpeg|png|webp|gif|json)$'
  and public.pluco_upload_quota_ok(coalesce((metadata ->> 'size')::bigint, 0))
);

-- Replace policy: the SAME checks as INSERT on the new row -- quota
-- with the replaced object's size excluded, MIME and extension
-- allowlists -- not just folder + wallet account. USING pins the old
-- row to the caller's folder; WITH CHECK pins the new row there too,
-- so a replace cannot move an object into another account's folder.
-- (A rename excludes by the NEW name, so the old row's size is counted
-- as well as the incoming bytes -- conservative, never permissive.
-- The app itself uploads with upsert:false and unique names; a direct
-- INSERT .. ON CONFLICT replace at exactly a count limit still has to
-- pass the INSERT policy's stricter count check.)
drop policy if exists "PLUCO users replace their own artwork" on storage.objects;
create policy "PLUCO users replace their own artwork"
on storage.objects for update to authenticated
using (
  bucket_id = 'pluco-artwork'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and public.pluco_is_wallet_account()
)
with check (
  bucket_id = 'pluco-artwork'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and public.pluco_is_wallet_account()
  and coalesce(metadata ->> 'mimetype', '') in
      ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/json')
  and lower(name) ~ '\.(jpg|jpeg|png|webp|gif|json)$'
  and public.pluco_upload_quota_ok(coalesce((metadata ->> 'size')::bigint, 0), name)
);

-- Public read stays (metadata/artwork URLs must resolve for wallets and
-- marketplaces), except objects moderation has blocked. A replaced
-- object is pending again (trigger above), so it is readable while it
-- awaits review -- same as a fresh upload; only a blocked verdict
-- hides it.
drop policy if exists "PLUCO artwork is public to read" on storage.objects;
create policy "PLUCO artwork is public to read"
on storage.objects for select to public
using (
  bucket_id = 'pluco-artwork'
  and not public.pluco_upload_blocked(name)
);
