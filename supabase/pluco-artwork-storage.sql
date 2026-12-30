-- PLUCO public artwork storage.
-- Apply this file in the Supabase SQL Editor. It is the synced manual
-- equivalent of the versioned migrations, in order:
--   supabase/migrations/20261224000100_pluco_artwork_storage.sql (bucket)
--   supabase/migrations/20261230000100_pluco_wallet_account.sql
--     (public.pluco_is_wallet_account() + wallet-only write policies,
--      mirrored at supabase/pluco-wallet-account.sql)
--   supabase/migrations/20261230000200_pluco_artwork_public_read.sql
--     (public SELECT policy)
-- Objects are public to read; only wallet accounts (a `web3` Supabase
-- identity from Sign-In with Ethereum) can write, and only inside their
-- own UID folder. A legacy email/password Supabase user cannot write.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'pluco-artwork',
  'pluco-artwork',
  true,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/json']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- True only when the caller's Supabase session is a wallet account.
-- SECURITY DEFINER because the authenticated role cannot read auth.identities
-- directly; search_path is pinned and the function only answers a boolean
-- for the current auth.uid().
create or replace function public.pluco_is_wallet_account()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.identities i
    where i.user_id = auth.uid()
      and i.provider = 'web3'
  );
$$;

revoke all on function public.pluco_is_wallet_account() from public;
grant execute on function public.pluco_is_wallet_account() to authenticated;

-- Artwork uploads: still only inside the caller's own uid folder, now also
-- only for a wallet account. Anyone without a wallet session — including an
-- old email/password creator login — cannot write.
drop policy if exists "PLUCO users upload their own artwork" on storage.objects;
create policy "PLUCO users upload their own artwork"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'pluco-artwork'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and public.pluco_is_wallet_account()
);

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
);

drop policy if exists "PLUCO users delete their own artwork" on storage.objects;
create policy "PLUCO users delete their own artwork"
on storage.objects for delete to authenticated
using (
  bucket_id = 'pluco-artwork'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and public.pluco_is_wallet_account()
);

-- Public read: the bucket is public, but storage.objects row-level security
-- still needs an explicit SELECT policy for public metadata/image URLs.
drop policy if exists "PLUCO artwork is public to read" on storage.objects;
create policy "PLUCO artwork is public to read"
on storage.objects for select to public
using (bucket_id = 'pluco-artwork');
