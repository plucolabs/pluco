-- PLUCO artwork and ERC-721 metadata are public to read.
-- The pluco-artwork bucket is public, but storage.objects row-level security
-- still needs an explicit SELECT policy for public metadata/image URLs to
-- resolve. Writes stay restricted to wallet accounts in their own uid
-- folder (see 20261230000100_pluco_wallet_account.sql).

drop policy if exists "PLUCO artwork is public to read" on storage.objects;
create policy "PLUCO artwork is public to read"
on storage.objects for select to public
using (bucket_id = 'pluco-artwork');
