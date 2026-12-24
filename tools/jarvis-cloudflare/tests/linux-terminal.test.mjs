import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {linuxChat,taskCommand,linuxStatusRequest,linuxPublishRequest,linuxAgentRequest,linuxCommandRequest,terminalCheckTask,requiredTaskBins} from '../linux-terminal.mjs';
const policy={mode:'autonomous',paused:0};
function service(results=[]){let calls=[];return {calls,env:{LINUX_TERMINAL:{status:async()=>({running:false,repo:'Rootcause-OBD/OBD2-SOFTWARE',root:'/workspace/OBD2-SOFTWARE',checkpoint:{savedAt:'2026-12-20'}}),execute:async input=>{calls.push(input);return results.shift()||{ok:true,exitCode:0,stdout:'done',stderr:'',checkpoint:{saved:true}};}}}};}
test('explicit terminal requests and named test commands are routed without a runner',async()=>{
 const {env,calls}=service();assert(linuxStatusRequest('/terminal status'));assert(linuxPublishRequest('/terminal publish'));assert.equal(linuxAgentRequest('/terminal-agent fix tests'),'fix tests');assert.equal(linuxAgentRequest('/agent Add a project feature and test it'),undefined);assert.equal(linuxCommandRequest('/terminal git status'),'git status');
 assert.equal(terminalCheckTask('run web tests'),'web-test');
 assert.deepEqual(requiredTaskBins(taskCommand('web-test')),['pnpm']);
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
 assert.equal(calls.length,1);assert.match(calls[0].command,/JARVIS_EXPORT/);assert.equal(calls[0].trustedExport,true);assert.match(calls[0].command,/\/usr\/bin\/python3 -I/);assert.equal(proposal.base_sha,src.baseSha);assert.deepEqual(proposal.edits,src.edits);assert.equal(saved.length,1);assert.match(r.reply,/Nothing has been pushed yet/);
});
test('invalid export cannot reach the publisher',async()=>{
 const {env}=service([{exitCode:0,stdout:JSON.stringify({baseSha:'a'.repeat(40),edits:[{path:'.env',find:'old',replace:'new'}]}),checkpoint:{saved:true}}]);await assert.rejects(linuxChat(env,{kind:'publish',policy,propose:()=>{throw Error('Unexpected publication');}}),/unsupported path/);
});


test('fixed export program captures real changed and new UTF-8 files',async t=>{
 const {mkdtempSync,writeFileSync,mkdirSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {execFileSync}=await import('node:child_process');
 const dir=mkdtempSync(join(tmpdir(),'jarvis-export-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const git=(...a)=>execFileSync('git',a,{cwd:dir,encoding:'utf8'}).trim();
 git('init','-b','main');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');
 mkdirSync(join(dir,'docs'));writeFileSync(join(dir,'docs','example.md'),'old\r\n');
 git('add','docs/example.md');git('commit','-m','fixture');const baseSha=git('rev-parse','HEAD');
 git('update-ref','refs/remotes/origin/main',baseSha);
 writeFileSync(join(dir,'docs','example.md'),'new\r\n');writeFileSync(join(dir,'docs','new.md'),'new file\n');
 let payload;const env={LINUX_TERMINAL:{execute:async({command,trustedExport})=>({exitCode:0,stdout:execFileSync('bash',trustedExport?['--noprofile','--norc','-c',command]:['-lc',command],{cwd:dir,encoding:'utf8'}),checkpoint:{saved:true}})}};
 await linuxChat(env,{kind:'publish',policy,propose:async p=>{payload=p;return{id:'draft',job:null}}});
 assert.equal(payload.base_sha,baseSha);assert.equal(payload.profile,'full');
 assert.deepEqual(payload.edits,[{path:'docs/example.md',find:'old\r\n',replace:'new\r\n'},{path:'docs/new.md',find:'',replace:'new file\n',create:true}]);
});

test('Linux terminal starter is wired to the private workspace backend', async () => {
 const app = await readFile(new URL('../ui/app.js', import.meta.url), 'utf8');
 const worker = await readFile(new URL('../worker.mjs', import.meta.url), 'utf8');
 const wrangler = await readFile(new URL('../wrangler.toml', import.meta.url), 'utf8');
 const workspace = await readFile(new URL('../linux-workspace.mjs', import.meta.url), 'utf8');
 assert.match(app, /Linux terminal/);
 assert.match(app, /\/terminal status/);
 assert.match(worker, /linuxChat/);
 assert.match(worker, /namedResume/);
 assert.match(wrangler, /binding = "LINUX_TERMINAL"/);
 assert.match(workspace, /pnpm/);
 assert.match(workspace, /just/);
 assert.match(workspace, /\buv\b/);
 assert.match(workspace, /cargo/);
 assert.match(workspace, /nodejs\.org/);
 assert.match(workspace, /\/home\/jarvis\/\.cargo/);
 assert.match(workspace, /CARGO_HOME=\/usr\/local\/cargo/);
 assert.match(workspace, /export PATH="\/usr\/local\/bin:\/usr\/bin:\/bin"/);
 assert.match(workspace, /PATH=\/usr\/local\/bin:\/usr\/bin:\/bin/);
 assert.doesNotMatch(workspace, /export PATH="\/home\/jarvis\/\.cargo\/bin/);
 assert.match(workspace, /cargo --version >\/dev\/null/);
 assert.match(workspace, /test -L "\$home"/);
 assert.match(workspace, /chown -R --no-dereference/);
 assert.match(workspace, /chown --no-dereference jarvis:jarvis/);
 assert.match(workspace, /mkdir -m 0700/);
 assert.match(workspace, /kill_uid_10000/);
 assert.match(workspace, /test "\$uid" = 10000/);
 assert.match(workspace, /\/proc\/"\$pid"\/task\//);
 assert.match(workspace, /test "\$state" = Z \|\| live=1/);
 assert.doesNotMatch(workspace, /install -d -o jarvis -g jarvis "\$home"/);
 assert.doesNotMatch(workspace, /install -d -o jarvis -g jarvis \/home\/jarvis\/\.rustup/);
 assert.match(workspace, /test ! -L \/home\/jarvis\/\.cargo/);
 assert.doesNotMatch(workspace, /settings\.toml/);
 assert.match(workspace, /-o "\/tmp\/node-\$\{NODE_VERSION\}-linux-/);
 assert.doesNotMatch(workspace, /\/tmp\/node\.tar\.xz/);
 assert.match(worker, /namedTask:kind==='command'&&!explicitShell/);
 assert.match(workspace, /trustedExport===true/);
 assert.match(workspace, /--noprofile/);
 assert.match(workspace, /trusted\?"\/usr\/local\/bin:\/usr\/bin:\/bin"/);
});

test('named Linux tasks fail closed when required tools are missing', async () => {
 const calls=[];
 const env={LINUX_TERMINAL:{execute:async input=>{calls.push(input);return {ok:true,exitCode:0,stdout:'MISSING:pnpm\n',stderr:'',checkpoint:{saved:true}};}}};
 const r=await linuxChat(env,{kind:'command',namedTask:true,command:taskCommand('web-test'),policy});
 assert.match(r.reply,/missing pnpm/);
 assert.match(r.reply,/No GitHub Actions fallback/);
 assert.equal(calls.length,1);
});

test('raw terminal commands that mention a tool name are not refused by the named-task probe', async () => {
 const {env,calls}=service();
 const r=await linuxChat(env,{kind:'command',command:'echo node',policy});
 assert.equal(calls.length,1);
 assert.equal(calls[0].command,'echo node');
 assert.match(r.reply,/Linux exit code: 0/);
});

test('named-task tool probe reports the actual Linux failure instead of a missing binary', async () => {
 const calls=[];
 const env={LINUX_TERMINAL:{execute:async input=>{calls.push(input);return {ok:false,error:'Workspace busy; do not enqueue'};}}};
 const r=await linuxChat(env,{kind:'command',namedTask:true,command:taskCommand('web-test'),policy});
 assert.equal(calls.length,1);
 assert.match(r.reply,/did not return a confirmed exit status: Workspace busy/);
 assert.doesNotMatch(r.reply,/missing required tools|missing pnpm/);
});

test('publish after a fetch exports only workspace changes, not reversals of newer main work',async t=>{
 const {mkdtempSync,writeFileSync,mkdirSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {execFileSync}=await import('node:child_process');
 const dir=mkdtempSync(join(tmpdir(),'jarvis-fetch-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const up=join(dir,'up'),ws=join(dir,'ws');mkdirSync(join(up,'docs'),{recursive:true});
 const git=(cwd,...a)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...a],{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 git(up,'init','-b','main');writeFileSync(join(up,'docs','a.md'),'v1\n');git(up,'add','.');git(up,'commit','-m','one');const branched=git(up,'rev-parse','HEAD');
 git(dir,'clone','-q',up,ws);git(ws,'switch','-c','jarvis/workspace-001');
 writeFileSync(join(up,'docs','a.md'),'v2\n');writeFileSync(join(up,'docs','new.md'),'new on main\n');git(up,'add','.');git(up,'commit','-m','two');
 git(ws,'fetch','-q','origin');
 writeFileSync(join(ws,'docs','committed.md'),'committed\n');git(ws,'add','.');git(ws,'commit','-m','local');
 writeFileSync(join(ws,'docs','mine.md'),'mine\n');
 let payload;const env={LINUX_TERMINAL:{execute:async({command,trustedExport})=>({exitCode:0,stdout:execFileSync('bash',trustedExport?['--noprofile','--norc','-c',command]:['-lc',command],{cwd:ws,encoding:'utf8'}),checkpoint:{saved:true}})}};
 await linuxChat(env,{kind:'publish',policy,propose:async p=>{payload=p;return{id:'draft',job:null}}});
 assert.equal(payload.base_sha,branched);
 assert.deepEqual(payload.edits,[{path:'docs/committed.md',find:'',replace:'committed\n',create:true},{path:'docs/mine.md',find:'',replace:'mine\n',create:true}]);
});
