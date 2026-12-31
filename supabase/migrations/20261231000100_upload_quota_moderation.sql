-- PLUCO upload quota + moderation queue (server-side enforcement).
--
-- STATUS: NOT APPLIED. Apply manually in the Supabase SQL Editor (as the
-- project owner) or via the Supabase CLI migration flow, then verify:
--   1. a normal artwork upload from the app still succeeds;
--   2. public metadata/image URLs still resolve;
--   3. an upload past a quota limit is rejected by RLS.
-- Until this is applied, quota/moderation are client-enforced only
-- (lib/artwork.ts UPLOAD_QUOTA + blockedUploadContentReason) and a caller
-- using the Storage API directly can bypass them. Limits here must stay
-- in sync with UPLOAD_QUOTA in lib/artwork.ts.
--
-- What this adds:
--   * per-account quota in the INSERT policy: <= 500 objects,
--     <= 250 MiB total, <= 60 objects / <= 100 MiB per rolling 24h,
--     image/JSON MIME + extension allowlist;
--   * a moderation queue row per uploaded object (status pending), for
--     an external scanner/reviewer to mark approved/blocked;
--   * blocked objects stop being publicly readable (the public SELECT
--     policy excludes them) without deleting the object or its record.
-- Byte-level content scanning cannot run in SQL; the queue is where a
-- scanner (Edge Function / external job with the service role) records
-- its verdict. Nothing here deletes existing uploads.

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
-- No insert/update/delete policies: only the trigger below (definer) and
-- the service role / project owner write verdicts.

-- True when the caller is within quota for one more object of
-- `incoming_bytes`. SECURITY DEFINER: authenticated cannot aggregate
-- storage.objects across the bucket directly. Counts only the caller's
-- own uid folder, matching the client check.
create or replace function public.pluco_upload_quota_ok(incoming_bytes bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    count(*) < 500
    and coalesce(sum((metadata ->> 'size')::bigint), 0) + greatest(incoming_bytes, 0)
        <= 250 * 1024 * 1024
    and count(*) filter (where created_at >= now() - interval '24 hours') < 60
    and coalesce(sum((metadata ->> 'size')::bigint)
          filter (where created_at >= now() - interval '24 hours'), 0)
        + greatest(incoming_bytes, 0) <= 100 * 1024 * 1024
  from storage.objects
  where bucket_id = 'pluco-artwork'
    and (storage.foldername(name))[1] = (select auth.uid()::text);
$$;

revoke all on function public.pluco_upload_quota_ok(bigint) from public;
grant execute on function public.pluco_upload_quota_ok(bigint) to authenticated;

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

-- Upload policy: own uid folder + wallet account (as before), now also
-- quota, declared MIME and extension allowlists. (Declared MIME can be
-- lied about; byte verification is the moderation scanner's job.)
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

-- Public read stays (metadata/artwork URLs must resolve for wallets and
-- marketplaces), except objects moderation has blocked.
drop policy if exists "PLUCO artwork is public to read" on storage.objects;
create policy "PLUCO artwork is public to read"
on storage.objects for select to public
using (
  bucket_id = 'pluco-artwork'
  and not public.pluco_upload_blocked(name)
);
