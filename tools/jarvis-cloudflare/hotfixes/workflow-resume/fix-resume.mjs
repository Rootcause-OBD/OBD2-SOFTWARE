export function fixResume(parts){
 const out={...parts};
 const exact=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Source changed: '+a.slice(0,100));return s.replace(a,()=>b);};
 let g=out['gstack-protocol.mjs'],w=out['worker.mjs'];
 g=exact(g,'export function gstackRequest(message,selected,previous){',String.raw`export function namedGstackResume(message){
  const m=String(message||'').trim().match(/^(?:please\s+)?(?:continue|resume)\s+(?:the\s+)?\/?([a-z0-9-]+)(?:\s+workflow)?(?:[.!?]*$|(?:\s*:\s*|\s+with\s+)([\s\S]+)$)/i);
  const skill=m&&findGstackSkill(m[1]);
  return skill?{skill:skill.command,message:m[2]?.trim()||String(message).trim()}:null;
}
export function gstackRequest(message,selected,previous){
  const named=namedGstackResume(message);
  if(named)return previous?.status==='needs_input'&&previous.skill===named.skill?{...named,resume:previous.id}:null;`);
 w=exact(w,"import {gstackRequest} from './gstack-protocol.mjs';","import {gstackRequest,namedGstackResume} from './gstack-protocol.mjs';");
 const old="  const previous=await first(env,'SELECT g.id,g.skill,g.status,c.base_sha FROM gstack_runs g JOIN code_jobs c ON c.id=g.id WHERE g.thread_id=? ORDER BY g.updated_at DESC LIMIT 1',thread);";
 w=exact(w,old,`  const named=!b.connection&&!auditOnly?namedGstackResume(content):null;
  const historySql='SELECT g.id,g.skill,g.status,c.base_sha FROM gstack_runs g JOIN code_jobs c ON c.id=g.id WHERE g.thread_id=?';
  const previous=named?await first(env,historySql+' AND g.skill=? ORDER BY c.created_at DESC,g.rowid DESC LIMIT 1',thread,named.skill):await first(env,historySql+' ORDER BY g.updated_at DESC LIMIT 1',thread);
  if(named&&previous?.status!=='needs_input'&&!['queued','running'].includes(previous?.status)){
   const reply='There is no /'+named.skill+' checkpoint waiting for input in this conversation. Nothing was queued. To start it from scratch, use /'+named.skill+'.';
   await saveChatMessage(env,thread,'user',content);await saveChatMessage(env,thread,'assistant',reply);
   return json({reply,job:null,source:null});
  }
  if(named){
   const active=await first(env,"SELECT g.id,g.skill,c.status FROM gstack_runs g JOIN code_jobs c ON c.id=g.id WHERE g.thread_id=? AND c.status IN ('queued','running') ORDER BY c.created_at DESC LIMIT 1",thread);
   if(active){
    const reply='The /'+active.skill+' job is still '+active.status+' in this chat. No new job was queued.'+(active.skill!==named.skill?' Once it finishes, send Continue '+named.skill+' again to resume the saved /'+named.skill+' run.':'');
    await saveChatMessage(env,thread,'user',content);await saveChatMessage(env,thread,'assistant',reply);
    return json({reply,job:null,source:null});
   }
   if(previous?.status!=='needs_input')fail(409,'That workflow is no longer waiting for input. Nothing was queued.');
  }`);
 w=exact(w,"const reply='Queued gstack /'+requested.skill","const reply=(requested.resume?'Resuming saved workflow /':'Queued gstack /')+requested.skill");
 out['gstack-protocol.mjs']=g;out['worker.mjs']=w;return out;
}
