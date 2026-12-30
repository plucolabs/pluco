-- PLUCO has ONE kind of account: the wallet.
--
-- Everyone who signs in with a wallet can collect AND create — there is no
-- separate creator account, role or approval gate. The Supabase session used
-- for artwork/metadata uploads is a Sign-In with Ethereum (web3) session for
-- that same wallet: Supabase Auth verifies one signature from the wallet and
-- creates/returns a normal user whose identity is
-- `web3` with the wallet address in identity_data.address.
--
-- This migration closes the old separate-identity path at the data layer:
-- storage writes are allowed only for wallet accounts (a `web3` identity),
-- so a legacy email/password Supabase user (or any other non-wallet
-- session) can no longer write creator uploads. Existing uploaded files and
-- their public URLs are untouched.
--
-- Apply this file in the Supabase SQL Editor, or apply the matching migration
-- at supabase/migrations/20261230000100_pluco_wallet_account.sql.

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

-- Legacy creator accounts (email + password) keep their auth.users rows and
-- every file they uploaded stays public at its existing URL. Nothing is
-- deleted here. To see which email accounts existed before the change (for
-- outreach: "sign in with the wallet login using the same email or Google"),
-- run as the project owner:
--
--   select email, created_at from auth.users
--   where email is not null
--     and not exists (
--       select 1 from auth.identities i
--       where i.user_id = auth.users.id and i.provider = 'web3'
--     );
