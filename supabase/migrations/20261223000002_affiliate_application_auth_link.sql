-- Repair schema drift in installations where affiliate_applications already
-- existed when 20260227000003's CREATE TABLE IF NOT EXISTS was applied.
-- Both applications (intake/account linkage) and affiliates (portal/RLS linkage)
-- use this nullable FK. Do not recreate intake or backfill/review applicants.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.affiliate_applications
  add column if not exists auth_user_id uuid
  references auth.users(id) on delete set null;

notify pgrst, 'reload schema';
commit;
