BEGIN;

-- Run the documented read-only inventory before this migration. Fail closed if
-- the bucket gains non-document objects or known public listing asset uses.
DO $preflight$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid IN ('public.profiles'::regclass, 'public.rentals'::regclass,
      'public.rental_documents'::regclass, 'public.ready_stays'::regclass,
      'storage.objects'::regclass) AND NOT relrowsecurity
  ) THEN
    RAISE EXCEPTION 'Required RLS is disabled; complete the policy audit first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'rental-docs') THEN
    RAISE EXCEPTION 'rental-docs bucket is missing; complete the storage inventory first';
  END IF;
  IF EXISTS (
    SELECT 1 FROM storage.objects
    WHERE bucket_id = 'rental-docs'
      AND name !~ '^owners/[0-9a-fA-F-]{36}/rental-docs/[0-9a-fA-F-]{36}/[a-zA-Z0-9_-]+/[a-zA-Z0-9][a-zA-Z0-9._-]*$'
  ) THEN
    RAISE EXCEPTION 'Unclassified rental-docs objects require review before privatization';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.ready_stays
    WHERE strpos(coalesce(image_url, ''), '/storage/v1/object/public/rental-docs/') > 0
       OR strpos(coalesce(href, ''), '/storage/v1/object/public/rental-docs/') > 0
  ) THEN
    RAISE EXCEPTION 'Move intentional public listing assets to a public asset bucket first';
  END IF;
END;
$preflight$;

-- Admin profile assignments are server-managed; normal onboarding roles remain editable.
CREATE OR REPLACE FUNCTION public.protect_profile_admin_assignment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $guard$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.role = 'admin')
     OR (TG_OP = 'UPDATE' AND NEW.role IS DISTINCT FROM OLD.role
         AND (NEW.role = 'admin' OR OLD.role = 'admin')) THEN
    IF coalesce(auth.role(), '') <> 'service_role'
       AND NOT (auth.uid() IS NULL AND session_user IN ('postgres','supabase_admin')) THEN
      RAISE EXCEPTION 'Admin assignments require a trusted server operation' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$guard$;
ALTER FUNCTION public.protect_profile_admin_assignment() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_profile_admin_assignment() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS protect_profile_admin_assignment ON public.profiles;
CREATE TRIGGER protect_profile_admin_assignment BEFORE INSERT OR UPDATE OF role
ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_profile_admin_assignment();

-- Application-first compatibility: the app fails closed for profile-only admins
-- until this service-only verifier and assignment guard are installed together.
CREATE OR REPLACE FUNCTION public.rental_document_profile_admin(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $admin$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id AND role = 'admin');
$admin$;
ALTER FUNCTION public.rental_document_profile_admin(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rental_document_profile_admin(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rental_document_profile_admin(uuid) TO service_role;

-- Definer access avoids recursion through rental/profile RLS. The caller's
-- verified JWT identity is checked explicitly; no caller-supplied user ID.
CREATE OR REPLACE FUNCTION public.can_access_rental_document_object(object_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR object_name IS NULL THEN
    RETURN false;
  END IF;
  IF object_name !~ '^owners/[0-9a-fA-F-]{8}-[0-9a-fA-F-]{4}-[0-9a-fA-F-]{4}-[0-9a-fA-F-]{4}-[0-9a-fA-F-]{12}/rental-docs/[0-9a-fA-F-]{8}-[0-9a-fA-F-]{4}-[0-9a-fA-F-]{4}-[0-9a-fA-F-]{4}-[0-9a-fA-F-]{12}/[a-zA-Z0-9_-]+/[a-zA-Z0-9][a-zA-Z0-9._-]*$'
     OR split_part(object_name, '/', 6) IN ('.', '..') THEN
    RETURN false;
  END IF;
  IF coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
     OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin') THEN
    RETURN true;
  END IF;
  RETURN split_part(object_name, '/', 2) = auth.uid()::text
     AND EXISTS (
       SELECT 1 FROM public.rentals
       WHERE id::text = split_part(object_name, '/', 4)
         AND owner_user_id = auth.uid()
     );
END;
$function$;

ALTER FUNCTION public.can_access_rental_document_object(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.can_access_rental_document_object(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_rental_document_object(text)
  TO anon, authenticated, service_role;

-- Restrictive policies AND with all existing permissive policies. An old
-- broad policy cannot re-open this bucket. Other buckets retain their rules.
DROP POLICY IF EXISTS rental_documents_storage_guard ON storage.objects;
CREATE POLICY rental_documents_storage_guard
ON storage.objects AS RESTRICTIVE
FOR ALL TO PUBLIC
USING (
  bucket_id <> 'rental-docs'
  OR public.can_access_rental_document_object(name)
)
WITH CHECK (
  bucket_id <> 'rental-docs'
  OR public.can_access_rental_document_object(name)
);

DROP POLICY IF EXISTS rental_documents_authorized_read ON storage.objects;
CREATE POLICY rental_documents_authorized_read
ON storage.objects AS PERMISSIVE
FOR SELECT TO authenticated
USING (
  bucket_id = 'rental-docs'
  AND public.can_access_rental_document_object(name)
);

-- Convert only existing direct SELECT grants; do not grant previously unreadable
-- columns. Preserve PUBLIC inheritance and grant options on all other columns.
DO $columns$
DECLARE
  saved jsonb;
  before_access jsonb;
  after_access jsonb;
  entry record;
  target_role text;
BEGIN
  SELECT jsonb_agg(to_jsonb(x) ORDER BY rolname,attnum) INTO before_access
  FROM (SELECT r.rolname,a.attnum,
    has_column_privilege(r.rolname,'public.ready_stays',a.attname,'SELECT') AS readable,
    has_column_privilege(r.rolname,'public.ready_stays',a.attname,'SELECT WITH GRANT OPTION') AS grantable
    FROM pg_roles r CROSS JOIN pg_attribute a
    WHERE r.rolname IN ('anon','authenticated','service_role')
      AND a.attrelid='public.ready_stays'::regclass AND a.attnum>0 AND NOT a.attisdropped
      AND a.attname NOT IN ('reservation_proof_path','reservation_proof_name')) x;
  WITH direct AS (
    SELECT acl.grantee,a.attname,acl.is_grantable FROM pg_class c
    CROSS JOIN LATERAL aclexplode(c.relacl) acl
    JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    WHERE c.oid='public.ready_stays'::regclass AND acl.privilege_type='SELECT'
    UNION ALL
    SELECT acl.grantee,a.attname,acl.is_grantable FROM pg_attribute a
    CROSS JOIN LATERAL aclexplode(a.attacl) acl
    WHERE a.attrelid='public.ready_stays'::regclass AND a.attnum>0 AND NOT a.attisdropped
      AND acl.privilege_type='SELECT'
  )
  SELECT jsonb_agg(to_jsonb(x)) INTO saved FROM (
    SELECT grantee,attname,bool_or(is_grantable) AS grantable FROM direct
    WHERE grantee IN (0,(SELECT oid FROM pg_roles WHERE rolname='anon'),
      (SELECT oid FROM pg_roles WHERE rolname='authenticated'))
      AND attname NOT IN ('reservation_proof_path','reservation_proof_name')
    GROUP BY grantee,attname) x;
  REVOKE SELECT ON public.ready_stays FROM PUBLIC,anon,authenticated;
  REVOKE SELECT (reservation_proof_path,reservation_proof_name)
    ON public.ready_stays FROM PUBLIC,anon,authenticated;
  FOR entry IN SELECT * FROM jsonb_to_recordset(coalesce(saved,'[]'::jsonb))
    AS x(grantee oid,attname text,grantable boolean) LOOP
    target_role := CASE WHEN entry.grantee=0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(entry.grantee)) END;
    EXECUTE format('GRANT SELECT (%I) ON public.ready_stays TO %s%s',entry.attname,target_role,
      CASE WHEN entry.grantable THEN ' WITH GRANT OPTION' ELSE '' END);
  END LOOP;
  SELECT jsonb_agg(to_jsonb(x) ORDER BY rolname,attnum) INTO after_access
  FROM (SELECT r.rolname,a.attnum,
    has_column_privilege(r.rolname,'public.ready_stays',a.attname,'SELECT') AS readable,
    has_column_privilege(r.rolname,'public.ready_stays',a.attname,'SELECT WITH GRANT OPTION') AS grantable
    FROM pg_roles r CROSS JOIN pg_attribute a
    WHERE r.rolname IN ('anon','authenticated','service_role')
      AND a.attrelid='public.ready_stays'::regclass AND a.attnum>0 AND NOT a.attisdropped
      AND a.attname NOT IN ('reservation_proof_path','reservation_proof_name')) x;
  IF before_access IS DISTINCT FROM after_access THEN
    RAISE EXCEPTION 'Non-proof column privileges changed; transaction aborted';
  END IF;
  IF has_column_privilege('anon','public.ready_stays','reservation_proof_path','SELECT')
     OR has_column_privilege('authenticated','public.ready_stays','reservation_proof_path','SELECT')
     OR has_column_privilege('anon','public.ready_stays','reservation_proof_name','SELECT')
     OR has_column_privilege('authenticated','public.ready_stays','reservation_proof_name','SELECT')
     OR NOT has_column_privilege('service_role','public.ready_stays','reservation_proof_path','SELECT')
     OR NOT has_column_privilege('service_role','public.ready_stays','reservation_proof_name','SELECT') THEN
    RAISE EXCEPTION 'Proof privileges require catalog review; transaction aborted';
  END IF;
END;
$columns$;

-- These SECURITY DEFINER booking routines have no caller authorization in
-- their bodies. Repository callers are server-only: matching uses the
-- CRON_SECRET route and service client; availability updates use admin-checked
-- routes and service clients. Remove all client/default access and grant only
-- the service role. Enumerate signatures to handle production overloads.
DO $booking_rpc_acl$
DECLARE
  routine record;
  found_apply boolean := false;
  found_confirm boolean := false;
BEGIN
  FOR routine IN
    SELECT p.oid::regprocedure AS signature, p.proname
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prokind='f'
      AND p.proname IN ('apply_booking_match','confirm_booking_availability')
  LOOP
    IF routine.proname = 'apply_booking_match' THEN found_apply := true; END IF;
    IF routine.proname = 'confirm_booking_availability' THEN found_confirm := true; END IF;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated',routine.signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',routine.signature);
  END LOOP;
  IF NOT found_apply OR NOT found_confirm THEN
    RAISE EXCEPTION 'Expected booking authorization routines are missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN ('apply_booking_match','confirm_booking_availability')
      AND (has_function_privilege('anon',p.oid,'EXECUTE')
        OR has_function_privilege('authenticated',p.oid,'EXECUTE')
        OR NOT has_function_privilege('service_role',p.oid,'EXECUTE'))
  ) THEN
    RAISE EXCEPTION 'Booking RPC execute permissions are not restricted to service_role';
  END IF;
END;
$booking_rpc_acl$;

-- Keep the bucket, object names and saved references intact. No object is moved
-- or deleted. Email-allowlisted admins use the server-authorized app endpoint;
-- direct Storage RLS recognizes profile/app-metadata admin roles only.
-- Immediately after this transaction, use Storage updateBucket('rental-docs',
-- { public: false }). SQL alone does not complete the origin-access cutover.

NOTIFY pgrst, 'reload schema';

COMMIT;
