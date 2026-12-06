import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {REPO, syncRepository, runBrain, repositoryContext, brainState, indexCheckDelay, nextIndexCheck} from '../brain.mjs';

const head = 'a'.repeat(40);
const paths = count => Array.from({length:count},(_,i)=>({
  path:'src/file-'+String(i).padStart(4,'0')+'.ts',
  sha:(i+100).toString(16).padStart(40,'0'),size:40,type:'blob'
}));
const urlPrefix = 'https://api.github.com/repos/'+REPO;
function fixture(t, files){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`
    CREATE TABLE repo_snapshot(id INTEGER PRIMARY KEY, repo, head_sha, snapshot, captured_at);
    CREATE TABLE repo_documents(path TEXT PRIMARY KEY, sha, commit_sha, url, content, captured_at);
    CREATE TABLE brain_config(id INTEGER PRIMARY KEY, enabled, check_minutes, plan_hours);
    CREATE TABLE brain_control(id INTEGER PRIMARY KEY, next_check, last_plan, lease_token, lease_until);
    CREATE TABLE brain_runs(id TEXT PRIMARY KEY, trigger, status, started_at, head_sha, summary, report DEFAULT '{}', finished_at, error);
    CREATE TABLE activity(id, category, description, created_at);
    CREATE TABLE brain_budget(day TEXT,used INTEGER);
    INSERT INTO brain_config VALUES(1,1,60,6);
  `);
  db.prepare("INSERT INTO brain_control VALUES(1,0,?,'',0)").run(Date.now());
  const prepare=(sql,args=[])=>{
    const execute=()=>{db.prepare(sql).run(...args);return {success:true};};
    return {
      bind(...params){return prepare(sql,params);},
      async first(){return db.prepare(sql).get(...args)||null;},
      async all(){return {results:db.prepare(sql).all(...args)};},
      execute,
      async run(){return execute();}
    };
  };
  const env={DB:{prepare,async batch(entries){
    db.exec('BEGIN');
    try{const output=entries.map(e=>e.execute());db.exec('COMMIT');return output;}
    catch(error){db.exec('ROLLBACK');throw error;}
  }}};
  const state={head,files,blobs:[],limit:new Map(),truncated:false,requestCount:0,whenBlob(){}};
  t.mock.method(globalThis,'fetch',async(raw,init)=>{
    assert.ok(String(raw).startsWith(urlPrefix));
    assert.equal(init.redirect,'manual');
    state.requestCount++;
    const p=String(raw).slice(urlPrefix.length);
    if(!p)return Response.json({full_name:REPO,default_branch:'main'});
    if(p==='/commits/main')return Response.json({sha:state.head,commit:{}});
    if(p.startsWith('/git/trees/'))return Response.json({tree:state.files,truncated:state.truncated});
    if(p.startsWith('/commits/'))return Response.json({check_runs:[]});
    if(p.startsWith('/issues?')||p.startsWith('/pulls?'))return Response.json([]);
    const sha=p.split('/').at(-1);
    state.blobs.push(sha);
    state.whenBlob(sha);
    const response=state.limit.get(sha);
    if(response)return new Response('',response);
    return Response.json({encoding:'base64',content:Buffer.from('export const searchable = "line evidence";').toString('base64')});
  });
  return {db,env,state};
}

test('scheduled catch-up preserves 700 cached files and reaches all 2219 eligible files',async t=>{
  const eligible=paths(2219);
  const excluded=[{...eligible[0],path:'.env'},{...eligible[0],path:'config/private-key.json'},{...eligible[0],path:'dist/generated.ts'}];
  const {db,env,state}=fixture(t,[...eligible,...excluded]);
  const insert=db.prepare('INSERT INTO repo_documents VALUES(?,?,?,?,?,?)');
  for(const f of eligible.slice(0,700))insert.run(f.path,f.sha,head,'test','cached','now');
  for(let run=0;run<95;run++){
    db.exec('UPDATE brain_control SET next_check=0');
    const before=Date.now();
    state.requestCount=0;
    const result=await runBrain(env);
    const next=db.prepare('SELECT next_check FROM brain_control').get().next_check;
    assert.equal(result.status,'observed');
    assert.equal(result.indexedNow,run===94?15:16);
    if(run===94){
      assert.ok(next>=before+60*60000&&next<=Date.now()+60*60000);
    }else{
      assert.equal(next%(5*60000),0);
      assert.ok(next>=before+4*60000&&next<=Date.now()+9*60000);
    }
    assert.ok(state.requestCount<=22);
  }
  assert.deepEqual(state.blobs,eligible.slice(700).map(f=>f.sha));
  const context=JSON.parse((await repositoryContext(env,'searchable')).text);
  assert.equal(context.indexedCurrentFiles,2219);
  assert.equal(context.eligibleFiles,2219);
  assert.equal(context.indexingIsPartial,false);
  assert.equal(context.sources.length,5);
  assert.equal((await syncRepository(env)).indexedNow,0);

  state.head='b'.repeat(40);
  state.files=state.files.slice(1);
  const updated={...state.files[0],sha:'c'.repeat(40)};
  state.files[0]=updated;
  state.blobs=[];
  const snapshot=await syncRepository(env);
  assert.equal(snapshot.pendingFiles,0);
  assert.deepEqual(state.blobs,[updated.sha]);
  const after=JSON.parse((await repositoryContext(env,'searchable')).text);
  assert.equal(after.indexedCurrentFiles,2218);
  assert.equal(after.revision,state.head);
});

test('failed blobs do not starve later paths and are retried after wrapping',async t=>{
  const files=paths(35);
  const {env,state}=fixture(t,files);
  for(const file of files.slice(0,16))state.limit.set(file.sha,{status:502});
  const first=await syncRepository(env);
  assert.equal(first.indexedNow,0);
  assert.equal(first.indexErrors.length,16);
  assert.equal(indexCheckDelay(first,60),3600000);
  state.blobs=[];
  assert.equal((await syncRepository(env)).indexedNow,16);
  assert.deepEqual(state.blobs,files.slice(16,32).map(f=>f.sha));
  state.limit.clear();
  assert.equal((await syncRepository(env)).indexedNow,16);
  assert.equal((await syncRepository(env)).pendingFiles,0);
});

test('rate limits stop the batch, preserve completed writes and back off',async t=>{
  const files=paths(25);
  const {env,state}=fixture(t,files);
  state.limit.set(files[5].sha,{status:403,headers:{'x-ratelimit-remaining':'0'}});
  const first=await syncRepository(env);
  assert.equal(first.indexedNow,5);
  assert.equal(first.pendingFiles,20);
  assert.equal(first.rateLimited,true);
  assert.equal(indexCheckDelay(first,30),3600000);
  assert.equal(state.blobs.length,6);
  state.limit.clear();
  await syncRepository(env);
  assert.equal((await syncRepository(env)).pendingFiles,0);
});

test('truncated tree and a pause cannot overwrite verified coverage with new documents',async t=>{
  const files=paths(20);
  const {env,state,db}=fixture(t,files);
  await syncRepository(env);
  const before=db.prepare('SELECT snapshot FROM repo_snapshot').get().snapshot;
  state.truncated=true;
  state.head='b'.repeat(40);
  await assert.rejects(syncRepository(env),/incomplete repository tree/);
  assert.equal(db.prepare('SELECT snapshot FROM repo_snapshot').get().snapshot,before);
  state.truncated=false;
  state.whenBlob=()=>db.exec('UPDATE brain_config SET enabled=0');
  assert.equal((await syncRepository(env)).indexedNow,0);
  assert.equal(db.prepare('SELECT count(*) n FROM repo_documents').get().n,16);
  assert.equal((await runBrain(env)).status,'paused');
});

test('productive cron runs accept the very next five-minute tick despite network latency', async t=>{
 const start=Date.parse('2026-12-06T21:20:13.636Z');
 t.mock.timers.enable({apis:['Date'],now:start});
 const {env,state,db}=fixture(t,paths(40));
 let delayOnce=true;
 state.whenBlob=()=>{if(delayOnce){delayOnce=false;t.mock.timers.tick(14000);}};
 const first=await runBrain(env);
 assert.equal(first.indexedNow,16);
 assert.equal(db.prepare('SELECT next_check FROM brain_control').get().next_check,Date.parse('2026-12-06T21:25:00Z'));
 t.mock.timers.setTime(Date.parse('2026-12-06T21:24:59Z'));
 assert.deepEqual(await runBrain(env),{status:'not_due'});
 t.mock.timers.setTime(Date.parse('2026-12-06T21:25:13Z'));
 assert.equal((await runBrain(env)).indexedNow,16);
 const finished=Date.now();
 assert.equal(nextIndexCheck({rateLimited:true,pendingFiles:8,indexedNow:2},30,start,finished),finished+60*60000);
 assert.equal(nextIndexCheck({pendingFiles:8,indexedNow:0},60,start,finished),finished+60*60000);
});

test('coverage and retrieved evidence exclude vendored Gstack, reject stale blobs, and quote matching lines',async t=>{
 const [app,stale,vendor,unfilled]=paths(4);
 app.path='apps/web/billing.ts';stale.path='apps/web/stale.ts';vendor.path='tools/gstack/skills/billing.md';unfilled.path='apps/web/signup.ts';
 const {env,state,db}=fixture(t,[app,stale,vendor,unfilled]);
 const prior='b'.repeat(40);
 const snapshot={sha:head,tree:state.files,eligibleFiles:4,capturedAt:'2026-12-06T21:30:00Z'};
 db.prepare('INSERT INTO repo_snapshot VALUES(1,?,?,?,?)').run(REPO,head,JSON.stringify(snapshot),snapshot.capturedAt);
 const insert=db.prepare('INSERT INTO repo_documents VALUES(?,?,?,?,?,?)');
 insert.run(app.path,app.sha,prior,'oldurl',Array(145).fill('// setup declaration').join('\n')+'\nActual billing rollover is here.\n','now');
 insert.run(vendor.path,vendor.sha,prior,'oldurl','billing billing billing','now');
 insert.run(stale.path,'c'.repeat(40),prior,'oldurl','stale billing','now');
 const context=JSON.parse((await repositoryContext(env,'billing rollover')).text);
 const dashboard=await brainState(env);
 assert.deepEqual([context.indexedCurrentFiles,context.eligibleFiles,context.indexingIsPartial],[1,3,true]);
 assert.deepEqual([dashboard.indexedFiles,dashboard.eligibleFiles],[1,3]);
 assert.equal(context.sources.length,1);
 assert.match(context.sources[0].excerpt,/Actual billing rollover is here/);
 assert.ok(context.sources[0].startLine>130);
 assert.equal(context.sources[0].revision,head);
 assert.ok(context.sources[0].url.endsWith('/blob/'+head+'/'+app.path));
 assert.equal((await syncRepository(env)).eligibleFiles,3);
 assert.deepEqual(state.blobs,[unfilled.sha,stale.sha].sort((a,b)=>a===unfilled.sha?-1:1));
 assert.equal(db.prepare('SELECT count(*) n FROM repo_documents WHERE path=?').get(vendor.path).n,1);
});
