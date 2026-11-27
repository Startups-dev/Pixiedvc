// Candidate SQL against an explicitly local test database. No file operations.
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
const container=process.env.READY_PROOF_TEST_DB_CONTAINER??'supabase_db_pixiedvc-founders-e2e';
if(!/^supabase_db_[a-z0-9_-]+(?:e2e|test|local)$/.test(container))throw new Error('Explicit local test container required');
const full=(await readFile('supabase/migrations/20261122000001_private_rental_documents.sql','utf8')).trim();
const body=full.replace(/^BEGIN;/,'').replace(/COMMIT;$/,'');
function sql(query){return spawnSync('docker',['exec','-i',container,'psql','-U','postgres','-d','postgres','-X','-v','ON_ERROR_STOP=1','-q'],{input:query,encoding:'utf8',maxBuffer:16*1024*1024});}
function pass(query,label,expected){const r=sql(query);if(expected?!(r.status!==0&&r.stderr.includes(expected)):r.status!==0){if(label==='read-only catalog SQL syntax')console.error('Catalog syntax check error:',r.error?.code??`exit ${r.status}`,r.stderr.slice(0,1200));throw new Error('FAIL '+label+' (details above if catalog syntax check)');}console.log('PASS '+label);}
const setup=`BEGIN;
REVOKE SELECT ON public.ready_stays FROM PUBLIC,anon,authenticated;
DO $$ DECLARE a record; BEGIN
FOR a IN SELECT attname FROM pg_attribute WHERE attrelid='public.ready_stays'::regclass AND attnum>0 AND NOT attisdropped LOOP
EXECUTE format('REVOKE SELECT (%I) ON public.ready_stays FROM PUBLIC,anon,authenticated',a.attname); END LOOP; END $$;
GRANT SELECT (id) ON public.ready_stays TO PUBLIC;
GRANT SELECT (points) ON public.ready_stays TO anon;
GRANT SELECT (guest_price_per_point_cents) ON public.ready_stays TO authenticated WITH GRANT OPTION;
`;
pass(setup+body+`DO $$ BEGIN
IF has_column_privilege('anon','public.ready_stays','owner_price_per_point_cents','SELECT')
OR has_column_privilege('authenticated','public.ready_stays','owner_price_per_point_cents','SELECT')
THEN RAISE EXCEPTION 'broadened access'; END IF;
IF NOT has_column_privilege('authenticated','public.ready_stays','guest_price_per_point_cents','SELECT WITH GRANT OPTION')
OR NOT has_column_privilege('anon','public.ready_stays','id','SELECT') THEN RAISE EXCEPTION 'lost existing access'; END IF;
END $$; ROLLBACK;`,'restricted SELECT matrix, PUBLIC inheritance and grant options preserved');
pass('BEGIN; GRANT pg_read_all_data TO authenticated;'+body+'ROLLBACK;','inherited proof access aborts atomically','Proof privileges require catalog review');
pass('BEGIN; ALTER TABLE public.rental_documents DISABLE ROW LEVEL SECURITY;'+body+'ROLLBACK;','disabled RLS aborts atomically','Required RLS is disabled');
pass('BEGIN;'+body+body+'ROLLBACK;','complete SQL and idempotent reapplication succeed (rolled back)');
pass(await readFile('docs/security/ready-stay-proof-production-readonly.sql','utf8'),'read-only catalog SQL syntax');
console.log('Five local PostgreSQL checks passed; no persistent fixture/schema changes or document operations.');
