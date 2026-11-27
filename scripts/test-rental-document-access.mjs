// Local integration only. Uses real Auth, PostgreSQL RLS, Storage and Next routes.
// Configuration is a mode-0600 JSON file: {url, anon, service}. Never use production.
import { readFile, writeFile, chmod } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';

const config = JSON.parse(await readFile(process.argv[2], 'utf8'));
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(config.url).hostname)) throw new Error('Local Supabase required');
const container = process.env.READY_PROOF_TEST_DB_CONTAINER ?? 'supabase_db_pixiedvc-founders-e2e';
if (!/^supabase_db_[a-z0-9_-]+(?:e2e|test|local)$/.test(container)) throw new Error('Explicit local test container required');
const service = createClient(config.url, config.service, {auth:{persistSession:false}});
let checks=0;
function check(label, condition) {if(!condition) throw new Error(`FAILED: ${label}`); console.log(`PASS ${label}`);checks++;}
function sql(query) {
 const r=spawnSync('docker',['exec','-i',container,'psql','-U','postgres','-d','postgres','-X','-v','ON_ERROR_STOP=1','-q'],{input:query,encoding:'utf8'});
 if(r.status!==0) throw new Error('Local SQL failed (details suppressed)');
}
async function insert(table, row) { const {data,error}=await service.from(table).insert(row).select('id').single(); if(error)throw new Error(`Synthetic ${table} fixture failed: ${error.code} ${error.message.replace(/[0-9a-f-]{36}/gi,"[test-id]")}`);return data.id; }
async function session(label, appMetadata={}) {
 const email=`proof-${label}-${randomUUID()}@example.invalid`;const password=randomUUID()+randomUUID();
 const {data,error}=await service.auth.admin.createUser({email,password,email_confirm:true,app_metadata:appMetadata});if(error)throw new Error('Synthetic Auth fixture failed');
 const cookies=[];const client=createServerClient(config.url,config.anon,{cookies:{getAll:()=>[],setAll:items=>cookies.push(...items)}});
 const login=await client.auth.signInWithPassword({email,password});if(login.error)throw new Error('Synthetic sign-in failed');
 return {id:data.user.id,email,token:login.data.session.access_token,cookie:cookies.map(c=>`${c.name}=${c.value}`).join('; ')};
}
const owner=await session('owner'); const other=await session('other'); const admin=await session('admin',{role:'admin'});
const allowlisted=await session('allowlisted-admin');
for(const u of [owner,other,admin,allowlisted]) {
 const {error}=await service.from('profiles').upsert({id:u.id,role:'owner'});if(error)throw new Error('Synthetic profile fixture failed');
}
async function syntheticRental(){const id=await insert('rentals',{owner_user_id:owner.id,resort_code:'SSR',status:'draft'});const {error}=await service.from('rental_milestones').upsert({rental_id:id,code:'disney_confirmation_uploaded',status:'completed'},{onConflict:'rental_id,code'});if(error)throw new Error('Synthetic milestone fixture failed');return id;}
const rentalId=await syntheticRental();
const {data:resort,error:resortError}=await service.from('resorts').select('id').limit(1).single();if(resortError)throw new Error('Local resort fixture required');
const path=`owners/${owner.id}/rental-docs/${rentalId}/disney_confirmation_email/${randomUUID()}.pdf`;
const payload=Buffer.from('%PDF-1.4\nSynthetic reservation confirmation for access tests only.\n%%EOF');
const bucket=await service.storage.createBucket('rental-docs',{public:true});
if(bucket.error) { const existing=await service.storage.getBucket('rental-docs');if(!existing.data?.public)throw new Error('Baseline needs an unused public local rental-docs bucket; do not reopen a private bucket'); }
const uploaded=await service.storage.from('rental-docs').upload(path,payload,{contentType:'application/pdf',cacheControl:'0'});if(uploaded.error)throw new Error('Synthetic upload failed');
const documentId=await insert('rental_documents',{rental_id:rentalId,type:'disney_confirmation_email',storage_path:path,uploaded_by_user_id:owner.id,meta:{original_name:'synthetic-proof.pdf',is_test:true}});
const stayBase={owner_id:owner.id,rental_id:rentalId,resort_id:resort.id,check_in:'2030-01-05',check_out:'2030-01-07',points:26,room_type:'Studio',season_type:'normal',owner_price_per_point_cents:2300,guest_price_per_point_cents:3000,status:'draft',is_test_listing:true,verification_status:'not_submitted'};
const readyStayId=await insert('ready_stays',{...stayBase,reservation_proof_path:path});
const fallbackStayId=await insert('ready_stays',{...stayBase,rental_id:await syntheticRental()});
const {data:fallbackStay}=await service.from('ready_stays').select('rental_id').eq('id',fallbackStayId).single();
const fallbackPath=`owners/${owner.id}/rental-docs/${fallbackStay.rental_id}/disney_confirmation_email/${randomUUID()}.pdf`;
await service.storage.from('rental-docs').upload(fallbackPath,payload,{contentType:'application/pdf',cacheControl:'0'});
await insert('rental_documents',{rental_id:fallbackStay.rental_id,type:'disney_confirmation_email',storage_path:fallbackPath,uploaded_by_user_id:owner.id});
const publicAssets=`proof-public-assets-${randomUUID()}`;await service.storage.createBucket(publicAssets,{public:true});
await service.storage.from(publicAssets).upload('synthetic-banner.pdf',payload,{contentType:'application/pdf'});
const publicUrl=service.storage.from('rental-docs').getPublicUrl(path).data.publicUrl;
check('baseline anonymous public proof download succeeds', (await fetch(publicUrl)).status===200);
check('baseline another owner can use the same public proof URL', (await fetch(publicUrl,{headers:{Authorization:`Bearer ${other.token}`}})).status===200);
// Deliberately broad legacy policy: restrictive migration must still deny others.
sql(`CREATE POLICY proof_security_test_legacy_broad ON storage.objects FOR ALL TO anon, authenticated USING (bucket_id='rental-docs') WITH CHECK (bucket_id='rental-docs');`);
sql(await readFile('supabase/migrations/20261122000001_private_rental_documents.sql','utf8'));
const privatized=await service.storage.updateBucket('rental-docs',{public:false});if(privatized.error)throw new Error('Local Storage API cutover failed');
check('migration makes rental-docs private', (await service.storage.getBucket('rental-docs')).data?.public===false);
check('migration preserves unrelated public bucket', (await service.storage.getBucket(publicAssets)).data?.public===true);
check('unrelated public asset still downloads anonymously',(await fetch(service.storage.from(publicAssets).getPublicUrl('synthetic-banner.pdf').data.publicUrl)).status===200);
check('old public proof URL is denied', (await fetch(publicUrl)).status!==200);
const authenticated=`${config.url}/storage/v1/object/authenticated/rental-docs/${path}`;
check('Storage denies unauthenticated download', (await fetch(authenticated,{headers:{apikey:config.anon}})).status!==200);
check('Storage denies another owner despite broad legacy policy', (await fetch(authenticated,{headers:{apikey:config.anon,Authorization:`Bearer ${other.token}`}})).status!==200);
check('Storage allows owning user', (await fetch(authenticated,{headers:{apikey:config.anon,Authorization:`Bearer ${owner.token}`}})).status===200);
check('Storage allows role-authorized admin', (await fetch(authenticated,{headers:{apikey:config.anon,Authorization:`Bearer ${admin.token}`}})).status===200);
const otherClient=createClient(config.url,config.anon,{global:{headers:{Authorization:`Bearer ${other.token}`}},auth:{persistSession:false}});
check('another owner cannot mint a signed URL',!!(await otherClient.storage.from('rental-docs').createSignedUrl(path,2)).error);
const ownerClient=createClient(config.url,config.anon,{global:{headers:{Authorization:`Bearer ${owner.token}`}},auth:{persistSession:false}});
const short=await ownerClient.storage.from('rental-docs').createSignedUrl(path,1);check('owning user can mint a short local Storage URL',!!short.data?.signedUrl);
check('unexpired local Storage URL works',(await fetch(short.data.signedUrl)).status===200);
await new Promise(r=>setTimeout(r,2200));check('expired local Storage URL is rejected at origin',(await fetch(short.data.signedUrl+'&cacheNonce='+randomUUID())).status!==200);
const anonymous=createClient(config.url,config.anon,{auth:{persistSession:false}});
check('anonymous proof metadata lookup is denied',!!(await anonymous.from('ready_stays').select('reservation_proof_path').limit(1)).error);
check('owner proof-name lookup uses the authorized server endpoint',!!(await ownerClient.from('ready_stays').select('reservation_proof_name').limit(1)).error);
check('ordinary listing columns remain readable',!(await anonymous.from('ready_stays').select('id, points, guest_price_per_point_cents').limit(1)).error);
const state={...config,owner,other,admin,allowlisted,rentalId,documentId,readyStayId,fallbackStayId,payload:payload.toString()};
const stateFile=process.argv[3]??'/private/tmp/ready-proof-security/synthetic-state.json';await writeFile(stateFile,JSON.stringify(state));await chmod(stateFile,0o600);
console.log(`Storage integration checks passed: ${checks}. Synthetic fixtures retained; no documents deleted.`);
