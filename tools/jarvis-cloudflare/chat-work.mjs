const sql=`SELECT l.ref, p.title AS proposal_title, p.status AS proposal_status,
 CASE WHEN p.status='pending' THEN p.payload ELSE NULL END AS payload,
 j.title, j.kind, j.status, j.profile, j.base_sha, j.summary, j.checks,
 j.run_id, j.pr_url, j.commit_sha, j.edits AS job_edits
 FROM chat_work_links l
 LEFT JOIN upgrade_proposals p ON p.id=l.ref
 LEFT JOIN code_jobs j ON j.id=l.ref
 WHERE l.thread_id=? AND (j.id IS NOT NULL OR p.id IS NOT NULL)
 ORDER BY l.created_at DESC, l.ref DESC LIMIT 12`;
const readJson=(value,fallback)=>{try{return JSON.parse(value)||fallback}catch{return fallback}};
const limited=(v,n)=>String(v??'').slice(0,n);
const REPO='https://github.com/Rootcause-OBD/OBD2-SOFTWARE';
export function chatWorkLink(env,thread,ref,time){
 if(!(thread==='legacy'||/^[a-f0-9-]{36}$/.test(thread))||!/^[a-f0-9-]{36}$/.test(ref))throw Error('Invalid conversation work reference');
 return env.DB.prepare('INSERT INTO chat_work_links (ref,thread_id,created_at) VALUES (?,?,?)').bind(ref,thread,time);
}
export async function chatWork(env,thread,{workstation=false}={}){
 if(thread==='new')return [];
 const {results}=await env.DB.prepare(sql).bind(thread).all();
 return results.map(r=>{
  const draft=r.proposal_status==='pending'&&!r.status?readJson(r.payload,{}):null;
  const checks=readJson(r.checks,[]);
  return {
   workstation:workstation&&(r.kind==='verify'||draft?.profile==='agent'),
   laptopPassed:!!(draft&&workstation&&results.some(job=>job.kind==='verify'&&job.status==='passed'&&job.run_id?.startsWith('workstation:')&&job.base_sha===draft.base_sha&&job.job_edits===JSON.stringify(draft.edits))),
   id:r.ref,status:r.status||r.proposal_status,title:limited(r.title||r.proposal_title,200),kind:r.kind||'patch',
   profile:r.profile||draft?.profile||null,revision:r.base_sha||draft?.base_sha||null,
   summary:limited(r.summary,2500),
   checks:Array.isArray(checks)?checks.slice(0,40).map(c=>({name:limited(c?.name||c?.step||c?.command||'Check',300),status:Number.isInteger(c?.exit_code)?(c.exit_code===0?'Passed':'Exit '+c.exit_code):limited(c?.status,40)})):[],
   commit:/^[a-f0-9]{40}$/.test(r.commit_sha||'')?r.commit_sha:null,
   runUrl:/^\d+$/.test(r.run_id||'')?REPO+'/actions/runs/'+r.run_id:null,
   prUrl:new RegExp('^'+REPO.replaceAll('.','\\.')+'/pull/[0-9]+$').test(r.pr_url||'')?r.pr_url:null,
   edits:Array.isArray(draft?.edits)?draft.edits.map(e=>({path:e.path,find:e.find,replace:e.replace,create:e.create,delete:e.delete})):null,
  };
 });
}