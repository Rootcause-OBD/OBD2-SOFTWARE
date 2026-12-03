function patchGroundedBrain(parts){
 const exact=(s,b,a)=>{const i=s.indexOf(b);if(i<0||s.indexOf(b,i+b.length)>=0)throw Error('Expected one live source anchor: '+b.slice(0,95));return s.slice(0,i)+a+s.slice(i+b.length);};
 let c=parts["coding.mjs"],k=parts["knowledge.mjs"],w=parts["worker.mjs"];
 c=exact(c,"import {projectPath} from './project-path.mjs';","import {projectPath} from './project-path.mjs';\nimport {bareAck,groundingQuery,isAuditRequest,nextAuditRequest,reviewPlan} from './evidence-routing.mjs';");
 c=exact(c," if(codingIntent(message))return message;"," if(bareAck(message))return null;\n if(/^(?:next audit pass|continue the audit)[.!\\s]*$/i.test(message.trim()))return nextAuditRequest(history);\n if(codingIntent(message)||isAuditRequest(message)||groundingQuery(message))return message;");
 c=exact(c,"export function codeExcerpt(content,message){","export function codeExcerpt(content,message,maxChars=6500,maxLines=140){");
 c=exact(c,"start+140,requested","start+maxLines,requested");
 c=exact(c,"used+line.length>6500","used+line.length>maxChars");
 c=exact(c," const candidates=selectRepositoryFiles(tree,message);const files=[],errors=[];",
  " const normal=selectRepositoryFiles(tree,message);const proposed=reviewPlan(tree,message,sourceAllowed);\n const planned=proposed&&(proposed.auditPlan||!normal.some(f=>f.exact))?proposed:null;\n const candidates=planned?.files.length?planned.files:normal;const files=[],errors=[];");
 c=exact(c,"const excerpt=codeExcerpt(content,message);","const excerpt=planned?codeExcerpt(content,message,3900,115):codeExcerpt(content,message);");
 c=exact(c,"files,errors,needsModuleClarification:","files,errors,auditPlan:planned?.auditPlan??null,needsModuleClarification:");
 k=exact(k,"const folders=","import {noteEvidence} from './evidence-routing.mjs';\nconst folders=");
 k=exact(k,"const notes=await listKnowledge(env.KNOWLEDGE_DB,q,curatedOnly,limit);","const notes=await listKnowledge(env.KNOWLEDGE_DB,q,curatedOnly,Math.max(12,limit));");
 k=exact(k,"const item={id:n.id,title:n.title,excerpt:n.body.slice(0,850),sources:n.sources.slice(0,3).map(s=>s.slice(0,300)),curated:n.curated};if(JSON.stringify([...refs,item]).length<=4400)refs.push(item);","const item=noteEvidence(n);if(item&&refs.length<limit&&JSON.stringify([...refs,item]).length<=4400)refs.push(item);");
 w=exact(w,"import {codingRequest,fetchCodeContext} from './coding.mjs';","import {codingRequest,fetchCodeContext} from './coding.mjs';\nimport {bareAck,evidenceTerms,explicitReadOnly,relevantLocalContext} from './evidence-routing.mjs';");
 w=exact(w,"  const [history,tasks,memories]=await Promise.all([threadMessages(env,thread,10),rows(env,\"SELECT title,status,priority FROM tasks WHERE status!='done' LIMIT 30\"),rows(env,'SELECT title,content FROM memories ORDER BY created_at DESC LIMIT 10')]);",
  "  const [history,openTasks]=await Promise.all([threadMessages(env,thread,10),rows(env,\"SELECT title,status,priority FROM tasks WHERE status!='done' ORDER BY created_at DESC LIMIT 30\")]);");
 w=exact(w,"const request=b.connection?null:(codingRequest(content,history)||(b.execute===true?content:null));",
  "const request=b.connection||bareAck(content)?null:(codingRequest(content,history)||(b.execute===true?content:null));\n  const topic=request||content,terms=b.connection?[]:evidenceTerms(topic);\n  const memoryRows=terms.length?await rows(env,'SELECT title,content FROM memories WHERE '+terms.map(()=>\"lower(coalesce(title,'')||' '||coalesce(content,'')) LIKE ?\").join(' OR ')+' ORDER BY created_at DESC LIMIT 30',...terms.map(t=>'%'+t+'%')):[];\n  const memories=relevantLocalContext(memoryRows,topic);\n  const tasks=/\\b(backlog|open tasks|to.do list|priorities|what should we do next)\\b/i.test(content)?openTasks.slice(0,8):relevantLocalContext(openTasks,topic,8);");
 w=exact(w,"const evidence=await repositoryContext(env,content);","const evidence=b.connection||bareAck(content)?{text:'Not consulted for this turn.'}:code?.files.length?{text:'Live pinned source is supplied above; no saved excerpts were mixed into this review.'}:await repositoryContext(env,topic);");
 w=exact(w,"const execute=!!code?.files.length&&","const execute=!bareAck(content)&&!explicitReadOnly(content)&&!code?.auditPlan&&!/^\\s*(?:please\\s+)?(?:review|audit|compare|explain|summari[sz]e|inspect)\\b/i.test(content)&&!!code?.files.length&&");
 w=exact(w,"  if(!b.connection)system+=await knowledgeContext(env,request||content,{curatedOnly:execute,limit:3});",
  "  if(!b.connection&&!bareAck(content))system+=await knowledgeContext(env,topic,{curatedOnly:execute,limit:3});\n  if(code?.auditPlan)system+='\\nThis is a read-only repository audit. Work through the current pass now without asking for a component. Start with findings supported by exact opened lines; mark everything else unread or unverified. The pass map describes planned areas, not completed coverage. Never claim whole-repository verification, tool execution, or an unseen file. The server adds the next-pass instruction.';");
 w=exact(w,"max_tokens:execute?6000:code?3200:2400","max_tokens:execute?6000:code?.auditPlan?4200:code?3500:2400");
 w=exact(w,"await saveChatMessage(env,thread,'assistant',answer);await audit(env,'chat','AI reply generated'",
  "if(code?.auditPlan){const a=code.auditPlan;answer+='\\n\\nAudit pass '+a.pass+'/'+a.total+': '+a.label+'. '+code.files.length+' file(s) opened this turn; other files remain unverified.'+(a.next?'\\nNext audit pass: audit pass '+a.next+'. Reply \"next audit pass\" to continue.':'\\nThis was the last planned area, not proof every file was reviewed.');}await saveChatMessage(env,thread,'assistant',answer);await audit(env,'chat','AI reply generated'");
 let b=parts["brain.mjs"];
 b=exact(b,"import {requestPlan} from './brain-planning.mjs';","import {requestPlan} from './brain-planning.mjs';\nimport {evidenceTerms} from './evidence-routing.mjs';");
 b=exact(b,"const words=[...new Set(String(message).toLowerCase().match(/[a-z0-9]{3,}/g)||[])].slice(0,20);","const words=evidenceTerms(message);");
 b=exact(b,"(d.content.toLowerCase().includes(w)?1:0),0)-priorities(d.path)/100})).sort((a,b)=>b.score-a.score)","(d.content.toLowerCase().includes(w)?2:0),0)})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||priorities(a.d.path)-priorities(b.d.path)||a.d.path.localeCompare(b.d.path))");
 return {"coding.mjs":c,"knowledge.mjs":k,"worker.mjs":w,"brain.mjs":b};
}
export {patchGroundedBrain};
