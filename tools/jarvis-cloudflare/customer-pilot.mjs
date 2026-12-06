// Owner-operated SaaS outcome tracker. No credentials, provider writes or executor.
export const CUSTOMER_PILOT = 'first-paying-customer';
export const PILOT_STAGES = Object.freeze([
  Object.freeze({key:'demo', task:'Demonstrate a complete job', next:'Run one representative job with test data, then check it works on the customer’s setup.'}),
  Object.freeze({key:'signup', task:'Sign up a new customer', next:'Create a fresh test account and confirm it can sign in and reach the intended workspace.'}),
  Object.freeze({key:'payment', task:'Verify first payment and its event', next:'Run a test-mode purchase. Check that the price, payment event and customer mapping are correct.'}),
  Object.freeze({key:'access', task:'Verify the purchased plan unlocks', next:'Check access from the customer’s fresh session against the purchased plan.'}),
  Object.freeze({key:'renewal', task:'Verify renewal and cancellation', next:'Exercise renewal and cancellation in test mode and confirm access changes as promised.'}),
]);
const statuses = new Set(['unverified','blocked','owner_observed']);
export async function pilotId(scope) {
  const input=new TextEncoder().encode(JSON.stringify([CUSTOMER_PILOT,scope.owner,scope.workspace]));
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',input));
  return 'pilot-'+Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('');
}
export function pilotSteps() {
  return PILOT_STAGES.map(stage=>({kind:'inspect',task:stage.task}));
}
export function pilotSummary(state) {
  const evidence=state.pilotEvidence??{};
  const steps=PILOT_STAGES.map(stage=>({...stage,...(evidence[stage.key]??{status:'unverified'})}));
  // Walk in dependency order. Test-mode/owner observations are not live proof.
  const next=steps.find(step=>step.status!=='owner_observed');
  return {steps,next:next?{key:next.key,status:next.status,text:next.next,note:next.note||null}:null,reviewRequired:true};
}
export function validatePilotNote(event) {
  const note=typeof event.note==='string'?event.note.trim():'';
  if(note.length>240||(/(?:sk_(?:live|test)_|gh[pousr]_|github_pat_|https?:|@)/i).test(note))throw Error('Keep evidence notes to 240 characters and omit links, customer details and secrets');
  if(event.status!=='unverified'&&!note)throw Error('Add a short non-sensitive note describing what you observed');
  return note;
}
export function recordPilotEvidence(old,event,now) {
  if(old.status!=='tracking')throw Error('This pilot is not open for evidence');
  if(event.expectedRevision!==old.revision)throw Error('Mission changed; reload before retry');
  if(!PILOT_STAGES.some(stage=>stage.key===event.stage)||!statuses.has(event.status))throw Error('Invalid pilot stage or evidence status');
  const note=validatePilotNote(event);
  const detail={status:event.status,note,recordedAt:now,source:'owner_report'};
  return {...old,pilotEvidence:{...old.pilotEvidence,[event.stage]:detail},revision:old.revision+1,
    history:[...old.history,{at:now,event:'record_evidence',status:'tracking',reason:event.stage+': '+event.status}].slice(-50)};
}
export function customerPilotIntent(message,{businessName=''}={}) {
  const raw=String(message??'').trim();
  const text=raw.replace(/\s+/g,' ').replace(/[.!?]+$/,'').replace(/’/g,"'");
  const target='(?:our |my |the |a |its )?first (?:paying )?(?:customer|workshop)';
  const polite='(?:(?:can|could|would) you |please )*';
  const named=businessName?String(businessName).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'):'';
  const getReady='get (?:us|me'+(named?'|'+named:'')+') ready for';
  if(new RegExp('^'+polite+'(?:'+getReady+'|help (?:us|me) (?:get|prepare for)|prepare for|start (?:the )?(?:checklist|pilot) for) '+target+'$','i').test(text))return {action:'start'};
  if(new RegExp('^'+polite+'(?:'+target+' (?:status|progress)|(?:show |check )?(?:the )?status (?:of|for|on) '+target+"|(?:what's|what is) next for "+target+'|how close (?:are we|am I) to '+target+')$','i').test(text))return {action:'status'};
  const record=raw.match(/^record first (?:paying )?customer (demo|signup|payment|access|renewal) (blocked|observed|unverified)\s*:\s*([^\r\n]*)$/i);
  if(record)return {action:'record_evidence',stage:record[1].toLowerCase(),status:record[2].toLowerCase()==='observed'?'owner_observed':record[2].toLowerCase(),note:record[3]};
  return null;
}
export function pilotReply(state) {
  if(!state)return 'There is no first-customer checklist yet. Say “Get us ready for our first paying customer” to start one.';
  const p=pilotSummary(state);
  if(state.status==='cancelled')return 'This first-customer checklist was cancelled. Its evidence is still available in Missions; nothing was re-opened.';
  const labels={unverified:'unverified',blocked:'blocked',owner_observed:'owner reported'};
  const blockers=p.steps.filter(stage=>stage.status==='blocked'&&stage.note);
  const blockedText=blockers.length?'\n\nRecorded blockers (owner-reported):\n'+blockers.map(stage=>'- '+stage.task+': '+stage.note).join('\n'):'';
  return 'First paying customer checklist (saved in Missions):\n'+p.steps.map(stage=>'- '+stage.task+': '+labels[stage.status]).join('\n')+
    '\n\n'+(p.next?'Next: '+p.next.text+(p.next.note&&p.next.status!=='blocked'?'\nOwner’s evidence note: '+p.next.note:''):'All stages have owner observations. Verify the test evidence before calling this ready.')+
    blockedText+'\n\nOwner updates use “Record first customer payment blocked: brief note” (stages: demo, signup, payment, access, renewal; status: blocked, observed, unverified). Keep notes non-sensitive. This does not take payment, contact customers, or change production.';
}
