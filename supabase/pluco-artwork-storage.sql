-- DEPRECATED -- do not apply this file.
--
-- This used to be a hand-synced copy of the artwork-storage migrations.
-- It fell behind (no upload quota, no moderation queue, and it still
-- created the broad public SELECT policy on storage.objects that lets
-- anyone with the anon key list the whole bucket), and re-applying it
-- would silently re-open those holes. The versioned migrations are the
-- single source of truth; apply them in order instead:
--
--   supabase/migrations/20261224000100_pluco_artwork_storage.sql
--   supabase/migrations/20261230000100_pluco_wallet_account.sql
--   supabase/migrations/20261230000200_pluco_artwork_public_read.sql
--   supabase/migrations/20261231000100_upload_quota_moderation.sql
--   supabase/migrations/20261231000200_upload_update_quota_moderation.sql
--   supabase/migrations/20261231000300_storage_listing_profiles_hardening.sql
--
-- Final state those migrations produce: public pluco-artwork bucket
-- (public URLs resolve with no session; no public SELECT policy, so
-- the bucket cannot be listed by anon/public), wallet accounts write
-- and list only inside their own uid folder, per-account upload quota
-- + MIME/extension allowlist on insert and replace, a moderation
-- queue row per object (reset to pending on replace), and
-- public.profiles readable only as (id, username, avatar_url).
--
-- Running this file raises an exception on purpose, so a stale copy
-- can never look like a successful setup.
do $$
begin
  raise exception
    'supabase/pluco-artwork-storage.sql is deprecated: apply the versioned migrations in supabase/migrations/ in order (see the header of this file).';
end $$;
