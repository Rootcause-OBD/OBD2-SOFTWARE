import {projectPath} from './project-path.mjs';
import {auditContinuation,bareAck,groundingQuery,isAuditRequest,nextAuditRequest,reviewExcerptStart,reviewPlan} from './evidence-routing.mjs';
import {REPO,eligible,githubRead} from './brain.mjs';
const q=(env,sql,...args)=>env.DB.prepare(sql).bind(...args);
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const now=()=>new Date().toISOString();
const tokens=s=>String(s).toLowerCase().match(/[a-z0-9_-]{3,}/g)||[];
const STOP=new Set('please could would should have this that with from into your rootcause jarvis repo repository code coding file files work need want make doing check review change update help look find read edit implement build audit test tests the and for can you are was were not all any now does its them then some do fix it yes yep okay about'.split(' '));
const aliases={subscription:['subscription','billing','entitlement','plan','license','licence','access'],subscriptions:['subscription','billing','entitlement','plan','license','licence','access'],tier:['plan','billing','entitlement'],tiers:['plan','billing','entitlement'],pricing:['billing','plan','pricing'],license:['licen','entitlement','plan'],licence:['licen','entitlement','plan'],android:['mobile','android'],phone:['mobile','android'],website:['web'],frontend:['web','tsx'],backend:['cloud-api','services','api'],diagnostics:['diagnostic','obd','protocol'],login:['auth','signin','login'],payments:['billing','stripe'],refund:['billing','stripe'],database:['db','schema','sql','alembic'],keys:['immo','key'],immobiliser:['immo']};
export function codingIntent(message){return /\b(code|coding|repository|repo|file|files|bug|debug|function|method|frontend|backend|sql|typescript|python|rust|compile|programming|development|patch|unit.test|test.failure|refactor)\b|[\w/-]+\.(?:tsx?|jsx?|py|rs|sql|mjs|cjs|mdx?|css|scss|json|toml|ya?ml|ps1|sh|html)\b/i.test(message)||(/\b(fix|repair|review|audit|check|implement|build|update|change|develop|add|create|delete)\b/i.test(message)&&/\b(android|mobile|web|website|billing|subscription|subscriptions|tier|tiers|api|auth|authentication|login|licen[cs]e)\b/i.test(message));}
export function codingRequest(message,history=[]){
 if(bareAck(message))return null;
 if(auditContinuation(message))return nextAuditRequest(history);
 if(codingIntent(message)||isAuditRequest(message)||groundingQuery(message))return message;
 const followup=s=>/^(yes|yep|yeah|okay|ok|please|go ahead|do it|do that|fix it|fix that|continue|carry on|apply|implement|change it|more|what about|how about|and |can you fix|can you do)\b/i.test(s.trim());
 if(!followup(message))return null;
 const queries=[message];
 for(const previous of [...history].reverse().filter(m=>m.role==='user')){
  if(codingIntent(previous.content))return previous.content+'\nFollow-ups: '+queries.reverse().join('\n');
  if(!followup(previous.content))break;
  queries.push(previous.content);
 }
 return null;
}
export function sourceAllowed(path,size=0){return typeof path==='string'&&!path.startsWith('/')&&!path.split('/').includes('..')&&size<=200000&&projectPath(path);}
export function selectRepositoryFiles(tree,message,max=5){
 const lower=message.toLowerCase(),words=[...new Set(tokens(message).filter(w=>!STOP.has(w)))];
 const expanded=[...new Set(words.flatMap(w=>[w,...(aliases[w]||[])]))];
 const docsRequest=/\b(documentation|readme|docs|plan\.md)\b/i.test(message);
 const ranked=tree.filter(f=>sourceAllowed(f.path,f.size)).map(f=>{
  const path=f.path.toLowerCase(),base=path.split('/').pop();
  const exact=lower.includes(path)||(/\.[a-z0-9]+$/.test(base)&&lower.includes(base));let score=exact?1000:0;
  for(const w of expanded){if(base.includes(w))score+=18;if(path.includes(w))score+=5;}
  if(/\.(md|mdx)$/.test(path))score+=docsRequest?12:-35;
  if(/(^|\/)(package\.json|tsconfig\.json)$/.test(path))score-=15;
  if(/\/(alembic|migrations)\//.test(path)&&! /\b(migration|migrations|schema|sql)\b/i.test(message))score-=25;
  if(/\/app\/services\//.test(path)&&score>0)score+=8;
  if(/(^|\/)(tests?|__tests__)\//.test(path))score+=/\b(test|tests|testing)\b/i.test(message)?12:-6;
  return {...f,score,exact};
 }).filter(f=>f.score>0).sort((a,b)=>b.score-a.score||a.path.localeCompare(b.path));
 const exact=ranked.filter(f=>f.exact);if(exact.length)return exact.slice(0,max);
 const chosen=[];
 for(const [intent,prefix] of [[/\b(android|mobile|phone)\b/i,'apps/mobile/'],[/\b(web|website|frontend)\b/i,'apps/web/'],[/\b(backend|api)\b/i,'services/']]){
  if(intent.test(message)){const f=ranked.find(f=>f.path.startsWith(prefix));if(f&&!chosen.includes(f))chosen.push(f);}
 }
 for(const f of ranked)if(!chosen.includes(f)&&chosen.length<max)chosen.push(f);
 if(!chosen.length&&/\b(create|add|new)\b/i.test(message)){const overview=tree.find(f=>f.path==='README.md')||tree.find(f=>f.path==='package.json');if(overview)chosen.push(overview);}
 return chosen.slice(0,max);
}
function clean(text){return String(text).replace(/\b(?:sk_(?:live|test)_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|gh[pousr]_[A-Za-z0-9_]+)\b/g,'[redacted credential]');}
export function codeExcerpt(content,message,maxChars=6500,maxLines=140,preferredStart=null){const lines=content.split('\n');const requested=message.match(/\blines?\s+(\d+)(?:\s*[-–:]\s*(\d+))?/i);let start=0;if(requested)start=Math.max(0,Math.min(lines.length-1,Number(requested[1])-1));else if(Number.isInteger(preferredStart))start=preferredStart;else{const words=[...new Set(tokens(message).filter(w=>!STOP.has(w)))];let best=0;for(let i=0;i<lines.length;i++){const line=lines[i].toLowerCase();const score=words.reduce((n,w)=>n+(line.includes(w)?(w.includes('_')?3:1):0),0);if(score>best){best=score;start=Math.max(0,i-25);}}}const end=Math.min(lines.length,start+maxLines,requested?.[2]?Math.max(start+1,Number(requested[2])):Infinity);let used=0;const selected=[];for(let i=start;i<end;i++){const line=String(i+1)+': '+lines[i];if(used+line.length>maxChars)break;selected.push(line);used+=line.length+1;}return {startLine:start+1,endLine:start+selected.length,totalLines:lines.length,partial:!(start===0&&selected.length>=lines.length),content:selected.join('\n')};}
export async function fetchCodeContext(env,message,token='',{revision=null}={}){
 const row=await q(env,'SELECT snapshot FROM repo_snapshot WHERE id=1').first();const old=row?JSON.parse(row.snapshot):null;
 const branch=old?.branch||'main';const commit=await githubRead('/commits/'+encodeURIComponent(revision||branch),token);if(!/^[a-f0-9]{40}$/.test(commit.sha)||(revision&&commit.sha!==revision))fail(502,'GitHub did not return a valid revision.');
 let tree=old?.tree;if(!tree||old.sha!==commit.sha){const result=await githubRead('/git/trees/'+commit.sha+'?recursive=1',token);if(result.truncated)fail(502,'GitHub returned a partial directory. Narrow the module or path.');tree=result.tree.filter(f=>f.type==='blob').map(f=>({path:f.path,sha:f.sha,size:f.size||0}));const snapshot={...(old||{}),repo:REPO,branch,sha:commit.sha,tree,capturedAt:old?.capturedAt||now(),codeCheckedAt:now(),issues:old?.issues||[],pulls:old?.pulls||[],checks:old?.checks||[],eligibleFiles:tree.filter(f=>eligible(f.path,f.size)).length};if(!revision)await q(env,'INSERT INTO repo_snapshot VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET repo=excluded.repo,head_sha=excluded.head_sha,snapshot=excluded.snapshot,captured_at=excluded.captured_at',REPO,commit.sha,JSON.stringify(snapshot),snapshot.capturedAt).run();}
 const normal=selectRepositoryFiles(tree,message);const proposed=reviewPlan(tree,message,sourceAllowed);
 const planned=proposed&&(proposed.website||proposed.auditPlan||!normal.some(f=>f.exact))?proposed:null;
 const candidates=planned?.website?planned.files:planned?.files.length?planned.files:normal;const files=[],errors=[];
 for(const f of candidates){try{const blob=await githubRead('/git/blobs/'+f.sha,token);if(blob.encoding!=='base64')fail(502,'Unsupported source encoding.');const bytes=Uint8Array.from(atob(blob.content.replace(/\s/g,'')),c=>c.charCodeAt(0));if(bytes.length>200000)fail(413,'Source is too large for one lookup.');const content=clean(new TextDecoder().decode(bytes));const url='https://github.com/'+REPO+'/blob/'+commit.sha+'/'+f.path.split('/').map(encodeURIComponent).join('/');const excerpt=planned?codeExcerpt(content,message,3900,115,reviewExcerptStart(f.path,content.split('\n'),planned.website?0:(planned.auditPlan?.pass??2),message)):codeExcerpt(content,message);files.push({path:f.path,url,revision:commit.sha,...excerpt});if(!revision)await q(env,'INSERT INTO repo_documents VALUES(?,?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET sha=excluded.sha,commit_sha=excluded.commit_sha,url=excluded.url,content=excluded.content,captured_at=excluded.captured_at',f.path,f.sha,commit.sha,url,content.slice(0,7000),now()).run();}catch(e){errors.push({path:f.path,error:e.message});}}
 await q(env,'INSERT INTO activity VALUES(?,?,?,?)',crypto.randomUUID(),'code_read','Chat opened '+files.length+' repository source file(s): '+files.map(f=>f.path).join(', '),now()).run();
 return {repository:REPO,branch,revision:commit.sha,connected:true,checkedAt:now(),capabilities:{readSource:true,draftPatches:true,applyChanges:true,runTests:true,projectCommands:true,execution:'authenticated GitHub Actions queue',deploy:'requires a configured deployment workflow or provider credential'},files,errors,auditPlan:planned?.auditPlan??null,needsModuleClarification:files.length===0&&errors.length===0,directory:tree.filter(f=>sourceAllowed(f.path,f.size)).map(f=>f.path).filter(p=>!p.includes('/fixtures/')).slice(0,120)};
}


// Extra read-only repository tools for interactive reviews. Always pinned to the
// revision already verified by fetchCodeContext. Never execute code or write Git.
export const REVIEW_TOOLS=[
 {name:'ListRepositoryPaths',description:'Find relevant allowed source paths in the pinned repository tree.',parameters:{type:'object',properties:{query:{type:'string'}},required:['query'],additionalProperties:false}},
 {name:'ReadRepositoryFile',description:'Read a bounded source excerpt at an exact path and line range from the pinned revision.',parameters:{type:'object',properties:{path:{type:'string'},startLine:{type:'integer'},endLine:{type:'integer'}},required:['path'],additionalProperties:false}}
];
export async function repositoryReviewTools(env,code,token,calls){
 if(!/^[a-f0-9]{40}$/.test(code?.revision||''))fail(400,'A pinned repository revision is required.');
 const saved=await q(env,'SELECT snapshot FROM repo_snapshot WHERE id=1').first();
 const snapshot=saved?JSON.parse(saved.snapshot):null;
 let tree=snapshot?.sha===code.revision&&Array.isArray(snapshot.tree)?snapshot.tree:null;
 if(!tree){const response=await githubRead('/git/trees/'+code.revision+'?recursive=1',token);if(response.truncated||!Array.isArray(response.tree))fail(502,'Pinned directory unavailable or incomplete.');tree=response.tree.filter(f=>f.type==='blob').map(f=>({path:f.path,sha:f.sha,size:f.size||0}));}
 const allowed=tree.filter(f=>sourceAllowed(f.path,f.size)&&/^[a-f0-9]{40}$/.test(f.sha));
 const byPath=new Map(allowed.map(f=>[f.path,f]));
 const outputs=[];let reads=0,used=0;
 for(const call of (Array.isArray(calls)?calls:[]).slice(0,6)){
  const input=call.input||{};let result;
  try{
   if(call.name==='ListRepositoryPaths'){
    if(typeof input.query!=='string'||!input.query.trim()||input.query.length>200)fail(400,'Provide a short path query.');
    const query=input.query.trim().toLowerCase(),matches=allowed.filter(f=>f.path.toLowerCase().includes(query));
    const paths=(matches.length?matches:selectRepositoryFiles(allowed,query,20)).slice(0,20).map(f=>f.path);
    result={paths,limited:true,revision:code.revision};
   }else if(call.name==='ReadRepositoryFile'){
    if(++reads>4||used>=20000)fail(400,'Read budget exhausted for this review.');
    const file=byPath.get(input.path);if(!file)fail(403,'Path not available in the allowed pinned source tree.');
    const start=input.startLine??1,end=input.endLine??start+119;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<1||end<start||end-start>=120)fail(400,'Use a line range of at most 120 lines.');
    const blob=await githubRead('/git/blobs/'+file.sha,token);
    if(blob.encoding!=='base64')fail(502,'Unsupported source encoding.');
    const bytes=Uint8Array.from(atob(blob.content.replace(/\s/g,'')),c=>c.charCodeAt(0));if(bytes.length>200000)fail(413,'Source is too large.');
    const source=clean(new TextDecoder('utf-8',{fatal:true}).decode(bytes));if(source.includes('\u0000'))fail(400,'Binary source is not supported.');
    if(start>source.split('\n').length)fail(400,'Start line is outside the file.');
    const excerpt=codeExcerpt(source,'lines '+start+'-'+end,Math.min(5000,20000-used),120);
    if(!excerpt.content)fail(400,'The requested line exceeds the excerpt budget.');
    used+=excerpt.content.length;
    const url='https://github.com/'+REPO+'/blob/'+code.revision+'/'+file.path.split('/').map(encodeURIComponent).join('/');
    result={path:file.path,url,revision:code.revision,...excerpt};
    if(!code.files.some(f=>f.path===result.path&&f.startLine===result.startLine&&f.endLine===result.endLine))code.files.push(result);
   }else fail(400,'Unsupported read-only review tool.');
  }catch(e){result={error:String(e.message||'Read unavailable').slice(0,200)};}
  outputs.push({tool:call.name,result});
 }
 return outputs;
}
