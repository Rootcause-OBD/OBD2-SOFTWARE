import test from 'node:test';
import assert from 'node:assert/strict';
import {createMission,transition} from '../missions-v1.mjs';
import {advanceMission,resultEvent} from '../mission-coordinator.mjs';

const scope={owner:'synthetic-owner',workspace:'synthetic-001'};
const baseSha='a'.repeat(40), evidence='sha256:'+'b'.repeat(64), lease='synthetic-lease-0001';
function fixture(steps=[{kind:'patch',task:'Draft'},{kind:'test',task:'Test'},{kind:'review',task:'Review'}]){
 let state=createMission({id:'synthetic-mission',scope,objective:'RootCause release',baseSha,steps},0);
 let starts=0,stops=0,report=null;
 const store={async get(id,sc){assert.equal(id,state.id);assert.deepEqual(sc,scope);return state;},
 async apply(id,sc,event,now){state=transition(state,event,sc,now);return state;}};
 const executor={async start(){starts++;},async lookup(){return report;},async stop(){stops++;}};
 const tick=(now=1)=>advanceMission({store,executor,id:state.id,scope,now,lease,leaseMs:1000});
 const finish=(opts={})=>{report={status:'finished',key:state.active.key,lease:state.active.lease,
 baseSha,kind:state.steps[state.cursor].kind,evidence,isolated:true,noExternalEffects:true,
 outcome:'passed',checks:[{name:'trusted check',exitCode:0}],...opts};};
 return {store,executor,tick,finish,get state(){return state;},get starts(){return starts;},get stops(){return stops;}};
}
test('durable claim and restart do not duplicate dispatch',async()=>{const f=fixture();await f.tick();await f.tick(2);assert.equal(f.starts,1);assert.equal(f.state.status,'running');});
test('ambiguous start is not retried',async()=>{const f=fixture();f.executor.start=async()=>{throw Error('lost reply')};await assert.rejects(f.tick(),/lost reply/);await f.tick(2);assert.equal(f.state.status,'running');await f.tick(1002);assert.equal(f.state.status,'blocked');});
test('patch, test and independent review use one candidate',async()=>{const f=fixture();await f.tick();f.finish({checkpoint:'candidate-1'});await f.tick(2);assert.equal(f.state.steps[0].evidence,evidence);await f.tick(3);f.finish({inputCheckpoint:'candidate-1'});await f.tick(4);await f.tick(5);f.finish({inputCheckpoint:'candidate-1',independentReview:true});await f.tick(6);assert.equal(f.state.status,'completed');});
test('wrong candidate cannot pass test',async()=>{const f=fixture();await f.tick();f.finish({checkpoint:'candidate-1'});await f.tick(2);await f.tick(3);f.finish({inputCheckpoint:'candidate-2'});await assert.rejects(f.tick(4),/same candidate/);assert.equal(f.state.status,'running');});
test('missing independent review cannot pass',async()=>{const f=fixture();await f.tick();f.finish({checkpoint:'candidate-1'});await f.tick(2);await f.tick(3);f.finish({inputCheckpoint:'candidate-1'});await f.tick(4);await f.tick(5);f.finish({inputCheckpoint:'candidate-1'});await assert.rejects(f.tick(6),/Independent review/);});
test('unisolated or mismatched evidence rejected',async()=>{const f=fixture();await f.tick();f.finish({checkpoint:'candidate-1',isolated:false});await assert.rejects(f.tick(2),/isolation/);f.finish({checkpoint:'candidate-1',baseSha:'c'.repeat(40)});await assert.rejects(f.tick(2),/does not match/);});
test('cancel survives expiry and verified reconciliation',async()=>{const f=fixture();await f.tick();await f.store.apply(f.state.id,scope,{type:'cancel'},2);await assert.rejects(f.store.apply(f.state.id,scope,{type:'pause'},3),/downgraded/);await f.tick(4);assert.equal(f.stops,1);await f.tick(1002);assert.equal(f.state.status,'blocked');f.finish({status:'stopped',outcome:'stopped'});await f.tick(1003);assert.equal(f.state.status,'cancelled');});
test('expired slice remains blocked without authoritative stop',async()=>{const f=fixture();await f.tick();await f.tick(1002);const revision=f.state.revision;await f.tick(1003);assert.equal(f.state.revision,revision);assert.equal(f.starts,1);});
test('passed patch requires candidate reference',async()=>{const f=fixture();await f.tick();f.finish();await assert.rejects(f.tick(2),/candidate reference/);});
test('failed patch cannot overwrite checkpoint',async()=>{const f=fixture();await f.tick();f.finish({outcome:'failed',checkpoint:'unverified',retrySafe:true});await f.tick(2);assert.equal(f.state.checkpoint,null);assert.equal(f.state.status,'queued');});

test('test-only mission uses pinned base candidate',async()=>{const f=fixture([{kind:'test',task:'Test base'}]);await f.tick();f.finish({inputCheckpoint:'base:'+baseSha});await f.tick(2);assert.equal(f.state.status,'completed');});
test('owner can cancel an already expired active slice',async()=>{const f=fixture();await f.tick();await f.tick(1002);await f.store.apply(f.state.id,scope,{type:'cancel'},1003);await f.tick(1004);assert.equal(f.stops,1);f.finish({status:'stopped',outcome:'stopped'});await f.tick(1005);assert.equal(f.state.status,'cancelled');});
test('expired finished slice requires proof executor stopped',async()=>{const f=fixture();await f.tick();await f.tick(1002);f.finish({checkpoint:'candidate-1'});await f.tick(1003);assert.equal(f.state.status,'blocked');f.finish({checkpoint:'candidate-1',executorStopped:true});await f.tick(1004);assert.equal(f.state.status,'paused');assert.equal(f.state.checkpoint,null);});
