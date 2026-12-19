import test from 'node:test';
import assert from 'node:assert/strict';
import {linuxChat,taskCommand,linuxStatusRequest,linuxPublishRequest,linuxAgentRequest,linuxCommandRequest,terminalCheckTask} from '../linux-terminal.mjs';
const policy={mode:'autonomous',paused:0};
function service(results=[]){let calls=[];return {calls,env:{LINUX_TERMINAL:{status:async()=>({running:false,repo:'Rootcause-OBD/OBD2-SOFTWARE',root:'/workspace/OBD2-SOFTWARE',checkpoint:{savedAt:'2026-12-20'}}),execute:async input=>{calls.push(input);return results.shift()||{ok:true,exitCode:0,stdout:'done',stderr:'',checkpoint:{saved:true}};}}}};}
test('explicit terminal requests and named test commands are routed without a runner',async()=>{
 const {env,calls}=service();assert(linuxStatusRequest('/terminal status'));assert(linuxPublishRequest('/terminal publish'));assert.equal(linuxAgentRequest('/terminal-agent fix tests'),'fix tests');assert.equal(linuxCommandRequest('/terminal git status'),'git status');
 assert.equal(terminalCheckTask('run web tests'),'web-test');
 assert.match(taskCommand('api-test tests/test_billing.py'),/pytest/);
 assert.throws(()=>taskCommand('git status; whoami'),/Unknown task/);
 const r=await linuxChat(env,{kind:'command',command:'git status',policy});assert.match(r.reply,/Linux exit code: 0/);assert.equal(calls.length,1);assert.equal(calls[0].command,'git status');assert.match(calls[0].requestId,/^[a-f0-9-]{36}$/);
});
test('policy blocks execution when paused or not in full project mode',async()=>{
 const {env,calls}=service();for(const p of [{mode:'manual',paused:0},{mode:'autonomous',paused:1}])await assert.rejects(linuxChat(env,{kind:'command',command:'git status',policy:p}));assert.equal(calls.length,0);
 assert.match((await linuxChat({}, {kind:'command',command:'git status',policy})).reply,/No runner was started/);
});
test('checkpoint failure cannot be reported as successful',async()=>{
 const {env}=service([{ok:false,exitCode:0,stdout:'done',checkpoint:{saved:false}}]);assert.match((await linuxChat(env,{kind:'command',command:'echo hi',policy})).reply,/not confirmed/);
});
test('agent operates against real terminal receipts and does not publish',async()=>{
 const {env,calls}=service();let n=0;const reply=await linuxChat(env,{kind:'agent',request:'fix a test',policy,model:async()=>({response:JSON.stringify(n++?{action:'finish',reply:'Inspected test.'}:{action:'exec',command:'node --test example.test.mjs'})}),propose:()=>{throw Error('Unexpected publication');}});assert.equal(calls.length,2);assert.match(calls[1].command,/node --test/);assert.match(reply.reply,/Nothing was pushed/);
});
test('agent stops on an unconfirmed checkpoint',async()=>{
 const {env,calls}=service([{exitCode:0,checkpoint:{saved:true}},{exitCode:0,checkpoint:{saved:false}}]);const r=await linuxChat(env,{kind:'agent',request:'fix code',policy,model:async()=>({response:'{"action":"exec","command":"echo x"}'})});assert.equal(calls.length,2);assert.match(r.reply,/Stopped/);
});
test('publish creates a held exact edit proposal and optional private backup',async()=>{
 const src={baseSha:'a'.repeat(40),edits:[{path:'docs/test.md',find:'old',replace:'new'}]};const {env,calls}=service([{exitCode:0,stdout:JSON.stringify(src),checkpoint:{saved:true}}]);const saved=[];env.LINUX_BACKUPS={put:async(...args)=>saved.push(args)};let proposal;const r=await linuxChat(env,{kind:'publish',policy,propose:async p=>{proposal=p;return{id:'draft-id',job:null}}});
 assert.equal(calls.length,1);assert.match(calls[0].command,/JARVIS_EXPORT/);assert.equal(proposal.base_sha,src.baseSha);assert.deepEqual(proposal.edits,src.edits);assert.equal(saved.length,1);assert.match(r.reply,/Nothing has been pushed yet/);
});
test('invalid export cannot reach the publisher',async()=>{
 const {env}=service([{exitCode:0,stdout:JSON.stringify({baseSha:'a'.repeat(40),edits:[{path:'.env',find:'old',replace:'new'}]}),checkpoint:{saved:true}}]);await assert.rejects(linuxChat(env,{kind:'publish',policy,propose:()=>{throw Error('Unexpected publication');}}),/unsupported path/);
});
