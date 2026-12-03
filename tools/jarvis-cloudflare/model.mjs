import {manualStart,bump,backgroundAllowed,providerFailure,fallback} from './llm-control.mjs';
import {MODEL} from './catalog.mjs';
import {recoverOutputBudget,visibleText} from './output-budget.mjs';
import {unseal} from './credentials.mjs';
export const OLLAMA_ENDPOINT='https://ollama.com/v1/messages';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const savedKey=env=>env.DB?.prepare("SELECT secret FROM integrations WHERE id='ollama'").first();
export async function modelConfigured(env){return !!(env.OLLAMA_API_KEY||(await savedKey(env))?.secret);}
async function modelKey(env){
  if(env.OLLAMA_API_KEY)return env.OLLAMA_API_KEY;
  const row=await savedKey(env);
  if(!row?.secret)fail(503,'Connect your Ollama API key in Model API, then retry or continue this workflow.');
  try{return await unseal(row.secret,env.ENCRYPTION_KEY);}catch{fail(503,'The saved Ollama key could not be opened. Reconnect Ollama in Model API.');}
}

// Translate the provider-neutral runner transcript to Ollama's Anthropic API.
export function ollamaInput({messages,tools,max_tokens=2000,directAnswer=false}){
  const system=messages.filter(m=>m.role==='system').map(m=>m.content).join('\n\n');
  const turns=[];
  for(const message of messages){
    if(message.role==='system')continue;
    let role=message.role,content;
    if(role==='tool'){
      role='user';content=[{type:'tool_result',tool_use_id:message.tool_call_id,content:message.content||''}];
    }else if(role==='assistant'&&Array.isArray(message.provider_content)&&message.provider_model===MODEL){
      content=message.provider_content;
    }else{
      // Legacy Sonnet checkpoints retain visible tool evidence, not signed reasoning.
      content=message.content?[{type:'text',text:message.content}]:[];
      for(const call of message.tool_calls||[]){
        const fn=call.function||call;
        content.push({type:'tool_use',id:call.id,name:fn.name,input:typeof fn.arguments==='string'?JSON.parse(fn.arguments):fn.arguments||{}});
      }
    }
    if(!content.length)continue;
    if(turns.at(-1)?.role===role)turns.at(-1).content.push(...content);
    else turns.push({role,content:[...content]});
  }
  return {model:MODEL,system,messages:turns,max_tokens,stream:false,...(directAnswer&&!tools?.length?{thinking:{type:'disabled'}}:{thinking:{type:'enabled'},output_config:{effort:'low'}}),
    ...(tools?.length?{tools:tools.map(t=>({name:t.name,description:t.description,input_schema:t.parameters}))}:{})};
}

export function modelError(error){
  const detail=String(error?.message||error||'');
  const status=error?.providerStatus;
  if(status===401||status===403)return Object.assign(Error('Ollama rejected the API key. Reconnect Ollama in Model API with a valid cloud API key.'),{status:503});
  if(status===402||/credit|balance|billing|payment/i.test(detail))return Object.assign(Error('Ollama Cloud needs available usage or credits. Check your Ollama account, then retry or continue this workflow.'),{status:503});
  if(status===429||/rate.?limit|quota/i.test(detail))return Object.assign(Error('Ollama Cloud capacity or quota was reached. Retry or continue when capacity is available.'),{status:503});
  if(status===400||/invalid_request|unsupported|schema|tool_use|tool_result/i.test(detail))return Object.assign(Error('Ollama rejected the model context. The workflow checkpoint is preserved for diagnosis.'),{status:502});
  if(status===404)return Object.assign(Error('Kimi K2.7 Code is unavailable through Ollama Cloud. Check model access in your Ollama account.'),{status:503});
  return Object.assign(Error('Ollama Cloud is temporarily unavailable. Retry or continue from the saved workflow checkpoint.'),{status:503});
}
async function requestOllama(key,input,request,timeout=90000){
  let response;
  try{response=await request(OLLAMA_ENDPOINT,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','anthropic-version':'2023-06-01'},body:JSON.stringify(input),redirect:'manual',signal:AbortSignal.timeout(timeout)});}catch{throw Object.assign(modelError(Error('network')),{transportFailure:true});}
  if(!response.ok){await response.body?.cancel();throw Object.assign(modelError({providerStatus:response.status}),{providerStatus:response.status});}
  const reader=response.body?.getReader();if(!reader)throw modelError(Error('empty response'));
  const chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>1000000){await reader.cancel();fail(502,'Ollama returned an oversized response.');}chunks.push(value);}}catch(error){if(error.status)throw error;throw Object.assign(modelError(Error('network')),{transportFailure:true});}
  const bytes=new Uint8Array(size);let offset=0;for(const part of chunks){bytes.set(part,offset);offset+=part.length;}
  let result;try{result=JSON.parse(new TextDecoder().decode(bytes));}catch{fail(502,'Ollama returned an invalid response.');}
  if(result.error||result.type==='error')throw modelError(Error(JSON.stringify(result.error||{})));
  if(!Array.isArray(result.content)||result.type!=='message')fail(502,'Ollama returned an invalid message.');
  return result;
}
export async function inspectOllama(key,request=fetch){
  if(typeof key!=='string'||!key.trim()||key.length>1000||/[\s\u0000-\u001f]/.test(key))fail(400,'Enter a valid Ollama cloud API key.');
  const check=await requestOllama(key,ollamaInput({messages:[{role:'user',content:'Connection check. Reply OK only.'}],max_tokens:256,directAnswer:true}),request,24000);
  if(!visibleText(check).trim())fail(503,'Kimi K2.7 Code returned no visible text during the connection check. Check available model access and try again.');
  return {provider:'ollama',scope:{model:MODEL},fetchedAt:new Date().toISOString(),result:{model:MODEL,verified:true,tools:'Anthropic-compatible function calling'}};
}
export async function runModel(env,input,request=fetch){
 if(input.workload==='background'&&!await backgroundAllowed(env))fail(429,'Background AI deferred to prioritise chat or provider cooldown.');
 if(input.workload==='manual')await manualStart(env);else await bump(env,input.workload==='background'?'background':'runner_or_agent');
 const mayFallback=input.allowFallback===true&&!input.tools?.length;
 const direct=input.chatFastPath===true&&input.workload==='manual'&&input.allowPartialResponse===true&&mayFallback;
 const useFallback=async()=>{const response=await fallback(env,input.messages,input.max_tokens);return {response,providerModel:'cloudflare-llama-3.3-70b',content:[{type:'text',text:response}]};};
 let key;try{key=await modelKey(env);}catch(error){if(mayFallback&&input.workload==='manual'&&env.AI&&error.status===503){try{return await useFallback();}catch{}}throw error;}
 const readOnlyReview=input.readOnlyReview===true&&input.workload==='manual'&&input.allowPartialResponse===true&&!input.tools?.length;
 const recoverReview=readOnlyReview&&mayFallback;
 const budget=Number.isFinite(input.timeBudgetMs)?Math.min(105000,Math.max(10000,input.timeBudgetMs)):105000;
 const payload=ollamaInput({...input,directAnswer:direct||readOnlyReview}),deadline=Date.now()+budget;
 let result;
 try{result=await requestOllama(key,payload,request,Math.min(budget,direct?24000:90000));}catch(err){
  await providerFailure(env,err.providerStatus);
  if(mayFallback&&([402,429,500,502,503,504].includes(err.providerStatus)||((direct||recoverReview)&&(err.transportFailure||err.providerStatus===400)))){
   try{return await useFallback();}catch{if(direct)throw Object.assign(err,{code:'NO_VISIBLE_OUTPUT'});throw err;}
  }throw err;
 }
 try{result=await recoverOutputBudget(result,{payload,input:direct?{...input,retryOutputLimit:false}:input,deadline,
  request:(p,timeout)=>requestOllama(key,p,request,timeout),onLimit:()=>bump(env,'response_limit'),
  onRetry:()=>bump(env,'response_retry'),onError:error=>providerFailure(env,error.providerStatus)});
 }catch(error){if((!direct&&!recoverReview)||error.code!=='OUTPUT_LENGTH')throw error;try{return await useFallback();}catch{throw error;}}
 const response=visibleText(result);
 if(!response.trim()&&!input.tools?.length&&input.workload==='manual'){
  if(direct||recoverReview){try{return await useFallback();}catch{}}
  throw Object.assign(Error('The model did not produce a visible reply.'),{status:503,code:'NO_VISIBLE_OUTPUT'});
 }
 return {...result,response,providerModel:MODEL};
}
