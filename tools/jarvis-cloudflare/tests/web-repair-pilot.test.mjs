import test from 'node:test';
import assert from 'node:assert/strict';
import {runWebRepairPilot, verifyFormat, BASE_GUARD, FILE} from '../web-repair-pilot.mjs';

const revision='b'.repeat(40);
const fixture='export function formatBytes(n: number | null | undefined): string {\n'
  +'  '+BASE_GUARD+'\n'
  +'  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;\n'
  +'  if (n >= 1024) return `${Math.round(n / 1024)} KB`;\n'
  +'  return `${n} B`;\n}';
const tooWide=BASE_GUARD.replace('!Number.isFinite(n))','!Number.isFinite(n) || n <= 0)');
const correct=BASE_GUARD.replace('!Number.isFinite(n))','!Number.isFinite(n) || n < 0)');

test('independent web checks drive two attempts and yield an exact, unshared patch',async()=>{
 const events=[];
 const result=await runWebRepairPilot({source:fixture,revision,draft:input=>{
  assert.equal(input.file,FILE);assert.equal(input.revision,revision);
  events.push(input.failedChecks);
  return input.failedChecks.includes('zero-is-a-real-reading')?correct:tooWide;
 }});
 assert.deepEqual(events,[['negative-shows-unknown'],['zero-is-a-real-reading']]);
 assert.deepEqual(result.attempts.map(a=>a.failedChecks),[['zero-is-a-real-reading'],[]]);
 assert.equal(result.published,false);
 assert.deepEqual(result.patch,{path:FILE,find:BASE_GUARD,replace:correct});
});
test('repeated edit stops without proposing an unverified change',async()=>{
 const result=await runWebRepairPilot({source:fixture,revision,draft:()=>tooWide});
 assert.equal(result.status,'no-new-change');assert.equal(result.patch,null);assert.equal(result.attempts.length,1);
});
test('only the planned guard and check IDs are accepted; no arbitrary source execution',async()=>{
 await assert.rejects(runWebRepairPilot({source:fixture,revision,draft:()=>({find:BASE_GUARD,replace:'custom'})}),/outside/);
 await assert.rejects(runWebRepairPilot({source:fixture,revision,verify:()=>['invented-result'],draft:()=>correct}),/out-of-scope/);
 await assert.rejects(verifyFormat(fixture.replace('Math.round(n / 1024)','someOtherCall(n)')),/changed/);
});
test('a clean baseline needs no fix or model step',async()=>{
 const result=await runWebRepairPilot({source:fixture,revision,verify:()=>[],draft:()=>assert.fail('Clean baseline must not propose a change.')});
 assert.equal(result.status,'already-passing');assert.equal(result.patch,null);
});
test('working copy edits outside the pinned function are never evaluated',async()=>{
 const result=await runWebRepairPilot({source:'throw new Error("not formatter");\n'+fixture,revision,draft:()=>correct});
 assert.equal(result.status,'passed');
});
