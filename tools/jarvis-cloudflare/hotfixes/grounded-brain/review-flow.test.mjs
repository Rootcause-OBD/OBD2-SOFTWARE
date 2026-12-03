import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
const root=new URL('./',import.meta.url);
const read=n=>readFileSync(new URL(n,root),'utf8');
const fixtureDir=new URL('./fixtures/',root);
const fixture=Object.assign({}, ...readdirSync(fixtureDir).map(n=>JSON.parse(read('fixtures/'+n))));
const rev='329c2d4fb57b0328429a0ea52d77cd40d93ae176',later='a'.repeat(40);
const data= (v)=>Response.json(v);
const gitTree=Object.entries(fixture).map(([path,f])=>({type:'blob',path,sha:f.sha,size:Buffer.byteLength(f.content)}));
const dir=process.env.BUNDLE||'patched';
const {default:worker,digest}=await import('./'+dir+'/worker.mjs');
async function setup(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(`
 CREATE TABLE sessions(hash TEXT,expires INTEGER,email TEXT);
 CREATE TABLE chat_threads(id TEXT PRIMARY KEY,title TEXT,created_at TEXT,updated_at TEXT);
 CREATE TABLE chat_thread_messages(id TEXT,thread_id TEXT,role TEXT,content TEXT,created_at TEXT);
 CREATE TABLE tasks(title TEXT,status TEXT,priority TEXT,created_at TEXT);
 CREATE TABLE memories(title TEXT,content TEXT,created_at TEXT);
 CREATE TABLE integrations(id TEXT,secret TEXT);
 CREATE TABLE activity(id TEXT,kind TEXT,detail TEXT,created_at TEXT);
 CREATE TABLE code_jobs(id TEXT,base_sha TEXT,status TEXT,completed_at TEXT,summary TEXT,lease_until INTEGER,created_at TEXT);
 CREATE TABLE gstack_runs(id TEXT,skill TEXT,status TEXT,thread_id TEXT,updated_at TEXT);
 CREATE TABLE runner_config(id INTEGER);
 CREATE TABLE repo_snapshot(id INTEGER PRIMARY KEY,repo TEXT,head_sha TEXT,snapshot TEXT,captured_at TEXT);
 CREATE TABLE repo_documents(path TEXT PRIMARY KEY,sha TEXT,commit_sha TEXT,url TEXT,content TEXT,captured_at TEXT);
 CREATE TABLE llm_control(key TEXT PRIMARY KEY,value INTEGER);
 CREATE TABLE llm_daily(day TEXT,kind TEXT,count INTEGER,PRIMARY KEY(day,kind));
 `);
 const token='isolated-test-session';
 db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(await digest(token),Date.now()+3e5,'fixture@example.test');
 function statement(s,a=[]){return {bind:(...v)=>statement(s,v),async all(){return {results:db.prepare(s).all(...a)}},async first(){return db.prepare(s).get(...a)||null},async run(){return {meta:db.prepare(s).run(...a)}}};}
 const env={OLLAMA_API_KEY:'mock-key',DB:{prepare:statement,batch:s=>Promise.all(s.map(x=>x.run()))}};
 let head=rev,mode='normal', fallback=0, modelCalls=[];
 const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);
 env.AI={run: async (_model,input)=>{fallback++;assert.match(input.messages[0].content,/Source read for this request/);if(mode==='empty')throw Error('Fixture fallback unavailable');return {response:'Fallback review with source context.'};}};
 globalThis.fetch=async (raw,opts)=>{
  const url=new URL(raw);
  if(url.host==='ollama.com'){
   modelCalls.push(JSON.parse(opts.body));
   if(mode==='invalid')return new Response('',{status:400});
   return data({type:'message',stop_reason:'end_turn',content:mode==='empty'?[]:[{type:'text',text:'Fixture model reviewed the supplied evidence.'}]});
  }
  assert.equal(url.host,'api.github.com');
  const ref=url.pathname.split('/').at(-1);
  if(url.pathname.includes('/commits/'))return data({sha:ref==='main'?head:ref});
  if(url.pathname.includes('/git/trees/'))return data({tree:gitTree});
  if(url.pathname.includes('/git/blobs/')){
   const f=Object.values(fixture).find(x=>x.sha===ref);
   assert.ok(f,'fixture blob is present');return data({encoding:'base64',content:Buffer.from(f.content).toString('base64')});
  }
  assert.fail('Unexpected dispatch: '+url.pathname);
 };
 const api=async (path,b,authenticated=true)=>{
  const origin='https://fixture.test';const h={'origin':origin,'x-jarvis-request':'1','content-type':'application/json'};
  if(authenticated)h.cookie='__Host-jarvis='+token;
  const r=await worker.fetch(new Request(origin+path,{method:'POST',headers:h,body:JSON.stringify(b)}),env,{waitUntil(){}});
  return {status:r.status,...await r.json()};
 };
 const thread=(await api('/api/threads',{})).id;assert.ok(thread);
 return {db,api,thread,ask:(message,extra={})=>api('/api/chat',{thread,message,...extra}),setHead:r=>head=r,setMode:m=>mode=m,fallback:()=>fallback,modelCalls};
}

test('an authenticated whole-repo audit opens actual source and continues at original SHA after an acknowledgement',async t=>{
 const f=await setup(t);
 const a=await f.ask('Read-only whole-repository audit of RootCause',{execute:true});
 assert.equal(a.status,200,JSON.stringify(a));assert.equal(a.job,null);assert.match(a.reply,/Audit pass 1\/7/);
 assert.equal(a.source.revision,rev);assert.ok(a.source.files.some(x=>x.path==='README.md'));
 const ack=await f.ask('ok');assert.equal(ack.status,200);assert.equal(ack.source,null);
 f.setHead(later);
 const b=await f.ask('next audit pass',{execute:true});
 assert.equal(b.status,200,JSON.stringify(b));assert.match(b.reply,/Audit pass 2\/7/);
 assert.equal(b.source.revision,rev);assert.equal(b.job,null);
 for(const prefix of ['packages/schemas/','apps/web/','apps/mobile/','services/cloud-api/'])assert.ok(b.source.files.some(x=>x.path.startsWith(prefix)),prefix);
 const p=f.modelCalls.at(-1);assert.equal(p.thinking.type,'disabled');
 assert.match(p.system,/customer_creation/);assert.match(p.system,/label=\\\"Diagnose/);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM code_jobs').get().n,0);
});

test('read-only audit cannot queue checks even if the request says not to run tests',async t=>{
 const f=await setup(t);
 const a=await f.ask('Read-only whole-repository audit. Do not run tests.',{execute:true});
 assert.equal(a.status,200,JSON.stringify(a));assert.equal(a.job,null);assert.match(a.reply,/Audit pass 1\/7/);
});

test('continuation in a different chat cannot open source or inherit progress',async t=>{
 const f=await setup(t);
 const a=await f.ask('Read-only whole-repository audit');assert.equal(a.status,200);
 const another=(await f.api('/api/threads',{})).id;
 const b=await f.ask('next audit pass',{thread:another,execute:true});assert.equal(b.status,200);assert.match(b.reply,/no audit to continue/);assert.equal(b.source,null);assert.equal(f.modelCalls.length,1);
 const c=await f.api('/api/chat',{thread:another,message:'next audit pass'},false);assert.equal(c.status,401);
});

test('a rejected primary review uses the existing fallback without queueing work',async t=>{
 const f=await setup(t);f.setMode('invalid');
 const a=await f.ask('Read-only whole-repository audit');assert.equal(a.status,200,JSON.stringify(a));assert.match(a.reply,/Fallback review/);assert.match(a.reply,/Audit pass 1\/7/);assert.equal(a.job,null);assert.equal(f.fallback(),1);
});

test('a model failure does not advance the audit and next retries the same pass',async t=>{
 const f=await setup(t);
 const a=await f.ask('Read-only whole-repository audit');assert.match(a.reply,/Audit pass 1\/7/);
 f.setMode('empty');const b=await f.ask('next audit pass');assert.equal(b.status,200,JSON.stringify(b));assert.equal(b.modelUnavailable,true);assert.doesNotMatch(b.reply,/Audit pass 2\/7/);
 f.setMode('normal');const c=await f.ask('next audit pass');assert.match(c.reply,/Audit pass 2\/7/);
});
