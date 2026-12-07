// RootCause read-only review routing. Only paths already in the pinned tree are selected.
const PASSES = [
  ['Repository map and initial product risks', ['docs/status.md','docs/PLAN.md','README.md','apps/web/src/lib/scan.ts','apps/mobile/src/obd/scan.ts','services/cloud-api/app/api/v1/diagnose.py','apps/edge-daemon/src/main.rs'], ['apps/web/src/','apps/mobile/','services/cloud-api/app/','apps/edge-daemon/src/']],
  ['Subscriptions: web, Android and billing', ['packages/schemas/plan_features.json','apps/web/src/app/(app)/workshop/billing/page.tsx','apps/mobile/src/plan/access.ts','apps/mobile/app/dongle/scan.tsx','services/cloud-api/app/api/v1/billing.py','services/cloud-api/app/services/billing.py','services/cloud-api/app/api/v1/auth.py'], ['apps/web/','apps/mobile/','services/cloud-api/']],
  ['Web application', ['apps/web/src/context/auth.tsx','apps/web/src/lib/entitlements.ts','apps/web/src/lib/api.ts','apps/web/src/app/(app)/workshop/page.tsx'], ['apps/web/src/app/','apps/web/tests/']],
  ['Android application', ['apps/mobile/app/index.tsx','apps/mobile/app/dongle/live.tsx','apps/mobile/src/state.tsx','apps/mobile/src/plan/access.ts','apps/mobile/src/web/policy.ts'], ['apps/mobile/app/','apps/mobile/tests/']],
  ['Cloud API and diagnostic AI', ['services/cloud-api/app/api/v1/diagnose.py','services/cloud-api/app/api/v1/jobs.py','services/cloud-api/app/services/ai_diagnostic_agent.py','services/cloud-api/app/services/llm.py','services/cloud-api/tests/test_ai_quota.py'], ['services/cloud-api/app/','services/ai-worker/']],
  ['Desktop daemon and adapters', ['apps/edge-daemon/Cargo.toml','apps/edge-daemon/src/main.rs','apps/edge-daemon/src/auth/lease.rs','apps/j2534-bridge/src/main.rs'], ['apps/edge-daemon/','apps/j2534-bridge/','apps/bridge/']],
  ['Shared contracts, CI and JARVIS', ['packages/schemas/plan_features.json','packages/core/src/diag.ts','tools/jarvis-cloudflare/README.md','tools/jarvis-cloudflare/worker.mjs','.github/workflows/jarvis-code-runner.yml','infra/docker-compose.yml'], ['packages/schemas/','.github/workflows/','infra/']],
];
const billing = /\b(?:subscription[s]?|billing|pricing|tier[s]?|entitlement[s]?|checkout|stripe)\b/i;
const audit = /\b(?:whole|entire|full|all)\s+(?:(?:the|rootcause|software|source)\s+){0,3}(?:repo(?:sitory)?|codebase)\b|\b(?:whole[- ]repo(?:sitory)?|repository-wide)\b|\baudit\s+(?:the\s+)?entire\s+rootcause\b/i;
export function broadCodeReview(query) {
 const text=String(query??'').trim().replace(/\s+/g,' ');
 // Generic owner requests have no filename or module to score. Do not turn
 // targeted reviews, definitions, or ordinary chat into a repository audit.
 const natural=text.replace(/^(?:(?:hey jarvis[, ]+|please[, ]+|(?:can|could|would) you\s+))*/i,'');
 if(/^(?:review|audit|inspect|check|look through|go through)\s+(?:(?:the|all|our|my|entire|full|whole|rootcause(?:'s)?)\s+)*(?:code(?:base)?|source(?: code)?|repo(?:sitory)?|software|project|everything)(?:\s+(?:for (?:bugs?|issues?|gaps?|problems?|regressions?|unfinished work)|and (?:find|flag|identify|report|look for) .+))?[.!?]*$/i.test(natural))return true;
 if(/^(?:(?:can|could|would) you )?(?:please )?(?:debug+|troubleshoot) (?:the |our |my )?(?:entire|whole|full) (?:RootCause )?(?:app|application|repo(?:sitory)?|codebase)[.!?]*$/i.test(text))return true;
 const request=text.match(/^(?:(?:hey jarvis[, ]+|please\b[, ]*|(?:can|could|would) you\b\s*)*)(?:(?:(?:do|run|start)\s+(?:a\s+)?(?:code|repo(?:sitory)?)\s+review(?:\s+(?:of|on)\s+(?:the\s+)?(?:rootcause|(?:the )?(?:code|codebase|repo(?:sitory)?)))?)|(?:(?:review|audit|inspect|look through|go through)\s+(?:the\s+|our\s+|my\s+)?(?:(?:rootcause(?:'s)?\s+)?(?:source(?: code)?|code(?:base)?|repo(?:sitory)?)|rootcause)))([\s\S]*)$/i);
 if(!request)return false;
 const tail=request[1].trim();
 return /^[.!?]*$/.test(tail)||/^(?:[,.:;-]?\s*)?(?:(?:and\s+)?(?:please\s+)?(?:find|flag|identify|look for|check for|see (?:if|what)|tell me|report|list)\b|for\s+(?:bugs?|issues?|problems?|gaps?|missing|unfinished|incomplete)\b)/i.test(tail);
}
// A broad website debug request starts with diagnosis, not edits or workflow dispatch.
export function websiteReview(query) {
 const text=String(query??'').trim().replace(/\s+/g,' ');
 return /^(?:(?:hey jarvis[, ]+|please[, ]+|(?:can|could|would) you +))*(?:debug+|audit|review|troubleshoot|check)\s+(?:(?:the|my|our|entire|whole|full|rootcause(?:'s)?)\s+)*(?:web\s*(?:site|app)|site|frontend)(?:\s+for\s+(?:bugs?|issues?|problems?|regressions?))?[.!?]*$/i.test(text);
}
const WEBSITE_ANCHORS=[
 'apps/web/src/app/page.tsx',
 'apps/web/src/context/auth.tsx',
 'apps/web/src/app/signup/page.tsx',
 'apps/web/src/app/(app)/workshop/billing/page.tsx',
 'apps/web/src/app/(app)/jobs/new/page.tsx',
 'apps/web/src/lib/api.ts',
 'apps/web/e2e/session-flow.spec.ts',
];
export const isAuditRequest = query => audit.test(String(query))||broadCodeReview(query)||websiteReview(query);

export function reviewNeedsEvidence(answer,files) {
 if(!answer?.trim()||!files.length)return true;
 // A path mentioned as a suggestion is not evidence. Never hand the trail back.
 const asksForScope=/\b(?:which|what)\s+(?:specific\s+)?(?:file|module|component|path|area)\b|\b(?:specify|provide|select|choose|tell me|point me (?:at|to))\b[^.?!\n]{0,55}\b(?:file|module|component|path|area)\b|\bno source files were (?:actually )?opened\b/i.test(answer);
 if(asksForScope||/\b(?:your|the) (?:two |recent |previous |earlier )+(?:gstack|workflow|review|runner) runs\b|https?:\/\/github\.com\/[^\s]+\/actions\/runs\/\d+/i.test(answer))return true;
 // Linked citations must match the exact opened Git revision and lines.
 let linked=0;
 for(const [,link,first,last] of answer.matchAll(/(https:\/\/github\.com\/[^\s<>]+?\/blob\/[^\s<>]+?)#L(\d+)(?:-L?(\d+))?/gi)){
  const start=Number(first),end=last===undefined?start:Number(last);
  let url;
  try{url=decodeURI(link);}catch{return true;}
  if(!files.some(f=>{
   if(!f.url||!f.revision||!f.url.includes('/blob/'+f.revision+'/'))return false;
   try{return decodeURI(f.url)===url&&start>=f.startLine&&end>=start&&end<=f.endLine;}catch{return false;}
  }))return true;
  linked++;
 }
 // Validate every file-and-line claim, not merely one good citation next to a made-up one.
 const refs=answer.matchAll(/(^|[\s`(\[])((?:[A-Za-z0-9_@.%()\[\]-]+\/)*(?:[A-Za-z0-9_@.%()\[\]-]+)\.[A-Za-z0-9]+)[`]?\s*(?:[:#]L?\s*|[·,]?\s*lines?\s+)(\d+)(?:\s*[–-]\s*L?(\d+))?/gim);
 let valid=linked;
 for(const [, ,path,first,last] of refs){
  const start=Number(first),end=last===undefined?start:Number(last);
  if(!files.some(f=>f.path===path&&start>=f.startLine&&end>=start&&end<=f.endLine))return true;
  valid++;
 }
 return valid===0;
}
export const workflowStatusQuestion=q=>/\b(?:status|why|where|still|which|what happened|show|check|using)\b/i.test(q)&&/\b(?:runner|queue(?:d)?|workflow|autoplan|ubuntu|job)\b/i.test(q);
export const asksForCachedProjectEvidence=q=>/\b(?:rootcause|repo(?:sitory)?|release|checkout|diagnostic|workshop|coverage|roadmap|entitlement|launch|stripe|vehicle|billing|android|subscriptions?)\b/i.test(q);
export function reviewEvidenceFallback(files) {
 const marker=/\bTODO\b|\bFIXME\b|\bnot (?:yet )?(?:verified|implemented|supported)\b|\b(?:still |remain[s]? )?(?:unverified|unfinished|unimplemented)\b|\breal[- ]car confirmation open\b/i;
 const flags=[];
 for(const file of files){
  const line=file.content?.split('\n').find(l=>marker.test(l));
  const matched=line?.match(/^(\d+):\s*(.+)$/);
  if(matched)flags.push('- '+file.path+':'+matched[1]+' — '+matched[2].slice(0,200));
 }
 return 'I opened the files, but I can’t confirm any findings from this pass yet.'+(flags.length?'\n\nSource markers to verify (not confirmed defects):\n'+flags.slice(0,4).join('\n'):'\n\nNo explicit unfinished-work marker was found in the opened excerpts. This is not a clean bill of health.')+'\n\nNo job was queued. This pass did not advance; say “retry the audit” to check the same files again.';
}
export const explicitReadOnly = query => /\bread[- ]only\b|\b(?:don['’]t|do not|no)\s+(?:edit|modify|change)(?:\s+(?:any|the|my|repo|source|code|files|production|workspace)|\b)/i.test(String(query));
export const groundingQuery = query => /\b(?:how|why|which|where|does|compare|what)\b/i.test(query)&&billing.test(query);
export const bareAck = query => /^(?:ok(?:ay)?|thanks|thank you|yep|yeah|yes)[.!\s]*$/i.test(String(query).trim());

const naturalContinuation=/^(?:next audit pass|continue (?:the |this )?(?:repo(?:sitory)? |code )?(?:audit|review)|(?:do|run|start|continue|go to) (?:the )?next (?:audit |review )?pass|next pass)(?: please)?[.!?]*$/i;
const trimAuditLead=text=>String(text??'').trim().replace(/\s+/g,' ').replace(/^(?:(?:yes|yeah|yep)[, ]+)?(?:(?:can|could|would) you )?(?:please )?/i,'');
export const auditContinuation = query => naturalContinuation.test(trimAuditLead(query));

export function wantsChatPatch(query) {
 const text=String(query??'').trim().replace(/\s+/g,' ').replace(/^(?:please )?(?:(?:can|could|would) you )?(?:please )?/i,'');
 if(explicitReadOnly(text)||isAuditRequest(text)||/^(?:review|audit|explain|inspect|compare|summari[sz]e)\b/i.test(text))return false;
 return /^(?:fix|repair|implement|apply|change|update|add|remove|delete|refactor|build|create)\b/i.test(text) ||
        /^(?:prepare|draft|save) (?:me )?(?:(?:an?|the|this|that|exact|pending) )*(?:patch|code change|proposal)\b/i.test(text);
}
export const holdChatPatch = text => /\b(?:proposal|draft|for (?:your|my|owner) review|(?:don['’]t|do not|never) (?:publish|push|merge|deploy)|without (?:publishing|pushing|merging|deploying))\b/i.test(text);

export function auditFollowup(query,history=[]) {
 const text=String(query??'').trim().replace(/\s+/g,' ');
 if(auditContinuation(text))return {action:'continue'};
 if(/^(?:(?:where|what) (?:are (?:we|you)|is it) up to (?:with|on) (?:the |this )?(?:audit|(?:code )?review)|(?:audit|code review) (?:status|progress)|(?:what|which) (?:audit |review )?pass (?:are we on|is next|comes next)|what (?:have (?:you|we) (?:reviewed|checked)|was (?:reviewed|checked)) so far)[.!?]*$/i.test(text))return {action:'status'};
 const numbered=text.match(/^(?:(?:yes|yeah|yep)[, ]+)?(?:please )?(?:go (?:to|ahead with)|do|run|start|continue) (?:the )?(?:audit |review )?pass (one|two|three|four|five|six|seven|[1-7])(?: please)?[.!?]*$/i);
 const passNumber=value=>/^\d$/.test(value)?Number(value):['one','two','three','four','five','six','seven'].indexOf(value.toLowerCase())+1;
 if(numbered)return {action:'continue',number:passNumber(numbered[1])};
 const passOnly=text.match(/^(?:audit |review )?pass (one|two|three|four|five|six|seven|[1-7])(?: please)?[.!?]*$/i);
 if(passOnly)return {action:'continue',number:passNumber(passOnly[1])};
 if(/^(?:please )?(?:retry|redo|repeat) (?:this pass|the (?:current )?(?:audit|review|pass))(?: please)?[.!?]*$/i.test(text))return {action:'continue'};
 if(!/^(?:yes(?: please)?|yep|yeah|sure|okay|ok|go ahead|keep going|carry on|please continue|continue|run it|do it|yes[, ]+(?:run|do) it)[.!?]*$/i.test(text))return null;
 const prior=history.at(-1);
 // Previous text can disambiguate read-only assent, never authorise writes.
 if(prior?.role!=='assistant')return null;
 const reply=String(prior.content??'').slice(-2400);
 const offer=reply.match(/(?:proposed\s+(?:(?:next|second)\s+)?(?:audit\s+)?pass|next audit pass: audit pass)\s*([1-7]|one|two|three|four|five|six|seven)?\b/i);
 if(!offer&&!/\b(?:audit|review) pass\b[\s\S]*(?:shall I (?:run|continue)|want me to (?:run|continue)|reply[\s\S]{0,50}continue)/i.test(reply))return null;
 if(/\b(?:merge|deploy|publish|apply)\b[^.\n?]{0,80}\?/i.test(reply))return null;
 return {action:'context-continue',number:offer?.[1]?passNumber(offer[1]):null};
}
export function auditPassName(pass){return PASSES[pass-1]?.[0]??null;}

export function lastAuditPass(history) {
 for(const m of [...history].reverse()){
  if(m.role!=='assistant')continue;
  const footer=String(m.content||'').match(/\n\nAudit pass ([1-7])\/7: [^\n]+\. \d+ file\(s\) opened this turn; other files remain unverified\.\n(?:Audit revision: ([a-f0-9]{40})\.\n)?(?:Next audit pass: audit pass ([2-7])\. Reply "next audit pass" to continue\.|This was the last planned area, not proof every file was reviewed\.)\s*$/);
  if(!footer)continue;
  return {next:footer[3]?Number(footer[3]):null,revision:footer[2]||null};
 }
 return null;
}
export function nextAuditRequest(history) {
 const saved=lastAuditPass(history);
 return saved?.next?'Read-only RootCause repository audit pass '+saved.next:null;
}
// On a numbered subscription pass, start near the logic under review, not imports
// or unrelated comments that happen to contain the words "audit" and "pass".
export function reviewExcerptStart(path,lines,pass,query) {
 if(/\blines?\s+\d+/i.test(query))return null;
 if(pass===1){
  const pattern={
   'apps/web/src/lib/scan.ts':/export async function scanModule/,
   'apps/mobile/src/obd/scan.ts':/export async function scanCodes/,
   'services/cloud-api/app/api/v1/diagnose.py':/def run_with_quota/,
  }[path];
  const found=pattern?lines.findIndex(line=>pattern.test(line)):-1;
  return found<0?0:Math.max(0,found-5);
 }
 if(pass!==2)return null;
 if(path==='packages/schemas/plan_features.json')return 0;
 const anchors={
  'apps/web/src/app/(app)/workshop/billing/page.tsx':/portal|checkout/i,
  'apps/mobile/src/plan/access.ts':/ai[_A-Za-z]*diagnos|function access/i,
  'apps/mobile/app/dongle/scan.tsx':/label="Diagnose"/,
  'services/cloud-api/app/api/v1/billing.py':/customer_creation|Session\.create/,
  'services/cloud-api/app/services/billing.py':/def charge_ai_quota/,
  'services/cloud-api/app/api/v1/auth.py':/ai_diagnoses_used|def me\(/,
 };
 const anchor=anchors[path];
 if(!anchor)return null;
 let i=lines.findIndex(l=>anchor.test(l));
 if(path==='apps/web/src/app/(app)/workshop/billing/page.tsx'){
  const start=lines.findIndex(l=>/await api\..*(?:checkout|portal)/i.test(l));
  if(start>=0)i=start;
 }
 return i<0?null:Math.max(0,i-12);
}
export function withoutAuditFooter(text){
 const i=text.indexOf('\n\nAudit pass ');
 if(i>=0)return text.slice(0,i).trimEnd();
 return text;
}
export function reviewPlan(tree,query,allowed,{auditPass=null}={}) {
 if(websiteReview(query)){
  const web=tree.filter(f=>/^apps\/web\/(?:src\/(?:app|context|lib)|e2e)\//.test(f.path)&&!/(^|\/)(?:fixtures|node_modules|vendor)(\/|$)/i.test(f.path)&&allowed(f.path,f.size));
  const byPath=new Map(web.map(f=>[f.path,f]));
  const files=WEBSITE_ANCHORS.map(path=>byPath.get(path)).filter(Boolean);
  if(files.length<4)for(const prefix of ['apps/web/src/app/','apps/web/src/context/','apps/web/e2e/']){
   const file=web.filter(f=>f.path.startsWith(prefix)&&!files.includes(f)).sort((a,b)=>a.path.localeCompare(b.path))[0];
   if(file)files.push(file);
  }
  return {files,website:true,auditPlan:null};
 }
 const full=Number.isInteger(auditPass)||isAuditRequest(query);
 const readBilling=billing.test(query)&&/\b(audit|review|compare|explain|how|why|what|which|where|does)\b/i.test(query)&&!(/\b(implement|fix|apply|delete)\b/i.test(query)&&!explicitReadOnly(query));
 if(!full&&!readBilling)return null;
 const index=Number.isInteger(auditPass)?auditPass-1:full?0:1;
 if(index<0||index>=PASSES.length)return null;
 const [label,anchors,prefixes]=PASSES[index];
 const available=tree.filter(f=>allowed(f.path,f.size)&&!/(^|\/)(node_modules|vendor|fixtures|\.git)(\/|$)|^tools\/gstack\//i.test(f.path));
 const byPath=new Map(available.map(f=>[f.path,f]));
 const pickedFiles=anchors.map(path=>byPath.get(path)).filter(Boolean);
 if(index!==1&&pickedFiles.length<4)for(const prefix of prefixes){
   const f=available.filter(x=>x.path.startsWith(prefix)&&!pickedFiles.includes(x)).sort((a,b)=>a.path.localeCompare(b.path))[0];
   if(f)pickedFiles.push(f);
 }
 const files=pickedFiles.slice(0,7);
 const auditPlan=full?{pass:index+1,total:PASSES.length,label,areas:PASSES.map(([name],i)=>({pass:i+1,name})),eligiblePaths:available.length,next:index+1<PASSES.length?index+2:null}:null;
 return {files,auditPlan};
}
const NOISE=new Set('the and for with this that from what how please rootcause jarvis you are about task tasks file files review audit repo repository entire software whole please with have can want current status'.split(' '));
const EVIDENCE_ALIASES={
 subscriptions:['billing','entitlement','stripe'],subscription:['billing','entitlement','stripe'],
 tiers:['billing','plan'],tier:['billing','plan'],checkout:['billing','stripe'],
 android:['mobile'],mobile:['android'],daemon:['edge-daemon'],diagnoses:['diagnosis'],
};
export function evidenceTerms(q) {
 const words=[...new Set(String(q||'').toLowerCase().match(/[a-z0-9_-]{3,}/g)||[])].filter(w=>!NOISE.has(w)).slice(0,8);
 return [...new Set([...words,...words.flatMap(w=>EVIDENCE_ALIASES[w]||[])])].slice(0,12);
}
export function relevantLocalContext(rows, query, limit=6) {
 const terms=evidenceTerms(query);
 if(!terms.length)return [];
 return rows.map((row,index)=>{const t=String(row.title||'').toLowerCase(),body=String(row.content||'').toLowerCase();
   return {row,index,score:terms.reduce((n,w)=>n+(t.includes(w)?6:0)+(body.includes(w)?2:0),0)};})
   .filter(x=>x.score>=4).sort((a,b)=>b.score-a.score||a.index-b.index)
   .slice(0,limit).map(x=>({...x.row,content:typeof x.row.content==='string'?x.row.content.slice(0,650):undefined}));
}
export function noteEvidence(n) {
 if(!n?.body||/not been fetched|not (?:yet )?verified|no page content|domain catalogue reference|link[- ]only/i.test(n.body))return null;
 return {id:n.id,title:n.title,excerpt:n.body.slice(0,850),recordedOn:n.reviewedOn||null,
  provenance:n.curated?'Library summary, not primary evidence':'Owner note, not independently verified',
  sources:n.sources.slice(0,3).map(s=>s.slice(0,300))};
}
