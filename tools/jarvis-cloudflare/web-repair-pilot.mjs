// Bounded experiment for one presentation-only RootCause formatter.
// This is an offline rehearsal, not part of the production runner or chat APIs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

export const FILE = 'apps/web/src/lib/format.ts';
export const CHECK = 'rootcause-web-format-bytes';
export const BASE_GUARD = 'if (n === null || n === undefined || !Number.isFinite(n)) return "—";';
const candidates = new Set([
  'if (n === null || n === undefined || !Number.isFinite(n) || n <= 0) return "—";',
  'if (n === null || n === undefined || !Number.isFinite(n) || n < 0) return "—";',
]);
const scenarios = Object.freeze([
  { id: 'negative-shows-unknown', value: -1, expected: '—' },
  { id: 'zero-is-a-real-reading', value: 0, expected: '0 B' },
  { id: 'normal-bytes', value: 900, expected: '900 B' },
  { id: 'normal-kilobytes', value: 348160, expected: '340 KB' },
  { id: 'unknown-stays-unknown', value: null, expected: '—' },
]);
const allowedIds = new Set(scenarios.map(test => test.id));
function validateText(source) {
  if(typeof source !== 'string' || source.length > 12000) throw Error('Expected the approved formatter source.');
  // Accept exactly the three fixed expressions in the known formatter. Never
  // evaluate the other functions, project hooks, dependencies or proposed shell.
  const block = /export function formatBytes\(n: number \| null \| undefined\): string \{\n  (.+)\n  if \(n >= 1024 \* 1024\) return `\$\{\(n \/ \(1024 \* 1024\)\)\.toFixed\(1\)\} MB`;\n  if \(n >= 1024\) return `\$\{Math.round\(n \/ 1024\)\} KB`;\n  return `\$\{n\} B`;\n\}/g;
  const blocks = [...source.matchAll(block)];
  if(blocks.length!==1 || !(blocks[0][1]===BASE_GUARD||candidates.has(blocks[0][1]))) throw Error('Formatter changed; pilot must be reviewed before use.');
  return { block: blocks[0][0], guard: blocks[0][1] };
}
export async function verifyFormat(source) {
 const {block}=validateText(source);
 const js=stripTypeScriptTypes(block);
 // Execution is limited to the allowlisted pure formatter matched above.
 const {formatBytes}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
 return scenarios.filter(t=>formatBytes(t.value)!==t.expected).map(t=>t.id);
}
function verifiedFailures(failures){
 if(!Array.isArray(failures)||failures.length>scenarios.length||failures.some(id=>!allowedIds.has(id))||new Set(failures).size!==failures.length)throw Error('Unverified or out-of-scope check result.');
 return [...failures];
}
export async function runWebRepairPilot({ revision, source, draft, verify=verifyFormat }) {
 if(!/^[a-f0-9]{40}$/.test(revision))throw Error('An exact Git revision is required.');
 if(validateText(source).guard!==BASE_GUARD || source.split(BASE_GUARD).length!==2)throw Error('The pinned formatter no longer matches the approved starting point.');
 const baseline=verifiedFailures(await verify(source));
 const attempts=[];
 let failures=baseline;
 if(!failures.length)return {revision,check:CHECK,status:'already-passing',baseline,attempts,patch:null,published:false};
 for(let number=1;number<=2;number++){
  const guard=await draft(Object.freeze({revision,file:FILE,find:BASE_GUARD,attempt:number,failedChecks:Object.freeze([...failures])}));
  if(!candidates.has(guard))throw Error('Proposed change is outside this approved formatter pilot.');
  if(attempts.some(r=>r.guard===guard))return {revision,check:CHECK,status:'no-new-change',baseline,attempts,patch:null,published:false};
  const edited=source.replace(BASE_GUARD,guard);
  failures=verifiedFailures(await verify(edited));
  attempts.push({number,guard,failedChecks:failures});
  if(!failures.length)return {revision,check:CHECK,status:'passed',baseline,attempts,patch:{path:FILE,find:BASE_GUARD,replace:guard},published:false};
 }
 return {revision,check:CHECK,status:'failed',baseline,attempts,patch:null,published:false};
}
// Deterministic demo: the first possible fix also hides zero. The second is
// selected only once the real, independent zero-value check reports failure.
export async function rehearsal({ root, revision }) {
 if(typeof root!=="string" || !/^[a-f0-9]{40}$/.test(revision))throw Error("A checkout and exact Git revision are required.");
 const source=execFileSync('git',['-C',root,'show',revision+':'+FILE],{encoding:'utf8',timeout:10000,maxBuffer:20000,env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}});
 return runWebRepairPilot({revision,source,draft:({attempt,failedChecks})=>{
  if(attempt===1&&failedChecks.includes('negative-shows-unknown'))return [...candidates][0];
  if(attempt===2&&failedChecks.includes('zero-is-a-real-reading'))return [...candidates][1];
  return null;
 }});
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [root,revision]=process.argv.slice(2);
 assert.match(revision??'',/^[a-f0-9]{40}$/);
 const result=await rehearsal({root,revision});
 console.log(JSON.stringify(result,null,2));
 if(result.status==='failed'||result.status==='no-new-change')process.exitCode=1;
}
