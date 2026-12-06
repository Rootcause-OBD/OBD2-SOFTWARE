import {EXTRA_IDS,extraConfig,inspectExtra} from './business-connections.mjs';
import {inspectOllama} from './model.mjs';
import {MODEL,isModelId} from './catalog.mjs';
export const IDS=['ollama','cloudflare','neon','linear','resend',...EXTRA_IDS];
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
const label=x=>String(x??'').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,160);
export function configFor(id,value){if(id==='ollama')return {model:isModelId(value)?value:MODEL};if(EXTRA_IDS.includes(id))return extraConfig(id,value);if(!IDS.includes(id))fail(400,'Unsupported connection.');if(id==='cloudflare')return {account:'1b9ba67df90672e56eef56837ee8d176'};const v=String(value??'').trim();if(id==='neon'?!/^[a-z0-9][a-z0-9-]{2,79}$/.test(v):!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v))fail(400,'Enter the exact authorized resource ID.');return {resource:v};}
export async function inspectConnection(id,cfg,secret,request=fetch){if(id==='ollama')return inspectOllama(secret,request,cfg?.model);if(EXTRA_IDS.includes(id))return inspectExtra(id,cfg,secret,request);if(typeof secret!=='string'||!secret.trim()||secret.length>1000||/[\r\n]/.test(secret))fail(400,'Scoped credential required.');cfg=configFor(id,cfg?.resource);let url,opts={method:'GET',headers:{Authorization:'Bearer '+secret,Accept:'application/json'},redirect:'manual',signal:AbortSignal.timeout(12000)};
if(id==='cloudflare')url='https://api.cloudflare.com/client/v4/accounts/'+cfg.account+'/workers/scripts/jarvis-rootcause/deployments';
if(id==='neon')url='https://console.neon.tech/api/v2/projects/'+encodeURIComponent(cfg.resource);
if(id==='resend')url='https://api.resend.com/domains/'+encodeURIComponent(cfg.resource);
if(id==='linear'){url='https://api.linear.app/graphql';opts.method='POST';opts.headers.Authorization=secret;opts.headers['Content-Type']='application/json';opts.body=JSON.stringify({query:'query RootCauseTeam($id:String!){team(id:$id){id name issues(first:10){nodes{identifier state{name}} pageInfo{hasNextPage}}}}',variables:{id:cfg.resource}});}
let r;try{r=await request(url,opts)}catch{fail(502,'Provider unavailable.');}if(!r.ok)fail(r.status===429?429:502,'Provider HTTP '+r.status+'. Check credential, scope and resource.');let d;try{d=await r.json()}catch{fail(502,'Invalid provider response.');}
let result;if(id==='cloudflare'){if(!d.success||!Array.isArray(d.result?.deployments))fail(502,'Unverified Worker deployment response.');result={worker:'jarvis-rootcause',deploymentsSample:d.result.deployments.slice(0,5).map(x=>({createdOn:label(x.created_on)})),sampleLimit:5};}
if(id==='neon'){if(d.project?.id!==cfg.resource)fail(502,'Project identity mismatch.');result={project:label(d.project.name),region:label(d.project.region_id)};}
if(id==='resend'){if(d.id!==cfg.resource)fail(502,'Domain identity mismatch.');result={domain:label(d.name),status:label(d.status),region:label(d.region)};}
if(id==='linear'){const t=d.data?.team;if(d.errors?.length||t?.id!==cfg.resource||!Array.isArray(t.issues?.nodes))fail(502,'Team identity mismatch.');result={team:label(t.name),issues:t.issues.nodes.slice(0,10).map(x=>({identifier:label(x.identifier),status:label(x.state?.name)})),more:!!t.issues.pageInfo?.hasNextPage};}return {provider:id,scope:cfg,fetchedAt:new Date().toISOString(),result};}
