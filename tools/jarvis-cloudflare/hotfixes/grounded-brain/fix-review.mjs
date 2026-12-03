export function fixReview(parts) {
 const out={...parts};
 const exact=(s,old,replacement)=>{
  if(s.split(old).length!==2)throw Error('Live source drift: '+String(old).slice(0,100));
  return s.replace(old,()=>replacement);
 };
 let e=out['evidence-routing.mjs'],c=out['coding.mjs'],w=out['worker.mjs'],m=out['model.mjs'];
 e=exact(e,`export function nextAuditRequest(history) {
 const last=[...history].reverse().find(m=>m.role==='assistant');
 const match=String(last?.content||'').match(/\\nNext audit pass: audit pass ([2-7])\\. Reply "next audit pass" to continue\\.\\s*$/);
 return match?'Read-only RootCause repository audit pass '+match[1]:null;
}`,String.raw`export const auditContinuation = query => /^(?:next audit pass|continue the audit)[.!\s]*$/i.test(String(query).trim());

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
 if(pass!==2||/\blines?\s+\d+/i.test(query))return null;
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
}`);
 c=exact(c,'bareAck,groundingQuery,isAuditRequest,nextAuditRequest,reviewPlan','auditContinuation,bareAck,groundingQuery,isAuditRequest,nextAuditRequest,reviewExcerptStart,reviewPlan');
 c=exact(c,String.raw`if(/^(?:next audit pass|continue the audit)[.!\s]*$/i.test(message.trim()))`,'if(auditContinuation(message))');
 c=exact(c,'maxChars=6500,maxLines=140)','maxChars=6500,maxLines=140,preferredStart=null)');
 c=exact(c,'Number(requested[1])-1));else{','Number(requested[1])-1));else if(Number.isInteger(preferredStart))start=preferredStart;else{');
 c=exact(c,"fetchCodeContext(env,message,token='')","fetchCodeContext(env,message,token='',{revision=null}={})");
 c=exact(c,"const branch=old?.branch||'main';const commit=await githubRead('/commits/'+encodeURIComponent(branch),token);if(!/^[a-f0-9]{40}$/.test(commit.sha))","const branch=old?.branch||'main';const commit=await githubRead('/commits/'+encodeURIComponent(revision||branch),token);if(!/^[a-f0-9]{40}$/.test(commit.sha)||(revision&&commit.sha!==revision))");
 c=exact(c,";await q(env,'INSERT INTO repo_snapshot", ";if(!revision)await q(env,'INSERT INTO repo_snapshot");
 c=exact(c,'const excerpt=planned?codeExcerpt(content,message,3900,115):codeExcerpt(content,message);',
  "const excerpt=planned?codeExcerpt(content,message,3900,115,reviewExcerptStart(f.path,content.split('\\n'),planned.auditPlan?.pass??2,message)):codeExcerpt(content,message);");
 c=exact(c,"});await q(env,'INSERT INTO repo_documents","});if(!revision)await q(env,'INSERT INTO repo_documents");
 w=exact(w,'bareAck,evidenceTerms,explicitReadOnly,relevantLocalContext','auditContinuation,bareAck,evidenceTerms,explicitReadOnly,isAuditRequest,lastAuditPass,relevantLocalContext,withoutAuditFooter');
 w=exact(w,"  const previous=await first(env,'SELECT g.id","  const continuing=!b.connection&&auditContinuation(content);\n  const auditOnly=continuing||explicitReadOnly(content)||isAuditRequest(content);\n  const previous=await first(env,'SELECT g.id");
 w=exact(w,'const requested=!b.connection&&gstackRequest','const requested=!b.connection&&!auditOnly&&!bareAck(content)&&gstackRequest');
 w=exact(w,"if(!b.connection&&/\\b(run|execute)","if(!b.connection&&!auditOnly&&/\\b(run|execute)");
 w=exact(w,"  const skill=b.skill?",`  const savedPass=continuing?lastAuditPass(history):null;
  if(continuing&&!savedPass?.next){
   const reply=savedPass?'You already reached the last planned pass. Ask me to review a specific area, or start a new whole-repository audit.':'There is no audit to continue in this chat. Ask for a read-only whole-repository audit here first.';
   await saveChatMessage(env,thread,'user',content);await saveChatMessage(env,thread,'assistant',reply);
   return json({reply,job:null,source:null});
  }
  const skill=b.skill?`);
 w=exact(w,'fetchCodeContext(env,request,await brainToken(env))','fetchCodeContext(env,request,await brainToken(env),{revision:savedPass?.revision??null})');
 w=exact(w,'   if(!code.files.length&&code.errors.length)',"   if(code.auditPlan&&!code.files.length&&!code.errors.length)fail(502,'No source files were available for this audit pass. The audit did not advance.');\n   if(!code.files.length&&code.errors.length)");
 w=exact(w,'  const execute=!bareAck(content)&&!explicitReadOnly(content)&&','  const execute=!bareAck(content)&&!auditOnly&&');
 w=exact(w,'await saveChatMessage(env,thread,\'assistant\',answer);\n   await audit','await saveChatMessage(env,thread,\'assistant\',withoutAuditFooter(answer));\n   await audit');
 w=exact(w,"let answer=typeof result.response==='string'?result.response.trim():'';","let answer=typeof result.response==='string'?withoutAuditFooter(result.response.trim()):'';");
 w=exact(w,"' file(s) opened this turn; other files remain unverified.'+(a.next","' file(s) opened this turn; other files remain unverified.\\nAudit revision: '+code.revision+'.'+(a.next");

 w=exact(w,"  await saveChatMessage(env,thread,'user',content);let result;","  const modelHistory=code&&!execute?history.slice(-4).map(m=>({role:m.role,content:m.content.slice(0,700)})):history.map(m=>({role:m.role,content:m.content.slice(0,1600)}));\n  await saveChatMessage(env,thread,'user',content);let result;");
 w=exact(w,"content:system},...history.map(m=>({role:m.role,content:m.content.slice(0,1600)})),{role:'user',content}],max_tokens:execute","content:system},...modelHistory,{role:'user',content}],max_tokens:execute");
 m=exact(m," const payload=ollamaInput"," const recoverReview=readOnlyReview&&mayFallback;\n const payload=ollamaInput");
 m=exact(m,"||(direct&&(err.transportFailure||err.providerStatus===400))","||((direct||recoverReview)&&(err.transportFailure||err.providerStatus===400))");
 m=exact(m,"if(!direct||error.code!=='OUTPUT_LENGTH')throw error;","if((!direct&&!recoverReview)||error.code!=='OUTPUT_LENGTH')throw error;");
 m=exact(m,"if(direct){try{return await useFallback();}","if(direct||recoverReview){try{return await useFallback();}");
 out['model.mjs']=m;
 // Preserve the original retry path for older chats whose first pass predated revision tracking.
 out['evidence-routing.mjs']=e;out['coding.mjs']=c;out['worker.mjs']=w;
 return out;
}
