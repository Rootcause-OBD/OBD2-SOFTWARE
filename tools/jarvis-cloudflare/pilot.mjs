import {dedicatedSmokeClaims, DEDICATED_STAGING_ORIGIN} from './dedicated-policy.mjs';
import {claimJob, finishJob} from './runner.mjs';
const json=(body,status=200)=>Response.json(body,{status,headers:{'cache-control':'no-store'}});
async function body(req){
  const reader=req.body?.getReader();if(!reader)throw Object.assign(new Error('Missing body'),{status:400});
  let n=0;const chunks=[];for(;;){const {value,done}=await reader.read();if(done)break;n+=value.length;if(n>8192){await reader.cancel();throw Object.assign(new Error('Body too large'),{status:413});}chunks.push(value);}
  const b=new Uint8Array(n);let offset=0;for(const c of chunks){b.set(c,offset);offset+=c.length;}
  try{return JSON.parse(new TextDecoder().decode(b));}catch{throw Object.assign(new Error('Invalid JSON'),{status:400});}
}
export default {async fetch(req,env){
 const {origin,pathname}=new URL(req.url);
 if(origin!==DEDICATED_STAGING_ORIGIN)return json({error:'Not found'},404);
 if(req.method==='GET'&&pathname==='/health')return json({ok:true,scope:'rootcause-staging-smoke'});
 if(req.method!=='POST'||!['/api/runner/claim','/api/runner/result'].includes(pathname))return json({error:'Not found'},404);
 try{
  const claims=await dedicatedSmokeClaims(env,origin,req.headers);
  if(!claims)return json({error:'Runner identity required'},401);
  if(pathname.endsWith('/claim'))return json(await claimJob(env,claims,{dedicatedSmoke:true}));
  const input=await body(req);
  if(!input||typeof input!=='object'||Array.isArray(input))return json({error:'Invalid result'},400);
  return json(await finishJob(env,claims,input));
 }catch(e){const status=Number.isInteger(e.status)&&e.status>=400&&e.status<500?e.status:500;return json({error:status===500?'Staging runner error':e.message},status);}
}};
