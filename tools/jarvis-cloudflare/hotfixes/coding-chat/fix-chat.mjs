export function fixChat(parts,chatWorkModule){
 const out={...parts};let w=out['worker.mjs'],r=out['runner.mjs'];
 const exact=(s,x,y)=>{if(s.split(x).length!==2)throw Error('Source changed: '+x.slice(0,115));return s.replace(x,()=>y)};
 r="import {chatWorkLink} from './chat-work.mjs';\n"+r;
 r=exact(r,"proposalId=null,automatic=false})","proposalId=null,automatic=false,thread=null})");
 r=exact(r,"else await insert.run();}","else if(thread)await env.DB.batch([insert,chatWorkLink(env,thread,id,now())]);else await insert.run();}");
 w="import {chatWork,chatWorkLink} from './chat-work.mjs';\n"+w;
 w=exact(w,"async function proposeChange(env,job){const c=await control(env);const id=crypto.randomUUID();await run(env,'INSERT INTO upgrade_proposals(id,title,payload,status,created_at) VALUES(?,?,?,?,?)',id,job.title,JSON.stringify(job),'pending',now());",
  "async function proposeChange(env,job,thread){const c=await control(env);const id=crypto.randomUUID(),at=now();await env.DB.batch([query(env,'INSERT INTO upgrade_proposals(id,title,payload,status,created_at) VALUES(?,?,?,?,?)',id,job.title,JSON.stringify(job),'pending',at),chatWorkLink(env,thread,id,at)]);");
 w=exact(w,"kind:'command',profile:'project',base_sha:revision.sha,edits:[{command}]","kind:'command',profile:'project',base_sha:revision.sha,edits:[{command}],thread");
 w=exact(w,"kind:'check',profile,base_sha:revision.sha});const reply=","kind:'check',profile,base_sha:revision.sha,thread});const reply=");
 w=exact(w,"Its report will appear here; use Code runner for progress.","Its progress and report appear in this chat.");
 w=exact(w,"and report its exit status. It has not run yet.","and report its exit status here. It has not run yet.");
 w=exact(w,"The workflow will report results in Code runner. These checks","Progress and results will appear below in this chat. These checks");
 w=exact(w,"profile:draft.profile,base_sha:code.revision,edits});job=proposal.job;","profile:draft.profile,base_sha:code.revision,edits},thread);job=proposal.job;");
 w=exact(w,". Open Settings → Upgrade control to approve or reject. No code was changed.",". Review the exact edits and decide below. No code was changed.");
 w=exact(w,"(job?'\\nCode runner job queued · See Code runner for execution results.'","(job?'\\nJob queued · Progress and results appear in this chat.'");
 w=exact(w,"  return json({releaseReadiness:","  return json({chatWork:await chatWork(env,selected),releaseReadiness:");
 w=exact(w," if(path==='/api/gstack/runs'"," if(path==='/api/chat/work'&&method==='GET')return json(await chatWork(env,await threadId(env,url.searchParams.get('thread')||'legacy',true)));\n if(path==='/api/gstack/runs'");
 const raw=out['assets.mjs'];
 const assets=JSON.parse(raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1));
 let app=assets['/app.js'].body;
 const ui=String.raw`function chatWorkHTML(){
 const records=data?.chatWork||[];
 const labels={queued:'Queued',running:'Running',pending:'Approval needed',rejected:'Rejected',passed:'Checks passed',published:'Published for review',failed:'Failed',needs_input:'Needs your input'};
 return '<div id="chat-work" aria-live="polite">'+records.map(x=>{
  const safeRun=/^https:\/\/github\.com\/fadedyouth987\/OBD2-SOFTWARE\/actions\/runs\/\d+$/.test(x.runUrl||'');
  const safePR=/^https:\/\/github\.com\/fadedyouth987\/OBD2-SOFTWARE\/pull\/\d+$/.test(x.prUrl||'');
  const link=(url,label)=>'<a class="button small secondary" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+label+'</a>';
  const edits=Array.isArray(x.edits)&&x.edits.length?'<details><summary>Review exact edits</summary>'+x.edits.map(e=>'<h4>'+esc(e.path)+'</h4><pre class="result">'+esc(e.delete?'DELETE FILE':e.create?'CREATE FILE:\n'+(e.replace||''):'FIND:\n'+(e.find||'')+'\n\nREPLACE:\n'+(e.replace||''))+'</pre>').join('')+'</details>':'';
  const decisions=x.status==='pending'&&edits?'<div class="suggestions"><button class="button small primary" data-upgrade-decision="approve" data-id="'+esc(x.id)+'" '+(data.upgrade?.paused?'disabled':'')+'>Approve &amp; queue</button><button class="button small secondary" data-upgrade-decision="reject" data-id="'+esc(x.id)+'">Reject</button></div>':'';
  const info=x.summary||({queued:'Waiting for the GitHub Actions runner. No checks have run yet.',running:'The runner is working. This is not a finished result.',pending:'Review the exact edits before approving.'}[x.status]||'');
  const checks=x.checks?.length?'<details><summary>Check results</summary><ul>'+x.checks.map(c=>'<li>'+esc(c.name)+' · '+esc(c.status)+'</li>').join('')+'</ul></details>':'';
  return '<article class="plugin"><div class="row spread"><strong>'+esc(x.title)+'</strong><span class="tag">'+esc(labels[x.status]||x.status)+'</span></div>'+ (x.revision?'<p class="small muted">Source '+esc(x.revision.slice(0,12))+'</p>':'')+(info?'<p>'+esc(info)+'</p>':'')+edits+decisions+checks+'<div class="suggestions">'+(safePR?link(x.prUrl,'Review pull request'):'')+(safeRun?link(x.runUrl,'Run details'):'')+'</div></article>';
 }).join('')+'</div>';
}
`;
 app=exact(app,'function agentProgressHTML(){',ui+'function agentProgressHTML(){');
 app=exact(app,"+agentProgressHTML()+","+agentProgressHTML()+chatWorkHTML()+");
 app+=String.raw`
let chatWorkPolling=false;
setInterval(async()=>{
 if(chatWorkPolling||busy||threadLoading||!data||page!=='chat'||document.hidden||!(data.chatWork||[]).some(x=>x.status==='queued'||x.status==='running'))return;
 chatWorkPolling=true;const thread=activeThread,snapshot=data;
 try{
  const work=await api('chat/work?thread='+encodeURIComponent(thread));
  if(thread!==activeThread||page!=='chat'||snapshot!==data||busy||threadLoading)return;
  if(JSON.stringify(work)===JSON.stringify(data.chatWork))return;
  data.chatWork=work;
  const region=document.getElementById('chat-work');
  if(region)region.outerHTML=chatWorkHTML();
 }catch{}finally{chatWorkPolling=false;}
},5000);
`;
 assets['/app.js']={...assets['/app.js'],body:app};
 out['assets.mjs']='export const ASSETS='+JSON.stringify(assets)+';';
 out['worker.mjs']=w;out['runner.mjs']=r;out['chat-work.mjs']=chatWorkModule;
 return out;
}
