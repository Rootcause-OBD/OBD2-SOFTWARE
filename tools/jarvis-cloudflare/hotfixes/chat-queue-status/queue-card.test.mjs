import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {fixQueueCard} from './fix-queue-card.mjs';
const name='gstack-service.mjs';
const parts={[name]:readFileSync(process.env.WORKER_SERVICE||'live-service.mjs','utf8')};
const source=(process.env.BASELINE?parts:fixQueueCard(parts))[name];
const line=source.split('\n').find(l=>l.startsWith('export async function gstackRuns('));
assert.ok(line,'expected logged status function');
const {gstackRuns}=await import('data:text/javascript,'+encodeURIComponent("const q=(env,sql,...args)=>env.DB.prepare(sql).bind(...args);\n"+line));
function fixture(t,card='queued',job='running',report='',summary=''){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec("CREATE TABLE code_jobs(id TEXT PRIMARY KEY,status TEXT,summary TEXT); CREATE TABLE gstack_runs(id TEXT PRIMARY KEY,thread_id TEXT,skill TEXT,status TEXT,report TEXT,messages TEXT,updated_at TEXT);");
 const add=db.prepare('INSERT INTO gstack_runs VALUES(?,?,?,?,?,?,?)');
 add.run('task','original','autoplan',card,report,JSON.stringify([{role:'system',plan:[{step:'read',status:'done'}]}]),'2026-12-03T03:58:53Z');
 add.run('private','other','gstack','queued','','[]','2026-12-03T03:58:54Z');
 if(job)db.prepare('INSERT INTO code_jobs VALUES(?,?,?)').run('task',job,summary);
 const env={DB:{prepare:sql=>({bind:(...a)=>({all:async()=>({results:db.prepare(sql).all(...a)})})})}};
 return {db,read:()=>gstackRuns(env,'original'),env};
}
test('same status query reflects claim and completion while preserving the plan',async t=>{
 const f=fixture(t,'queued','queued');
 assert.equal((await f.read())[0].status,'queued');
 f.db.exec("UPDATE code_jobs SET status='running'");
 let [r]=await f.read();assert.equal(r.status,'running');assert.deepEqual(r.plan,[{step:'read',status:'done'}]);assert.equal(r.report,'');
 f.db.exec("UPDATE code_jobs SET status='needs_input'; UPDATE gstack_runs SET report='Pick a scope'");
 [r]=await f.read();assert.equal(r.status,'needs_input');assert.equal(r.report,'Pick a scope');
});
test('a cancelled job does not stay queued in chat',async t=>{
 const f=fixture(t,'queued','cancelled','','Cancelled by owner before execution.');
 const [r]=await f.read();assert.equal(r.status,'cancelled');assert.equal(r.report,'Cancelled by owner before execution.');
});
test('failed job reflects the real status but preserves saved workflow output',async t=>{
 const [r]=await fixture(t,'running','failed','Detailed report','Fallback').read();
 assert.equal(r.status,'failed');assert.equal(r.report,'Detailed report');
});
test('old orphaned records retain their own status, and other threads remain excluded',async t=>{
 const f=fixture(t,'needs_input',null);
 const r=await f.read();assert.equal(r.length,1);assert.equal(r[0].status,'needs_input');assert.equal(r[0].id,'task');
 assert.deepEqual(await gstackRuns(f.env,'new'),[]);
});
