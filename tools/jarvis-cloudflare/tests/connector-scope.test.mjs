import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {inspectConnection} from '../connections.mjs';
import {RESEARCH_NOTES_SCHEMA,addKnowledge,listKnowledge} from '../knowledge.mjs';

const key='test-synthetic-provider-key',uuid='a2345678-1234-1234-1234-123456789abc',number='1234567890';
const entries=[
 ['cloudflare','',[/api\.cloudflare\.com.*\/scripts\/jarvis-rootcause\/deployments$/],[{success:true,result:{deployments:[{created_on:'2026-12-06'}]}}],r=>r.worker==='jarvis-rootcause'&&r.deploymentsSample.length===1],
 ['neon','project-fixture',[/console\.neon\.tech/],[{project:{id:'project-fixture',name:'Workshop',region_id:'ap-southeast-2'}}],r=>r.region==='ap-southeast-2'],
 ['resend',uuid,[/api\.resend\.com/],[{id:uuid,name:'example.invalid',status:'verified'}],r=>r.status==='verified'],
 ['linear',uuid,[/api\.linear\.app\/graphql/],[{data:{team:{id:uuid,name:'Workshop',issues:{nodes:[{identifier:'RC-1',state:{name:'Open'}}]}}}}],r=>r.issues[0].status==='Open'],
 ['xero',uuid,[/api\.xero\.com\/connections/,/api\.xero\.com\/api/],[[{tenantId:uuid}],{Invoices:[{CurrencyCode:'AUD',Status:'AUTHORISED',Type:'ACCREC',AmountDue:25,Contact:{Name:'HIDDEN_FIXTURE'}}]}],r=>r.groups[0].amountDue===25&&r.sampleOnly],
 ['google-ads',number,[/googleads\.googleapis\.com/],[{results:[{customer:{id:number,currencyCode:'AUD'},metrics:{clicks:3}}]}],r=>r.rows[0].clicks===3],
 ['meta-ads',number,[/graph\.facebook\.com/,/\/insights\?/],[{id:'act_'+number,currency:'AUD'},{data:[{spend:'4.5'}]}],r=>r.rows[0].spend===4.5],
 ['ga4',number,[/analyticsdata\.googleapis\.com/],[{metricHeaders:['activeUsers','sessions','screenPageViews','keyEvents'].map(name=>({name})),rows:[{metricValues:[{value:'4'},{value:'3'},{value:'10'},{value:'1'}]}]}],r=>r.rows[0].activeUsers===4],
 ['search-console','sc-domain:example.invalid',[/www\.googleapis\.com\/webmasters/],[{rows:[{clicks:5,impressions:25,ctr:0.2,position:4}]}],r=>r.rows[0].impressions===25],
 ['gmail','workspace@example.invalid',[/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/profile/],[{emailAddress:'workspace@example.invalid',messagesTotal:2,threadsTotal:1,historyId:'HIDDEN_FIXTURE'}],r=>r.messagesTotal===2],
 ['calendar','calendar@example.invalid',[/www\.googleapis\.com\/calendar/],[{items:[{status:'confirmed',summary:'HIDDEN_FIXTURE'},{status:'cancelled'}]}],r=>r.eventCount===1],
 ['slack','C0123456789',[/slack\.com\/api\/conversations.info/],[{ok:true,channel:{id:'C0123456789',name:'workshop',is_member:true,topic:'HIDDEN_FIXTURE'}}],r=>r.member],
 ['hubspot',number,[/api\.hubapi\.com\/account-info/,/api\.hubapi\.com\/crm/],[{portalId:number},{results:[{properties:{dealstage:'qualified',amount:'HIDDEN_FIXTURE'}}]}],r=>r.stages.qualified===1],
 ['sentry','example/workshop',[/sentry\.io\/api\/0\/projects/],[{slug:'workshop',organization:{slug:'example'},status:'active'}],r=>r.project==='workshop'],
 ['n8n','workshopexample',[/workshopexample\.app\.n8n\.cloud\/api\/v1\/workflows/],[{data:[{active:true,nodes:'HIDDEN_FIXTURE'}]}],r=>r.active===1],
 ['brave-search','',[/api\.search\.brave\.com/],[{web:{results:[{title:'Example',url:'https://example.invalid/help',description:'Reference'}]}}],r=>r.results.length===1&&r.untrusted],
];
for(const [id,resource,urls,replies,verify] of entries)test('read-only scope and response shape: '+id,async()=>{
 let i=0;
 const result=await inspectConnection(id,{resource},key,async(url,opts)=>{
  assert.match(url,urls[i]);assert.equal(opts.redirect,'manual');
  assert.equal(opts.method,['linear','ga4','google-ads','search-console'].includes(id)?'POST':'GET');
  return Response.json(replies[i++]);
 });
 assert.equal(i,replies.length);assert.equal(result.provider,id);assert.ok(verify(result.result));
 assert.doesNotMatch(JSON.stringify(result),/HIDDEN_FIXTURE|test-synthetic-provider-key/);
});
test('canonical Knowledge schema supports separate local add and quoted search',async()=>{
 const sqlite=new DatabaseSync(':memory:');
 try{
  sqlite.exec(RESEARCH_NOTES_SCHEMA);
  const wrap=(sql,args=[])=>({bind(...values){return wrap(sql,values);},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};},async all(){return {results:sqlite.prepare(sql).all(...args)};}});
  const db={prepare:sql=>wrap(sql)};
  const saved=await addKnowledge(db,{title:'Fixture workshop onboarding',folder:'08-research-links',body:'Check activation evidence.',url:'https://example.invalid/help'});
  assert.ok(saved.id.startsWith('owner-'));
  const notes=await listKnowledge(db,'workshop onboarding');
  assert.equal(notes[0].id,saved.id); assert.equal(notes[0].body,'Check activation evidence.');
  assert.deepEqual(await listKnowledge(db,'workshop onboarding',true),[]);
 }finally{sqlite.close();}
});

test('served chat helper modules are current copies of the canonical modules',async()=>{
 const {readFile}=await import('node:fs/promises');
 const {ASSETS}=await import('../assets.mjs');
 for(const module of ['slash-menu.mjs','hub-ui.mjs','gstack-catalog.mjs']){
  assert.equal(ASSETS['/'+module].body,await readFile(new URL('../'+module,import.meta.url),'utf8'),module);
 }
 for(const page of ['/app.js','/preview.js']){
  for(const match of ASSETS[page].body.matchAll(/from ['"](\/[^'"]+\.m?js)['"]/g))assert.ok(ASSETS[match[1]],page+' imports '+match[1]);
 }
});
