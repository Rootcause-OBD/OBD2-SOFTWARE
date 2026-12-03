import assert from 'node:assert/strict';
import test from 'node:test';
import {bareAck,explicitReadOnly,reviewPlan,nextAuditRequest,noteEvidence,relevantLocalContext} from './evidence-routing.mjs';
const paths=['README.md','docs/PLAN.md','packages/schemas/plan_features.json','apps/web/src/app/(app)/workshop/billing/page.tsx','apps/mobile/src/plan/access.ts','services/cloud-api/app/services/billing.py','tools/gstack/vendor.js'];
const tree=paths.map(path=>({path,size:50}));
test('billing source covers shared schema, web, Android and backend',()=>{
 const files=reviewPlan(tree,'Review subscription tiers across web and Android',()=>true).files.map(f=>f.path);
 assert.deepEqual(files,paths.slice(2,6));
});
test('whole-repo audit omits absent files and vendored tools, then continues safely',()=>{
 const p=reviewPlan(tree,'Audit the entire RootCause repository',()=>true);
 assert.deepEqual(p.files.map(f=>f.path),paths.slice(0,2));assert.equal(p.auditPlan.eligiblePaths,6);assert.equal(p.auditPlan.next,2);
 assert.equal(nextAuditRequest([{role:'assistant',content:'Done.\nNext audit pass: audit pass 2. Reply "next audit pass" to continue.'}]),'Read-only RootCause repository audit pass 2');
 assert.equal(bareAck('ok'),true);assert.equal(explicitReadOnly('Please read-only review billing'),true);
});
test('evidence is relevant, dated and never treats an unread link as proof',()=>{
 assert.deepEqual(relevantLocalContext([{title:'Dinner',content:'plans for dinner'},{title:'Stripe billing',content:'Revenue notes'}],'Review Android subscriptions').map(x=>x.title),['Stripe billing']);
 assert.equal(noteEvidence({body:'Domain catalogue reference; no page content'}),null);
 assert.match(noteEvidence({title:'Manual note',body:'Check renewal.',reviewedOn:'2026-12-03',sources:[],curated:false}).provenance,/not independently verified/);
});
