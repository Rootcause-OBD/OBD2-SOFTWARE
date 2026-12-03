import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
const {default:worker,digest}=await import('./'+(process.env.BUNDLE||'patched')+'/worker.mjs');
const a='a'.repeat(40),g='b'.repeat(40),key='synthetic-session';
async function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(`
  CREATE TABLE sessions(hash TEXT,expires INTEGER);
  CREATE TABLE chat_threads(id TEXT PRIMARY KEY,title TEXT,created_at TEXT,updated_at TEXT);
  CREATE TABLE chat_thread_messages(id TEXT,thread_id TEXT,role TEXT,content TEXT,created_at TEXT);
  CREATE TABLE integrations(id TEXT,secret TEXT);
  CREATE TABLE activity(id TEXT,kind TEXT,detail TEXT,created_at TEXT);
  CREATE TABLE upgrade_control(id INTEGER,mode TEXT,paused INTEGER);
  INSERT INTO upgrade_control VALUES(1,'autonomous',0);
  CREATE TABLE runner_config(id INTEGER,enabled INTEGER,last_seen TEXT);
  INSERT INTO runner_config VALUES(1,1,NULL);
  CREATE TABLE code_jobs(id TEXT PRIMARY KEY,title TEXT,kind TEXT,profile TEXT,base_sha TEXT,edits TEXT, status TEXT DEFAULT 'queued',created_at TEXT,completed_at TEXT,summary TEXT,lease_until INTEGER);
  CREATE TABLE gstack_runs(id TEXT PRIMARY KEY,skill TEXT,thread_id TEXT,status TEXT,updated_at TEXT);
 `);
 db.prepare('INSERT INTO sessions VALUES (?,?)').run(await digest(key),Date.now()+600000);
 const statement=(sql,params=[])=>({bind:(...args)=>statement(sql,args),async run(){return {meta:db.prepare(sql).run(...params)}},async first(){return db.prepare(sql).get(...params)||null}});
 const env={DB:{prepare:statement,async batch(ss){db.exec('BEGIN');try{const r=[];for(const s of ss)r.push(await s.run());db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}}};
 const h={'origin':'https://fixture.test','x-jarvis-request':'1','content-type':'application/json',cookie:'__Host-jarvis='+key};
 const api=async(path,body)=>{const r=await worker.fetch(new Request('https://fixture.test'+path,{method:'POST',headers:h,body:JSON.stringify(body)}),env,{waitUntil(){}});return {status:r.status,...await r.json()}};
 const thread=(await api('/api/threads',{})).id, other=(await api('/api/threads',{})).id;assert.ok(thread&&other);
 let time=0;
 const seed=(skill,status,base,threadId=thread)=>{const id=crypto.randomUUID(),t=new Date(++time*1000).toISOString();db.prepare('INSERT INTO code_jobs (id,title,kind,profile,base_sha,edits,status,created_at,lease_until) VALUES(?,?,?,?,?,?,?,?,?)').run(id,skill,'gstack','gstack',base,'[]',status,t,Date.now()+60e3);db.prepare('INSERT INTO gstack_runs VALUES(?,?,?,?,?)').run(id,skill,threadId,status,t);return id};
 const ask=(message,opts={})=>api('/api/chat',{thread,message,skill:'gstack',...opts});
 const job=id=>db.prepare('SELECT * FROM code_jobs WHERE id=?').get(id);
 const count=()=>db.prepare('SELECT count(*) AS n FROM code_jobs').get().n;
 return {thread,other,seed,ask,job,count};
}
test('screenshot wording resumes the exact autoplan checkpoint despite sticky gstack and a newer gstack question',async t=>{
 const f=await fixture(t),id=f.seed('autoplan','needs_input',a);f.seed('gstack','needs_input',g);
 const r=await f.ask('Continue autoplan');assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.gstack.skill,'autoplan');assert.match(r.reply,/Resuming saved workflow \/autoplan/);
 const j=f.job(r.job.id);assert.equal(j.base_sha,a);assert.equal(JSON.parse(j.edits)[0].resume,id);assert.equal(f.count(),3);
});
test('no saved checkpoint in this chat means nothing is queued, even with a selected skill',async t=>{
 const f=await fixture(t);f.seed('autoplan','needs_input',a,f.other);f.seed('gstack','needs_input',g);
 const r=await f.ask('Continue autoplan');assert.equal(r.status,200);assert.equal(r.job,null);assert.match(r.reply,/no \/autoplan checkpoint/i);assert.equal(f.count(),2);
});
test('does not start a second workflow while a different one is already running',async t=>{
 const f=await fixture(t);f.seed('gstack','running',g);f.seed('autoplan','needs_input',a);
 const r=await f.ask('Continue autoplan');assert.equal(r.status,200);assert.equal(r.job,null);assert.match(r.reply,/still running/);assert.equal(f.count(),2);
});
test('a newer completed autoplan prevents accidentally resuming an obsolete checkpoint',async t=>{
 const f=await fixture(t);f.seed('autoplan','needs_input',a);f.seed('autoplan','passed',g);f.seed('gstack','needs_input',g);
 const r=await f.ask('Resume /autoplan.');assert.equal(r.status,200);assert.equal(r.job,null);assert.equal(f.count(),3);
});
test('an explicit answer reaches the named saved workflow and keeps its pinned revision',async t=>{
 const f=await fixture(t),id=f.seed('autoplan','needs_input',a);f.seed('gstack','needs_input',g);
 const r=await f.ask('Please resume /autoplan: focus on Android');assert.equal(r.status,200,JSON.stringify(r));
 const j=f.job(r.job.id);assert.equal(j.base_sha,a);const p=JSON.parse(j.edits)[0];assert.equal(p.resume,id);assert.equal(p.message,'focus on Android');
});
