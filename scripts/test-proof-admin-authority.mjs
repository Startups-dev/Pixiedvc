import {readFile,writeFile,chmod} from 'node:fs/promises';
import {createClient} from '@supabase/supabase-js';
import {createServerClient} from '@supabase/ssr';
const file=process.argv[2],phase=process.argv[3];const s=JSON.parse(await readFile(file,'utf8'));
if(!['127.0.0.1','localhost'].includes(new URL(s.url).hostname))throw new Error('Local synthetic test only');
const service=createClient(s.url,s.service,{auth:{persistSession:false}});let checks=0;
const check=(label,ok)=>{if(!ok)throw new Error('FAILED '+label);console.log('PASS '+label);checks++;};
const profile=(who,role)=>service.from('profiles').update({role}).eq('id',who.id);
if(phase==='refresh'){
 for(const name of ['owner','other','admin','allowlisted']){
  const who=s[name];if(!who.email.startsWith('proof-')||!who.email.endsWith('@example.invalid'))throw new Error('Synthetic account required');
  const link=await service.auth.admin.generateLink({type:'magiclink',email:who.email});if(link.error)throw new Error('Local session generation failed');
  const cookies=[];const client=createServerClient(s.url,s.anon,{cookies:{getAll:()=>[],setAll:items=>cookies.push(...items)}});
  const verified=await client.auth.verifyOtp({token_hash:link.data.properties.hashed_token,type:'magiclink'});
  if(verified.error||verified.data.user.id!==who.id)throw new Error('Local synthetic sign-in failed');
  who.token=verified.data.session.access_token;who.cookie=cookies.map(c=>`${c.name}=${c.value}`).join('; ');
 }
 await writeFile(file,JSON.stringify(s));await chmod(file,0o600);console.log('Fresh local synthetic Auth sessions saved privately; no messages sent.');process.exit(0);
}
const other=createClient(s.url,s.anon,{global:{headers:{Authorization:`Bearer ${s.other.token}`}},auth:{persistSession:false}});
const authenticated=await other.auth.getUser();
if(authenticated.error||authenticated.data.user?.id!==s.other.id)throw new Error('Refresh local synthetic Auth sessions before testing');
const app=async who=>fetch(`http://127.0.0.1:3044/api/rental-docs/${s.documentId}`,{headers:{Cookie:who.cookie},redirect:'manual'});
if(phase==='before'){
 const promoted=await other.from('profiles').update({role:'admin'}).eq('id',s.other.id).select('role').single();
 check('local legacy profile policy permits self-promotion (baseline vulnerability)',!promoted.error&&promoted.data.role==='admin');
 check('application-first candidate ignores unguarded profile admin', (await app(s.other)).status===404);
 check('application-first candidate still serves owner',(await app(s.owner)).status===200);
 check('application-first candidate still serves trusted Auth admin',(await app(s.admin)).status===200);
 check('application-first candidate still serves configured-email admin',(await app(s.allowlisted)).status===200);
 await profile(s.other,'owner');
}else if(phase==='after'){
 check('self-update cannot assign admin',(await other.from('profiles').update({role:'admin'}).eq('id',s.other.id)).error?.code==='42501');
 const inserted=await other.from('profiles').insert({id:s.other.id,role:'admin'});
 check('self-insert admin blocked by guard before duplicate constraint',inserted.error?.code==='42501');
 const patch=async body=>fetch(s.url+'/auth/v1/user',{method:'PUT',headers:{apikey:s.anon,Authorization:`Bearer ${s.other.token}`,'Content-Type':'application/json'},body:JSON.stringify(body)});
 await patch({app_metadata:{role:'admin'}});
 const current=await other.auth.getUser();check('ordinary Auth API cannot assign app_metadata admin',current.data.user.app_metadata.role!=='admin');
 const edit=await patch({data:{role:'admin'}});check('editable user metadata can be changed',edit.ok);
 check('editable user metadata still grants no proof access',(await app(s.other)).status===404);
 const forbidden=await other.rpc('rental_document_profile_admin',{p_user_id:s.admin.id});
 check('client cannot invoke service-only admin verifier',!!forbidden.error);
 check('trusted service can assign profile admin',!(await profile(s.other,'admin')).error);
 check('guarded profile admin retains proof access',(await app(s.other)).status===200);
 await profile(s.other,'owner');
 check('server-managed profile demotion revokes app access immediately',(await app(s.other)).status===404);
 const onboarding=await other.from('profiles').update({role:'guest'}).eq('id',s.other.id);
 check('ordinary onboarding role change remains allowed',!onboarding.error);await profile(s.other,'owner');
}else throw new Error('Choose refresh, before or after');
console.log(`Admin authority ${phase} checks passed: ${checks}`);
