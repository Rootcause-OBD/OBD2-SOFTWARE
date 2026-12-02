import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverOutputBudget} from './output-budget.mjs';
const message=(stop_reason,content)=>({type:'message',stop_reason,content});
const text=value=>({type:'text',text:value});
const tool={type:'tool_use',id:'tool_1',name:'Edit',input:{file:'test.txt'}};
const thinking={type:'thinking',thinking:'not user-visible'};
function fixture(opts={}) {
 const calls=[], events=[];
 const args={payload:{max_tokens:2400},input:{workload:'manual',allowPartialResponse:true,retryOutputLimit:true},deadline:100000,now:()=>0,
   request:async(p,t)=>{calls.push([p.max_tokens,t]);return opts.reply??message('end_turn',[text('Complete answer')]);},
   onLimit:async()=>events.push('limit'),onRetry:async()=>events.push('retry'),onError:async e=>events.push(e.message),...opts};
 return {calls,events,args};
}
test('normal response ships unchanged without a retry',async()=>{const {calls,args}=fixture(),r=message('end_turn',[text('OK')]);assert.equal(await recoverOutputBudget(r,args),r);assert.equal(calls.length,0);});
test('output-length cutoff gets one bounded retry with a larger budget',async()=>{const x=fixture();assert.equal((await recoverOutputBudget(message('max_tokens',[thinking]),x.args)).content[0].text,'Complete answer');assert.deepEqual(x.calls,[[4800,90000]]);assert.deepEqual(x.events,['limit','retry']);});
test('partial plain-text fallback never returns hidden reasoning',async()=>{const x=fixture({reply:message('max_tokens',[thinking,text('Short')])});const r=await recoverOutputBudget(message('max_tokens',[thinking,text('Longer answer')]),x.args);assert.equal(r.content.length,1);assert.match(r.content[0].text,/Longer answer.*continue/s);assert.doesNotMatch(r.content[0].text,/not user-visible/);});
test('incomplete coding/tool output fails closed even if partial was requested',async()=>{const x=fixture({reply:message('max_tokens',[tool]),input:{tools:[{name:'Edit'}],allowPartialResponse:true}});await assert.rejects(recoverOutputBudget(message('max_tokens',[tool]),x.args),/response length limit/);assert.equal(x.calls.length,1);});
test('completed tool response may be used after discarding the first incomplete result',async()=>{const x=fixture({reply:message('tool_use',[tool]),input:{tools:[{name:'Edit'}]}});const r=await recoverOutputBudget(message('max_tokens',[tool]),x.args);assert.equal(r.stop_reason,'tool_use');assert.deepEqual(r.content,[tool]);});
test('structured edits never receive partial JSON after two cutoffs',async()=>{const x=fixture({reply:message('max_tokens',[text('{"edits":[')]),input:{workload:'manual',retryOutputLimit:true},payload:{max_tokens:6000}});await assert.rejects(recoverOutputBudget(message('max_tokens',[text('{')]),x.args),/response length limit/);assert.deepEqual(x.calls,[[12000,90000]]);});
test('background retains its own retry policy and no attempt exceeds the deadline',async()=>{const x=fixture({input:{workload:'background',retryOutputLimit:true}});await assert.rejects(recoverOutputBudget(message('max_tokens',[thinking]),x.args),/response length limit/);assert.equal(x.calls.length,0);const y=fixture({deadline:11000});await assert.rejects(recoverOutputBudget(message('max_tokens',[thinking]),y.args),/response length limit/);assert.equal(y.calls.length,0);});
test('real provider errors still propagate when the retry cannot produce an answer',async()=>{const error=Object.assign(Error('provider 429'),{providerStatus:429});const x=fixture({request:async()=>{throw error;}});await assert.rejects(recoverOutputBudget(message('max_tokens',[thinking]),x.args),e=>e===error);assert.deepEqual(x.events,['limit','retry','provider 429']);});
