// Read-only application projections; fixture updates are confined to synthetic local data.
import {readFile,writeFile} from 'node:fs/promises';
import {createClient} from '@supabase/supabase-js';
const s=JSON.parse(await readFile(process.argv[2],'utf8'));
if(!['127.0.0.1','localhost'].includes(new URL(s.url).hostname)||!s.owner.email.endsWith('@example.invalid'))throw new Error('Synthetic local stack required');
const report=JSON.parse(await readFile(process.argv[3],'utf8'));
const clients={service:createClient(s.url,s.service,{auth:{persistSession:false}}),anon:createClient(s.url,s.anon,{auth:{persistSession:false}}),owner:createClient(s.url,s.anon,{global:{headers:{Authorization:`Bearer ${s.owner.token}`}},auth:{persistSession:false}})};
const identity=await clients.owner.auth.getUser();
if(identity.error||identity.data.user?.id!==s.owner.id)throw new Error('Refresh local synthetic sessions before testing');
const fixture=await clients.service.from('ready_stays').update({status:'test',is_test_listing:true,is_visible_publicly:true,title:'Synthetic proof query rehearsal',slug:'proof-query-'+s.readyStayId,image_url:'/synthetic-image.png',sleeps:4}).eq('id',s.readyStayId);
if(fixture.error)throw new Error('Synthetic listing setup failed: '+fixture.error.code);
let count=0;const failures=[];
for(const row of report.rows){
 for(const projection of row.projections){
  for(const [actor,client] of Object.entries(clients)){
   if(row.privateProjection&&actor!=='service')continue;
   const {data,error}=await client.from('ready_stays').select(projection).eq('id',s.readyStayId).limit(1);
   if(error)failures.push({file:row.file,line:row.line,actor,code:error.code,message:error.message});
   else if(!data?.length)failures.push({file:row.file,line:row.line,actor,code:'NO_SYNTHETIC_ROW'});
   count++;
  }
 }
}
for(const actor of ['anon','owner']){
 for(const selection of ['*','reservation_proof_path','reservation_proof_name','id,proof:reservation_proof_path']){
  const r=await clients[actor].from('ready_stays').select(selection).eq('id',s.readyStayId);
  if(r.error?.code!=='42501')failures.push({actor,code:'EXPECTED_PRIVILEGE_DENIAL',actual:r.error?.code});count++;
 }
 for(const query of [
  clients[actor].from('resorts').select('id,ready_stays(reservation_proof_path)').limit(1),
  clients[actor].from('ready_stays').select('id').eq('reservation_proof_path','synthetic-no-match').limit(1),
  clients[actor].from('ready_stays').select('id').order('reservation_proof_name').limit(1),
 ]){
  const r=await query;
  if(r.error?.code!=='42501')failures.push({actor,code:'EXPECTED_ALTERNATE_PATH_DENIAL',actual:r.error?.code});count++;
 }
 const docs=await clients[actor].from('rental_documents').select('storage_path').eq('id',s.documentId);
 if(actor==='anon'&&docs.data?.length)failures.push({actor,code:'ANON_RENTAL_DOC_LEAK'});count++;
}
const other=createClient(s.url,s.anon,{global:{headers:{Authorization:`Bearer ${s.other.token}`}},auth:{persistSession:false}});
const doc=await other.from('rental_documents').select('storage_path').eq('id',s.documentId);if(doc.data?.length)failures.push({actor:'other',code:'CROSS_OWNER_DOC_LEAK'});count++;
// Restore nonpublic synthetic fixture regardless of projection failures.
await clients.service.from('ready_stays').update({status:'draft',is_visible_publicly:false}).eq('id',s.readyStayId);
await writeFile('/private/tmp/ready-proof-release-prep/projection-results.json',JSON.stringify({checks:count,failures},null,2));
for(const f of failures)console.log(JSON.stringify(f));
if(failures.length)throw new Error(`${failures.length} projection checks failed`);
console.log(`PASS ${count} real REST projection/metadata checks; synthetic listing restored to draft. No workflow actions invoked.`);
