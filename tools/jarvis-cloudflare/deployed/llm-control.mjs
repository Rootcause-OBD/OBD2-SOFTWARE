const day=()=>new Date().toISOString().slice(0,10);
export async function bump(env,kind){await env.DB.prepare('INSERT INTO llm_daily(day,kind,count) VALUES(?,?,1) ON CONFLICT(day,kind) DO UPDATE SET count=count+1').bind(day(),kind).run();}
async function setMax(env,key,value){await env.DB.prepare('INSERT INTO llm_control(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=MAX(value,excluded.value)').bind(key,value).run();}
export async function manualStart(env){await setMax(env,'manual_until',Date.now()+10*60000);await bump(env,'manual');}
export async function backgroundAllowed(env){const r=await env.DB.prepare("SELECT MAX(value) AS until FROM llm_control WHERE key IN ('manual_until','cooldown_until')").first();return Number(r?.until||0)<=Date.now();}
export async function providerFailure(env,status){await bump(env,'provider_error');if(status===429||status===402){await bump(env,'provider_quota');await setMax(env,'cooldown_until',Date.now()+60*60000);}}
export async function stats(env){const [a,b]=await Promise.all([env.DB.prepare('SELECT kind,count FROM llm_daily WHERE day=?').bind(day()).all(),env.DB.prepare('SELECT key,value FROM llm_control').all()]);return {day:day(),...Object.fromEntries(a.results.map(x=>[x.kind,x.count])),...Object.fromEntries(b.results.map(x=>[x.key,x.value]))};}
export async function fallback(env,messages,maxTokens){
 if(!env.AI||messages.some(m=>!['system','user','assistant'].includes(m.role)||typeof m.content!=='string')||JSON.stringify(messages).length>45000)throw Error('Fallback unavailable for this request.');
 const claim=await env.DB.prepare("INSERT INTO llm_daily(day,kind,count) VALUES(?,'fallback',1) ON CONFLICT(day,kind) DO UPDATE SET count=count+1 RETURNING count").bind(day()).first();
 try{const r=await env.AI.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast',{messages,max_tokens:Math.min(maxTokens||1800,2000)});if(typeof r.response!=='string'||!r.response.trim())throw Error('No fallback response');return r.response+'\n\n[Answered by Cloudflare Workers AI fallback — Llama 3.3 70B; no execution performed.]';}catch(e){await bump(env,'fallback_error');throw e;}
}
