import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import app,{digest} from './patched/worker.mjs';
import {ASSETS} from './patched/assets.mjs';
import {chatWorkLink} from './patched/chat-work.mjs';
const require=createRequire(import.meta.url);
const rev='a'.repeat(40), token='isolated-session-not-production';
const R='https://github.com/fadedyouth987/OBD2-SOFTWARE';
async function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(`
 CREATE TABLE sessions(hash TEXT,expires INTEGER,email TEXT);
 CREATE TABLE chat_threads(id TEXT PRIMARY KEY,title TEXT,created_at TEXT,updated_at TEXT);
 CREATE TABLE chat_thread_messages(id TEXT,thread_id TEXT,role TEXT,content TEXT,created_at TEXT);
 CREATE TABLE activity(id TEXT,kind TEXT,detail TEXT,created_at TEXT);
 CREATE TABLE messages(id TEXT,role TEXT,content TEXT,created_at TEXT);
 CREATE TABLE integrations(id TEXT,secret TEXT);
 CREATE TABLE code_jobs(id TEXT PRIMARY KEY,title TEXT,kind TEXT,profile TEXT,base_sha TEXT,edits TEXT, status TEXT DEFAULT 'queued', created_at TEXT,completed_at TEXT,summary TEXT,lease_until INTEGER,run_id TEXT,pr_url TEXT,commit_sha TEXT,checks TEXT);
 CREATE TABLE upgrade_proposals(id TEXT PRIMARY KEY,title TEXT,payload TEXT,status TEXT,created_at TEXT);
 CREATE TABLE upgrade_control(id INTEGER,mode TEXT,paused INTEGER);
 INSERT INTO upgrade_control VALUES(1,'autonomous',0);
 CREATE TABLE gstack_runs(id TEXT PRIMARY KEY,skill TEXT, status TEXT,thread_id TEXT,updated_at TEXT,report TEXT,messages TEXT,files TEXT);
 CREATE TABLE runner_config(id INTEGER,enabled INTEGER,last_seen TEXT);
 INSERT INTO runner_config VALUES(1,1,NULL);
 `+readFileSync(new URL('./migration.sql',import.meta.url),'utf8'));
 db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(await digest(token),Date.now()+60e5,'fixture@example.test');
 function statement(s,a=[]){return {bind:(...v)=>statement(s,v),async all(){return {results:db.prepare(s).all(...a)}},async first(){return db.prepare(s).get(...a)||null},async run(){return {meta:db.prepare(s).run(...a)}}};}
 const env={OLLAMA_API_KEY:'mock-key',DB:{prepare:statement,async batch(ss){db.exec('BEGIN');try{const r=[];for(const s of ss)r.push(await s.run());db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}}};
 const old=globalThis.fetch; t.after(()=>globalThis.fetch=old);
 globalThis.fetch=async (u,...a)=>String(u).startsWith('https://api.github.com/repos/fadedyouth987/OBD2-SOFTWARE/commits/')?Response.json({sha:rev}):old(u,...a);
 async function req(path,body,auth=true,origin='https://fixture.test'){
  const headers=new Headers({'content-type':'application/json','origin':origin,'x-jarvis-request':'1'});
  if(auth)headers.set('cookie','__Host-jarvis='+token);
  return app.fetch(new Request(origin+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)}),env,{waitUntil(){}});
 }
 const f=async(path,body,auth)=>{const r=await req(path,body,auth);return {status:r.status,value:await r.json()}};
 const a=(await f('/api/threads',{})).value.id,b=(await f('/api/threads',{})).value.id;
 const work=thread=>'/api/chat/work?thread='+thread;
 const seed=async(thread)=>{
  const proposal=crypto.randomUUID(),time=new Date().toISOString(),title='Proposed doc update';
  const payload={title,profile:'docs',base_sha:rev,edits:[{path:'docs/notes.md',find:'before',replace:'after'}]};
  db.prepare("INSERT INTO upgrade_proposals VALUES (?,?,?,?,?)").run(proposal,title,JSON.stringify(payload),'pending',time);
  await chatWorkLink(env,thread,proposal,time).run();return proposal;
 };
 return {db,req,f,a,b,work,seed};
}

test('existing chat check queues once, reports status and verified links only in its originating chat',async t=>{
 const x=await fixture(t);
 const r=await x.f('/api/chat',{thread:x.a,message:'Run web tests'});
 assert.equal(r.status,200,JSON.stringify(r));const id=r.value.job.id;assert.match(r.value.reply,/this chat/);
 assert.deepEqual((await x.f(x.work(x.b))).value,[]);
 assert.equal((await x.f(x.work(x.a),undefined,false)).status,401);
 assert.equal((await x.f(x.work('new'))).value.length,0);
 const queued=(await x.f(x.work(x.a))).value[0];assert.equal(queued.id,id);assert.equal(queued.status,'queued');
 x.db.prepare('UPDATE code_jobs SET status=?,summary=?,checks=?,run_id=?,pr_url=? WHERE id=?').run('passed','Verified web check',JSON.stringify([{name:'web tests',exit_code:0}]),'123','javascript:bad',id);
 const passed=(await x.f(x.work(x.a))).value[0];assert.equal(passed.status,'passed');assert.equal(passed.checks[0].status,'Passed');assert.equal(passed.runUrl,R+'/actions/runs/123');assert.equal(passed.prUrl,null);
 assert.equal(x.db.prepare('SELECT count(*) AS n FROM code_jobs').get().n,1);
});

test('a proposal can be inspected then approved using the old endpoint and retains the same item',async t=>{
 const x=await fixture(t),id=await x.seed(x.a);
 const pending=(await x.f(x.work(x.a))).value[0];assert.equal(pending.status,'pending');assert.equal(pending.edits[0].replace,'after');
 const r=await x.f('/api/upgrade/decision',{id,action:'approve',confirm:true});assert.equal(r.status,200,JSON.stringify(r));
 const [approved]=(await x.f(x.work(x.a))).value;assert.equal(approved.id,id);assert.equal(approved.status,'queued');assert.equal(approved.edits,null);
 assert.equal((await x.f('/api/upgrade/decision',{id,action:'approve',confirm:true})).status,409);
 assert.deepEqual((await x.f(x.work(x.b))).value,[]);
});

test('mobile JARVIS chat renders exact approval, stays in place and updates to verified result',async t=>{
 const x=await fixture(t),id=await x.seed(x.a);
 const neutral={tasks:[],memories:[],skills:[],approvals:[],activity:[],integrations:[],threads:[],owner:'Fixture',runner:{jobs:[]},brain:{},ai:true,gstack:{runs:[]},upgrade:{paused:0}};
 const s=createServer(async(req,res)=>{
  const origin='http://127.0.0.1:'+s.address().port,u=new URL(req.url,origin);
  let r;
  try{
   if(u.pathname==='/api/session')r=Response.json({authenticated:true,setup:false});
   else if(u.pathname==='/api/state')r=Response.json({...neutral,threads:[{id:x.a,title:'Coding chat',updated_at:new Date().toISOString()},{id:x.b,title:'Other chat',updated_at:new Date().toISOString()}],messages:[{role:'user',content:'Update the docs',created_at:new Date().toISOString()}],chatWork:(await x.f(x.work(u.searchParams.get('thread')))).value});
   else if(u.pathname.startsWith('/api/')){const buf=[];for await(const c of req)buf.push(c);r=await x.req(u.pathname+u.search,buf.length?JSON.parse(Buffer.concat(buf)):undefined,true,origin);}
   else {const a=ASSETS[u.pathname]||ASSETS['/index.html'];r=new Response(a.body,{headers:{'content-type':a.type}});}
  }catch(e){r=Response.json({error:String(e)},{status:500});}
  res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
 });
 const {chromium}=require('playwright');
 await new Promise(ok=>s.listen(0,'127.0.0.1',ok));t.after(()=>s.close());
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,deviceScaleFactor:2,hasTouch:true});
 const base='http://127.0.0.1:'+s.address().port;
 page.on('dialog',d=>d.accept());
 await page.goto(base+'/chat?thread='+x.a,{waitUntil:'domcontentloaded'});
 const work=page.locator('#chat-work');
 await work.getByText('Approval needed',{exact:true}).waitFor();
 await work.getByText('Review exact edits').click();
 await work.getByText('REPLACE:',{exact:false}).waitFor({state:'visible'});
 await work.getByRole('button',{name:'Approve & queue'}).click();
 await work.getByText('Queued',{exact:true}).waitFor();
 x.db.prepare('UPDATE code_jobs SET status=?,summary=?,checks=?,run_id=?,pr_url=?,commit_sha=? WHERE id=?').run('published','Change published for review.',JSON.stringify([{name:'Docs lint',exit_code:0}]),'123',R+'/pull/99',rev,id);
 await work.getByText('Published for review',{exact:true}).waitFor({timeout:12000});
 assert.equal(await work.getByRole('link',{name:'Review pull request'}).getAttribute('href'),R+'/pull/99');
 await work.getByText('Check results').click();await work.getByText('Docs lint · Passed').waitFor();
 assert.ok(page.url().includes(x.a));
 await page.goto(base+'/chat?thread='+x.b);await page.locator('#chat-work').waitFor({state:'attached'});assert.equal(await page.getByRole('link',{name:'Review pull request'}).count(),0);
});
