import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const at=path=>fileURLToPath(new URL('../'+path,import.meta.url));
function check(t,config,live){
 const dir=mkdtempSync(join(tmpdir(),'jarvis-live-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'live.json');writeFileSync(file,JSON.stringify(live));
 const r=spawnSync('python3',[at('scripts/check-live-config.py'),config,'--live',file],{encoding:'utf8'});
 return {status:r.status,out:r.stdout+r.stderr};
}
const hq=()=>({settings:{compatibility_date:'2026-11-29',compatibility_flags:[],bindings:[
 {name:'AI',type:'ai'},
 {name:'DB',type:'d1',id:'ef084e28-328f-41a9-98a7-2c9a3a65e0b4'},
 {name:'KNOWLEDGE_DB',type:'d1',id:'814cf6ef-c391-4aea-8878-dd4da0a82544'},
 {name:'LINUX_TERMINAL',type:'service',service:'jarvis-linux-workspace',entrypoint:'TerminalService'},
 {name:'ENCRYPTION_KEY',type:'secret_text'},
 {name:'JARVIS_WORKSTATION',type:'plain_text',text:'private-value'}]}});
const linux=()=>({settings:{compatibility_date:'2026-12-19',bindings:[]},
 namespaces:[{id:'ns1',class:'JarvisTerminal',script:'jarvis-linux-workspace',use_sqlite:true},{id:'ns2',class:'JarvisLinux',script:'jarvis-linux-workspace',use_sqlite:true},{id:'ns3',class:'Other',script:'other-worker',use_sqlite:true}],
 applications:[{name:'jarvis-linux-workspace-jarvisterminal',scheduling_policy:'durable_object',durable_objects:{namespace_id:'ns1'}}]});
const HQ=at('wrangler.toml'),LINUX=at('wrangler.linux-workspace.toml');

test('HQ config keeps dashboard variables and matches known live bindings',t=>{
 const r=check(t,HQ,hq());assert.equal(r.status,0,r.out);
});
test('dropping keep_vars is refused and never prints the variable value',t=>{
 const dir=mkdtempSync(join(tmpdir(),'jarvis-conf-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'wrangler.toml');writeFileSync(file,readFileSync(HQ,'utf8').replace('keep_vars = true',''));
 const r=check(t,file,hq());assert.equal(r.status,1);assert.match(r.out,/JARVIS_WORKSTATION would be deleted/);assert.doesNotMatch(r.out,/private-value/);
});
test('an undeclared, retargeted or outdated live setting stops the deploy',t=>{
 const live=hq();live.settings.bindings.push({name:'LINUX_BACKUPS',type:'r2_bucket',bucket_name:'backups'});
 live.settings.bindings[1].id='another-database';live.settings.compatibility_date='2026-12-01';
 const r=check(t,HQ,live);assert.equal(r.status,1);
 assert.match(r.out,/LINUX_BACKUPS \(r2_bucket\) is live but not in the config/);assert.match(r.out,/binding DB \(d1\) points somewhere else/);assert.match(r.out,/compatibility_date is 2026-12-01 live/);
});
test('Linux Worker config passes only when storage and Container links match',t=>{
 assert.equal(check(t,LINUX,linux()).status,0);
 const missing=linux();missing.namespaces.shift();assert.match(check(t,LINUX,missing).out,/JarvisTerminal is in the config but does not exist live/);
 const legacy=linux();legacy.namespaces[1].use_sqlite=false;assert.match(check(t,LINUX,legacy).out,/JarvisLinux uses legacy-kv storage live/);
 const renamed=linux();renamed.applications[0].name='terminal';const r=check(t,LINUX,renamed);assert.equal(r.status,1);assert.match(r.out,/is named terminal live/);
 const unlinked=linux();unlinked.applications=[];assert.equal(check(t,LINUX,unlinked).status,1);
});
test('deploy workflows compare live settings before Wrangler runs, and check never deploys',()=>{
 for(const name of ['deploy-jarvis-rootcause','deploy-jarvis-linux-workspace']){
  const flow=readFileSync(new URL('../../../.github/workflows/'+name+'.yml',import.meta.url),'utf8');
  const guard=flow.indexOf('check-live-config.py'),deploy=flow.indexOf('cloudflare/wrangler-action@');
  assert(guard>0&&guard<deploy,name);assert.match(flow.slice(0,deploy).split('- name:').at(-1),/if: \$\{\{ inputs\.confirm == 'deploy' \}\}/);
  assert.match(flow,/github\.ref == 'refs\/heads\/main'/);assert.doesNotMatch(flow,/^ {2}(push|pull_request|schedule):/m);
 }
});
