// Run after test-rental-document-access.mjs, with the isolated Next app on 3044.
import {readFile} from 'node:fs/promises';
const s=JSON.parse(await readFile(process.argv[2],'utf8'));
if(!['127.0.0.1','localhost'].includes(new URL(s.url).hostname))throw new Error('Local synthetic state required');
let checks=0;
function check(label,condition){if(!condition)throw new Error('FAILED '+label);console.log('PASS '+label);checks++;}
const app='http://127.0.0.1:3044';
for(const [route,label] of [[`/api/rental-docs/${s.documentId}`,'document'],[`/api/rental-docs/ready-stays/${s.readyStayId}`,'Ready Stay proof'],[`/api/rental-docs/ready-stays/${s.fallbackStayId}`,'legacy fallback proof']]){
 for(const [who,expected] of [[null,401],[s.other,404],[s.owner,200],[s.admin,200],[s.allowlisted,200]]){
  const r=await fetch(app+route,{headers:who?{Cookie:who.cookie}:{},redirect:'manual'});
  const actor=who===null?'anonymous':who===s.other?'other owner':who===s.owner?'owner':who===s.admin?'admin':'email-authorized admin';
  check(`${label}: ${actor} receives ${expected}`,r.status===expected);
  check(`${label}: no-store`,r.headers.get('cache-control')?.includes('no-store'));
  if(expected===200){check(`${label}: exact synthetic bytes`,await r.text()===s.payload);check(`${label}: no bearer redirect`,!r.headers.get('location'));}
 }
}
const invalid=await fetch(app+'/api/rental-docs/not-a-valid-id');check('invalid document ID rejected',invalid.status===404);
// An expired authentication cookie cannot reuse a stable application link.
const expired=await fetch(app+`/api/rental-docs/${s.documentId}`,{headers:{Cookie:'sb-invalid-auth-token=expired'},redirect:'manual'});
check('expired/missing session cannot reuse app link',expired.status===401);
console.log(`HTTP integration checks passed: ${checks}. Only synthetic documents were requested.`);
const {createClient}=await import('@supabase/supabase-js');
const anonymous=createClient(s.url,s.anon,{auth:{persistSession:false}});
const ownerClient=createClient(s.url,s.anon,{global:{headers:{Authorization:`Bearer ${s.owner.token}`}},auth:{persistSession:false}});
check('anonymous proof path metadata denied',!!(await anonymous.from('ready_stays').select('reservation_proof_path').limit(1)).error);
check('owner direct proof filename metadata denied',!!(await ownerClient.from('ready_stays').select('reservation_proof_name').limit(1)).error);
check('ordinary public listing column query preserved',!(await anonymous.from('ready_stays').select('id,points,guest_price_per_point_cents').limit(1)).error);
const create=async(who)=>fetch(app+'/api/rental-docs/start-upload',{method:'POST',headers:{'Content-Type':'application/json',...(who?{Cookie:who.cookie}:{})},body:JSON.stringify({rental_id:s.rentalId,doc_type:'disney_confirmation_email',mime_type:'application/pdf',size_bytes:Buffer.byteLength(s.payload)})});
check('new upload request denies anonymous user',(await create(null)).status===401);
check('new upload request denies other owner',(await create(s.other)).status===404);
const start=await create(s.owner);check('new upload request allows owner',start.status===200);
const started=await start.json();const upload=await fetch(started.signed_url,{method:'PUT',headers:{'Content-Type':'application/pdf','x-upsert':'false','Cache-Control':'max-age=0'},body:s.payload});
check('signed upload works after bucket becomes private',upload.status===200);
const finalize=await fetch(app+'/api/rental-docs/finalize',{method:'POST',headers:{'Content-Type':'application/json',Cookie:s.owner.cookie},body:JSON.stringify({rental_id:s.rentalId,object_path:started.object_path,doc_type:'disney_confirmation_email',original_name:'synthetic-new-proof.pdf',size_bytes:Buffer.byteLength(s.payload)})});
check('owner can finalize private proof',finalize.status===200);const finalized=await finalize.json();
const newDocument=await fetch(app+`/api/rental-docs/${finalized.document.id}`,{headers:{Cookie:s.owner.cookie}});check('new private upload is readable through authenticated app endpoint',newDocument.status===200&&await newDocument.text()===s.payload);
const forged=await fetch(app+'/api/rental-docs/finalize',{method:'POST',headers:{'Content-Type':'application/json',Cookie:s.owner.cookie},body:JSON.stringify({rental_id:s.rentalId,object_path:started.object_path.replace('disney_confirmation_email','invoice'),doc_type:'disney_confirmation_email',original_name:'synthetic-forged.pdf',size_bytes:Buffer.byteLength(s.payload)})});
check('finalize binds document type to authorized path',forged.status===403);
console.log(`Final HTTP, upload and metadata checks passed: ${checks}. No synthetic documents deleted.`);
