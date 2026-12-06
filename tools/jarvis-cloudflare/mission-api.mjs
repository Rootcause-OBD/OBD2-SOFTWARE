// Owner-facing mission API. The worker routes delegate here only after they have
// authenticated the owner session. The mission scope (owner + workspace) is
// derived server-side and injected — it is never read from the request body —
// and this layer exposes only owner-safe controls (create, list, get, and the
// pause/resume/cancel lifecycle). The executor-facing coordinator
// (mission-coordinator.mjs) is deliberately NOT routed from here: no unattended
// execution is activated, and the engine's own scope check is defence in depth,
// not the authorization boundary (the owner session is).
import {createMission, d1Store} from './missions-v1.mjs';
import {CUSTOMER_PILOT,pilotId,pilotSteps,pilotSummary} from './customer-pilot.mjs';

// RootCause's single mission workspace. Never workspace 002.
export const MISSION_WORKSPACE = 'rootcause';
const CONTROLS = new Set(['pause', 'resume', 'cancel']);
const bad = (status, message) => { throw Object.assign(new Error(message), {status}); };

// The owner-safe projection of a mission. It omits the active slice's lease key
// (the executor capability), so the control API can never leak it or be used to
// forge a runner result.
function view(m) {
  return {
    id: m.id, objective: m.objective, status: m.status, baseSha: m.baseSha,
    steps: m.steps.map(s => ({kind: s.kind, task: s.task, status: s.status, attempts: s.attempts, ...(s.evidence ? {evidence: s.evidence} : {})})),
    cursor: m.cursor, slices: m.slices, maxSlices: m.maxSlices, repairs: m.repairs, maxRepairs: m.maxRepairs,
    createdAt: m.createdAt, deadline: m.deadline, revision: m.revision,
    active: m.active ? {until: m.active.until} : null,
    checkpoint: m.checkpoint, history: m.history,
    ...(m.preset===CUSTOMER_PILOT?{preset:m.preset,pilot:pilotSummary(m)}:{}),
  };
}

// The owner's scope for every mission call, built from the authenticated session
// by the caller. This module never trusts owner or workspace from request input.
export function missionScope(ownerEmail) {
  if (typeof ownerEmail !== 'string' || !ownerEmail) bad(401, 'Sign in to manage missions.');
  return {owner: ownerEmail, workspace: MISSION_WORKSPACE};
}

export async function listMissions(env, scope) {
  const store = d1Store(env.DB);
  await store.init();
  const result = await env.DB.prepare('SELECT state FROM jarvis_missions_v1 WHERE owner=? AND workspace=?').bind(scope.owner, scope.workspace).all();
  const missions = (result.results || []).map(r => JSON.parse(r.state))
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map(view);
  return {missions};
}

export async function getMission(env, scope, id) {
  const store = d1Store(env.DB);
  await store.init();
  const state = await store.get(id, scope);
  if (!state) bad(404, 'Mission not found.');
  return view(state);
}

export async function openCustomerPilot(env,scope,now,{create=false}={}){
  const store=d1Store(env.DB);
  await store.init();
  const id=await pilotId(scope);
  const saved=await store.get(id,scope);
  if(saved||!create)return saved;
  const state={...createMission({id,scope,objective:'First paying customer',steps:pilotSteps()},now),
    preset:CUSTOMER_PILOT,status:'tracking',deadline:null,maxSlices:0,maxRepairs:0,pilotEvidence:{}};
  try{return await store.insert(state);}
  catch(error){
    // Double clicks and concurrent chats should converge on the same record.
    const concurrent=await store.get(id,scope);
    if(concurrent)return concurrent;
    throw error;
  }
}

export async function customerPilotTurn(env,scope,now,intent){
  const state=await openCustomerPilot(env,scope,now,{create:intent.action==='start'});
  if(!state||intent.action!=='record_evidence')return state;
  return controlMissionState(env,scope,state.id,'record_evidence',now,{...intent,expectedRevision:state.revision});
}

export async function createMissionRoute(env, scope, input, now) {
  if (!input || typeof input !== 'object') bad(400, 'Provide mission details.');
  if(input.preset===CUSTOMER_PILOT)return view(await openCustomerPilot(env,scope,now,{create:true}));
  if(input.preset!==undefined)bad(400,'Unknown mission preset.');
  const store = d1Store(env.DB);
  await store.init();
  const id = crypto.randomUUID();
  let state;
  try {
    // Scope is injected from the session; objective, steps and budgets come from
    // the owner's request and are validated by the engine. Any owner/workspace in
    // the body is ignored.
    state = createMission({
      id, scope, objective: input.objective, steps: input.steps, baseSha: input.baseSha ?? null,
      ...(input.hours !== undefined ? {hours: input.hours} : {}),
      ...(input.maxSlices !== undefined ? {maxSlices: input.maxSlices} : {}),
      ...(input.maxRepairs !== undefined ? {maxRepairs: input.maxRepairs} : {}),
    }, now);
  } catch (e) { bad(400, e.message); }
  await store.insert(state);
  return view(state);
}

export async function controlMission(env,scope,id,action,now,input={}) {
  return view(await controlMissionState(env,scope,id,action,now,input));
}
async function controlMissionState(env, scope, id, action, now, input={}) {
  if (!CONTROLS.has(action)&&action!=='record_evidence') bad(400, 'Unknown mission action.');
  const store = d1Store(env.DB);
  await store.init();
  try {
    return await store.apply(id, scope, {type:action,
      ...(action==='record_evidence'?{stage:input.stage,status:input.status,note:input.note,expectedRevision:input.expectedRevision}:{})}, now);
  } catch (e) {
    // Map engine errors to client statuses: a missing mission is 404, every other
    // refusal (terminal, not resumable, revision race) is a conflict.
    bad(/unavailable/i.test(e.message)?404:/^Invalid pilot|^Keep evidence|^Add a short/.test(e.message)?400:409,e.message);
  }
}
