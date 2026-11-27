BEGIN READ ONLY;
SET LOCAL statement_timeout = '20s';

SELECT id, public, file_size_limit, allowed_mime_types
FROM storage.buckets WHERE id = 'rental-docs';
SELECT count(*) AS object_count,
 count(*) FILTER (WHERE name !~ '^owners/[0-9a-fA-F-]{36}/rental-docs/[0-9a-fA-F-]{36}/') AS unclassified_count
FROM storage.objects WHERE bucket_id = 'rental-docs';
SELECT count(*) FILTER (WHERE metadata->>'cacheControl' IS NULL) AS missing_cache_control,
 max(substring(metadata->>'cacheControl' FROM 'max-age=([0-9]{1,12})')::bigint)
   AS largest_declared_browser_ttl_seconds
FROM storage.objects WHERE bucket_id='rental-docs';

SELECT rolname, rolsuper, rolbypassrls, rolinherit, rolcreaterole, rolcreatedb
FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','authenticator');
SELECT member.rolname AS member_role, parent.rolname AS inherited_role, m.admin_option
FROM pg_auth_members m JOIN pg_roles member ON member.oid=m.member
JOIN pg_roles parent ON parent.oid=m.roleid
ORDER BY member_role, inherited_role;

SELECT n.nspname,pg_get_userbyid(n.nspowner) AS owner,
 has_schema_privilege('anon',n.oid,'USAGE') AS anon_usage,
 has_schema_privilege('anon',n.oid,'CREATE') AS anon_create,
 has_schema_privilege('authenticated',n.oid,'USAGE') AS auth_usage,
 has_schema_privilege('authenticated',n.oid,'CREATE') AS auth_create
FROM pg_namespace n
WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname !~ '^pg_'
ORDER BY n.nspname;

SELECT n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity,
 pg_get_userbyid(c.relowner) AS owner
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE (n.nspname='public' AND c.relname IN ('profiles','ready_stays','rental_documents','rentals'))
 OR (n.nspname='storage' AND c.relname IN ('objects','buckets'));

SELECT n.nspname, c.relname, coalesce(r.rolname,'PUBLIC') AS grantee,
 acl.privilege_type, acl.is_grantable
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) acl
LEFT JOIN pg_roles r ON r.oid=acl.grantee
WHERE (n.nspname='public' AND c.relname IN ('profiles','ready_stays','rental_documents','rentals'))
 OR (n.nspname='storage' AND c.relname='objects')
ORDER BY n.nspname,c.relname,grantee,acl.privilege_type;

SELECT n.nspname,c.relname,a.attname,coalesce(r.rolname,'PUBLIC') AS grantee,
 acl.privilege_type,acl.is_grantable
FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
JOIN pg_namespace n ON n.oid=c.relnamespace
CROSS JOIN LATERAL aclexplode(a.attacl) acl
LEFT JOIN pg_roles r ON r.oid=acl.grantee
WHERE n.nspname='public' AND c.relname IN ('profiles','ready_stays','rental_documents','rentals')
 AND a.attnum>0 AND NOT a.attisdropped
ORDER BY c.relname,a.attnum,grantee,acl.privilege_type;

-- Aggregate only: verify each existing admin assignment privately against the
-- legitimate roster; historical self-assignment cannot be inferred from counts.
SELECT count(*) FILTER (WHERE p.role='admin') AS profile_admin_count,
 count(*) FILTER (WHERE u.raw_app_meta_data->>'role'='admin') AS auth_admin_count,
 count(*) FILTER (WHERE p.role='admin' AND coalesce(u.raw_app_meta_data->>'role','')<>'admin')
   AS profile_only_admin_count
FROM public.profiles p FULL JOIN auth.users u ON u.id=p.id;

SELECT current_setting('pgrst.db_schemas',true) AS configured_api_schemas,
 current_setting('pgrst.db_extra_search_path',true) AS configured_api_extra_search_path;

-- Inventory even routines whose bodies refer indirectly to a view/helper or
-- accept composite rows. Review relevant helpers recursively in the SQL editor.
SELECT n.nspname,p.oid::regprocedure::text AS routine,p.prosecdef,
 pg_get_userbyid(p.proowner) AS owner,p.proconfig,
 pg_get_function_identity_arguments(p.oid) AS arguments,
 pg_get_function_result(p.oid) AS result,
 has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
 has_function_privilege('authenticated',p.oid,'EXECUTE') AS auth_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE p.prokind='f' AND n.nspname NOT IN ('pg_catalog','information_schema','auth','storage')
 AND n.nspname !~ '^pg_'
ORDER BY n.nspname,routine;

SELECT r.rolname, a.attname,
 has_column_privilege(r.rolname,'public.ready_stays',a.attname,'SELECT') AS can_select,
 has_column_privilege(r.rolname,'public.ready_stays',a.attname,'SELECT WITH GRANT OPTION') AS can_grant_select
FROM pg_roles r CROSS JOIN pg_attribute a
WHERE r.rolname IN ('anon','authenticated','service_role')
 AND a.attrelid='public.ready_stays'::regclass AND a.attnum>0 AND NOT a.attisdropped
ORDER BY r.rolname,a.attnum;
SELECT r.rolname,
 has_column_privilege(r.rolname,'public.profiles','role','INSERT') AS can_insert_role,
 has_column_privilege(r.rolname,'public.profiles','role','UPDATE') AS can_update_role
FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role');

-- Catalog definitions only, with literal emails/UUIDs/tokens redacted.
WITH definitions AS (
 SELECT 'policy' AS kind, schemaname||'.'||tablename||':'||policyname AS object,
 concat('roles=',roles::text,' command=',cmd,' permissive=',permissive,
 ' using=',qual,' check=',with_check) AS definition
 FROM pg_policies WHERE (schemaname='storage' AND tablename='objects')
 OR (schemaname='public' AND tablename IN ('profiles','ready_stays','rental_documents','rentals'))
 UNION ALL
 SELECT 'view',n.nspname||'.'||c.relname,
 concat('owner=',pg_get_userbyid(c.relowner),' options=',c.reloptions::text,
 ' anon_select=',has_table_privilege('anon',c.oid,'SELECT'),
 ' auth_select=',has_table_privilege('authenticated',c.oid,'SELECT'),' ',pg_get_viewdef(c.oid,true))
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname NOT IN ('pg_catalog','information_schema','auth','storage')
 AND n.nspname !~ '^pg_' AND c.relkind IN ('v','m')
 UNION ALL
 SELECT 'function',p.oid::regprocedure::text,
 concat('owner=',pg_get_userbyid(p.proowner),' definer=',p.prosecdef,
 ' config=',p.proconfig::text,' anon_execute=',has_function_privilege('anon',p.oid,'EXECUTE'),
 ' auth_execute=',has_function_privilege('authenticated',p.oid,'EXECUTE'),
 ' result=',pg_get_function_result(p.oid),' ',pg_get_functiondef(p.oid))
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname NOT IN ('pg_catalog','information_schema','auth','storage')
 AND n.nspname !~ '^pg_' AND p.prokind='f'
 AND (p.prosrc ~* 'ready_stays|rental_documents|reservation_proof|profiles|raw_app_meta_data|raw_user_meta_data|user_metadata|app_metadata'
 OR p.prosecdef OR p.proname IN ('is_admin','current_user_is_admin')
 OR pg_get_function_result(p.oid) ~* 'ready_stays|rental_documents')
 UNION ALL
 SELECT 'trigger',c.relname||':'||t.tgname,pg_get_triggerdef(t.oid)
 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
 WHERE t.tgrelid IN ('public.profiles'::regclass,'auth.users'::regclass) AND NOT t.tgisinternal
)
SELECT kind,object,
 regexp_replace(regexp_replace(regexp_replace(regexp_replace(definition,
 '[[:alnum:]._%+-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}','[redacted-email]','g'),
 '[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}','[redacted-id]','g'),
 'eyJ[A-Za-z0-9_.-]+|sb_secret_[A-Za-z0-9_-]+','[redacted-token]','g'),
 E'''[^'']{80,}''','''[redacted-long-literal]''','g') AS redacted_definition
FROM definitions ORDER BY kind,object;
COMMIT;
