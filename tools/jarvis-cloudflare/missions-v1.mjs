// Persistent mission state machine. The host must authenticate owner and scope, verify runner evidence, and isolate executors. No live provider calls or privileged publishing are performed here.
import {CUSTOMER_PILOT,recordPilotEvidence} from './customer-pilot.mjs';
const KINDS=["inspect","plan","patch","test","review"];
export function createMission({id,scope,objective,steps,baseSha=null,hours=12,maxSlices=24,maxRepairs=2},now){
 if(!/^[a-z0-9-]{8,80}$/.test(id)||!scope||typeof scope.owner!=="string"||!scope.owner||typeof scope.workspace!=="string"||!scope.workspace||typeof objective!=="string"||!objective.trim()||objective.length>2000)throw Error("Invalid mission identity or objective");
 if(baseSha!==null&&!/^[a-f0-9]{40}$/.test(baseSha))throw Error("Invalid pinned base revision");
 if(!Number.isInteger(hours)||hours<1||hours>24||!Number.isInteger(maxSlices)||maxSlices<1||maxSlices>48||!Number.isInteger(maxRepairs)||maxRepairs<0||maxRepairs>3)throw Error("Invalid mission budget");
 if(!Array.isArray(steps)||steps.length<1||steps.length>12||steps.some(s=>!s||!KINDS.includes(s.kind)||typeof s.task!=="string"||!s.task.trim()||s.task.length>500))throw Error("Invalid mission steps");
 if(steps.some(s=>s.kind==="patch")&&(!steps.some(s=>s.kind==="test")||!steps.some(s=>s.kind==="review")||steps.findLastIndex(s=>s.kind==="patch")>steps.findLastIndex(s=>s.kind==="test")||steps.findLastIndex(s=>s.kind==="test")>steps.findLastIndex(s=>s.kind==="review")))throw Error("Candidate edits require later test and review");
 return {id,scope:{owner:scope.owner,workspace:scope.workspace},objective,baseSha,stopIntent:null,steps:steps.map(s=>({kind:s.kind,task:s.task,status:"pending",attempts:0})),createdAt:now,deadline:now+hours*3600000,maxSlices,maxRepairs,slices:0,repairs:0,cursor:0,revision:0,status:"queued",active:null,checkpoint:null,history:[]};
}
export function transition(state,event,scope,now){
 if(!state||!scope||state.scope.owner!==scope.owner||state.scope.workspace!==scope.workspace)throw Error("Mission scope mismatch");
 if(!event||typeof event.type!=="string")throw Error("Invalid event");
 const s=JSON.parse(JSON.stringify(state)),step=s.steps[s.cursor];
 const save=(status,reason)=>{s.status=status;s.revision++;s.history.push({at:now,event:event.type,status,reason});return s;};
 if(["completed","cancelled","expired"].includes(s.status))throw Error("Mission is terminal");
 if(s.preset===CUSTOMER_PILOT){
  if(event.type==="record_evidence")return recordPilotEvidence(s,event,now);
  if(event.type==="tick")return s;
  if(event.type!=="cancel")throw Error("Pilot is tracking-only");
 }
 if(event.type==="cancel"){
  if(s.active){s.stopIntent="cancel";return s.status==="blocked"?save("blocked","Cancellation requires verified reconciliation"):save("cancel_requested","Stop further work; active executor must acknowledge");}
  return save("cancelled","Owner cancelled");
 }
 if(event.type==="pause"){
  if(s.stopIntent==="cancel"||s.status==="cancel_requested")throw Error("Cancellation cannot be downgraded");
  if(s.active){s.stopIntent="pause";return s.status==="blocked"?save("blocked","Pause requires verified reconciliation"):save("pause_requested","Stop new slices after active executor acknowledges");}
  return save("paused","Owner paused");
 }
 if(event.type==="resume"){
  if(s.status!=="paused"||s.active)throw Error("Mission cannot resume until active or ambiguous work is resolved");
  if(now>=s.deadline||s.slices>=s.maxSlices)return save("expired","Budget exhausted");
  s.stopIntent=null;return save("queued","Owner resumed");
 }
 if(event.type==="tick"){
  if(s.active){
   if(now>=s.active.until)return s.status==="blocked"?s:save("blocked","Lease expired; verify executor stopped before reconciliation");
   return s;
  }
  if(["paused","blocked","pause_requested","cancel_requested"].includes(s.status))return s;
  if(now>=s.deadline||s.slices>=s.maxSlices)return save("expired","Budget exhausted");
  return s;
 }
 if(event.type==="claim"){
  if(s.status!=="queued"||s.active||!step)throw Error("Mission not claimable");
  if(now>=s.deadline||s.slices>=s.maxSlices)return save("expired","Budget exhausted");
  if(typeof event.lease!=="string"||event.lease.length<16||!Number.isInteger(event.leaseMs)||event.leaseMs<1000||event.leaseMs>35*60000)throw Error("Invalid slice lease");
  s.slices++;step.attempts++;step.status="running";
  s.active={key:s.id+":"+s.cursor+":"+step.attempts,lease:event.lease,until:Math.min(now+event.leaseMs,s.deadline)};
  return save("running","Bounded isolated slice claimed");
 }
 if(event.type==="result"){
  if(!s.active||event.key!==s.active.key||event.lease!==s.active.lease||now>=s.active.until||s.status==="blocked")throw Error("Stale or unverified slice");
  if(!["passed","failed","needs_input","stopped"].includes(event.outcome)||event.verified!==true)throw Error("Verified runner result required");
  if(event.outcome==="passed"&&(!Array.isArray(event.checks)||!event.checks.length||event.checks.some(c=>!c||c.exitCode!==0)))throw Error("Passing checks required");
  if(event.checkpoint!=null&&(typeof event.checkpoint!=="string"||!/^[a-zA-Z0-9:_-]{1,160}$/.test(event.checkpoint)))throw Error("Invalid opaque checkpoint reference");
  const prior=s.status;s.active=null;
  if(event.evidence!==undefined){if(typeof event.evidence!=="string"||!/^sha256:[a-f0-9]{64}$/.test(event.evidence))throw Error("Invalid verified evidence digest");step.evidence=event.evidence;}
  if(event.checkpoint)s.checkpoint=event.checkpoint;
  if(prior==="cancel_requested"){step.status="cancelled";return save("cancelled","Executor acknowledged stop");}
  if(event.outcome==="passed"){
   step.status="completed";s.cursor++;
   if(s.cursor===s.steps.length)return save("completed","All bounded stages passed; candidate requires release review");
   return save(prior==="pause_requested"?"paused":"queued","Verified stage complete");
  }
  step.status="pending";
  if(prior==="pause_requested"||event.outcome==="needs_input"||event.outcome==="stopped")return save("paused","Owner input or pause required");
  if(event.retrySafe===true&&event.noExternalEffects===true&&s.repairs<s.maxRepairs&&s.slices<s.maxSlices&&now<s.deadline){s.repairs++;return save("queued","Bounded retry of isolated failed stage");}
  return save("blocked","Failure needs reconciliation or owner input");
 }
 if(event.type==="reconcile"){
  if(s.status!=="blocked"||event.executorStopped!==true||event.noExternalEffects!==true)throw Error("Verified reconciliation required");
  s.active=null;if(s.stopIntent==="cancel"){step.status="cancelled";return save("cancelled","Executor stopped; cancellation reconciled");}step.status="pending";return save("paused","Executor stopped; owner may resume");
 }
 throw Error("Unknown mission event");
}
export function d1Store(db){
 return {async init(){await db.prepare("CREATE TABLE IF NOT EXISTS jarvis_missions_v1 (id TEXT PRIMARY KEY, owner TEXT NOT NULL, workspace TEXT NOT NULL, revision INTEGER NOT NULL, state TEXT NOT NULL)").run();},async insert(state){await db.prepare("INSERT INTO jarvis_missions_v1 (id,owner,workspace,revision,state) VALUES (?,?,?,?,?)").bind(state.id,state.scope.owner,state.scope.workspace,state.revision,JSON.stringify(state)).run();return state;},async get(id,scope){const row=await db.prepare("SELECT state FROM jarvis_missions_v1 WHERE id=? AND owner=? AND workspace=?").bind(id,scope.owner,scope.workspace).first();return row?JSON.parse(row.state):null;},async apply(id,scope,event,now){const old=await this.get(id,scope);if(!old)throw Error("Mission unavailable");const next=transition(old,event,scope,now);if(next.revision===old.revision)return old;const result=await db.prepare("UPDATE jarvis_missions_v1 SET revision=?,state=? WHERE id=? AND owner=? AND workspace=? AND revision=?").bind(next.revision,JSON.stringify(next),id,scope.owner,scope.workspace,old.revision).run();if(result.meta.changes!==1)throw Error("Mission changed; reload before retry");return next;}};
}
