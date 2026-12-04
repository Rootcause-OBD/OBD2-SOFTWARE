import {manualStart,bump,backgroundAllowed,providerFailure,fallback} from './llm-control.mjs';
import {MODEL,modelLabel,isModelId} from './catalog.mjs';
import {recoverOutputBudget,visibleText} from './output-budget.mjs';
import {unseal} from './credentials.mjs';
export const OLLAMA_ENDPOINT='https://ollama.com/v1/messages';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const savedKey=env=>env.DB?.prepare("SELECT secret FROM integrations WHERE id='ollama'").first();
// The active model: the owner's saved selection, else the default. Never throws.
export async function resolveModel(env){try{const row=await env.DB?.prepare("SELECT config FROM integrations WHERE id='ollama'").first();const m=row?.config&&JSON.parse(row.config).model;return isModelId(m)?m:MODEL;}catch{return MODEL;}}
export async function modelConfigured(env){return !!(env.OLLAMA_API_KEY||(await savedKey(env))?.secret);}
async function modelKey(env){
  if(env.OLLAMA_API_KEY)return env.OLLAMA_API_KEY;
  const row=await savedKey(env);
  if(!row?.secret)fail(503,'Connect your Ollama API key in Model API, then retry or continue this workflow.');
  try{return await unseal(row.secret,env.ENCRYPTION_KEY);}catch{fail(503,'The saved Ollama key could not be opened. Reconnect Ollama in Model API.');}
}

// Translate the provider-neutral runner transcript to Ollama's Anthropic API.
export function ollamaInput({messages,tools,max_tokens=2000,directAnswer=false,model=MODEL}){
  const system=messages.filter(m=>m.role==='system').map(m=>m.content).join('\n\n');
  const turns=[];
  for(const message of messages){
    if(message.role==='system')continue;
    let role=message.role,content;
    if(role==='tool'){
      role='user';content=[{type:'tool_result',tool_use_id:message.tool_call_id,content:message.content||''}];
    }else if(role==='assistant'&&Array.isArray(message.provider_content)&&message.provider_model===model){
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
  return {model,system,messages:turns,max_tokens,stream:false,...(directAnswer&&!tools?.length?{thinking:{type:'disabled'}}:{thinking:{type:'enabled'},output_config:{effort:'low'}}),
    ...(tools?.length?{tools:tools.map(t=>({name:t.name,description:t.description,input_schema:t.parameters}))}:{})};
}

export function modelError(error,label='the selected model'){
  const detail=String(error?.message||error||'');
  const status=error?.providerStatus;
  if(status===401||status===403)return Object.assign(Error('Ollama rejected the API key. Reconnect Ollama in Model API with a valid cloud API key.'),{status:503});
  if(status===402||/credit|balance|billing|payment/i.test(detail))return Object.assign(Error('Ollama Cloud needs available usage or credits. Check your Ollama account, then retry or continue this workflow.'),{status:503});
  if(status===429||/rate.?limit|quota/i.test(detail))return Object.assign(Error('Ollama Cloud capacity or quota was reached. Retry or continue when capacity is available.'),{status:503});
  if(status===400||/invalid_request|unsupported|schema|tool_use|tool_result/i.test(detail))return Object.assign(Error('Ollama rejected the model context. The workflow checkpoint is preserved for diagnosis.'),{status:502});
  if(status===404)return Object.assign(Error(label+' is unavailable through Ollama Cloud. Check model access in your Ollama account, or pick another model in Model API.'),{status:503});
  return Object.assign(Error('Ollama Cloud is temporarily unavailable. Retry or continue from the saved workflow checkpoint.'),{status:503});
}
// Streaming reads Anthropic-style SSE events and rebuilds the same message object
// a non-streamed request returns. Visible text is forwarded as it arrives; tool
// input is only parsed once its block is complete, and an unterminated stream is
// a transport failure (never a usable tool call).
// In-stream provider errors arrive after HTTP 200, so map their type to the status
// the same failure would have had as an HTTP response.
const STREAM_ERROR_STATUS={invalid_request_error:400,authentication_error:401,permission_error:403,not_found_error:404,rate_limit_error:429,api_error:500,overloaded_error:503};
export async function readOllamaStream(response,onText,{idle=null,onAbort=()=>{}}={}){
  const reader=response.body?.getReader();if(!reader)throw modelError(Error('empty response'));
  const decoder=new TextDecoder();const blocks=[];let message={type:'message',content:[]},stop=null,complete=false,buffer='',size=0,shown=false,timer=null;
  const visible=()=>blocks.filter(b=>b?.type==='text').map(b=>b.text||'').join('\n');
  const emit=t=>{if(!t)return;shown=true;try{onText(t);}catch{}};
  const handle=data=>{
    let event;try{event=JSON.parse(data);}catch{fail(502,'Ollama returned an invalid stream event.');}
    switch(event.type){
      case 'message_start':message={...event.message,type:'message',content:[]};break;
      case 'content_block_start':{const block={...(event.content_block||{})};if(block.type==='text'){if(blocks.some(b=>b?.type==='text'))emit('\n');block.text=block.text||'';emit(block.text);}if(block.type==='tool_use')block.partial='';blocks[event.index]=block;break;}
      case 'content_block_delta':{const block=blocks[event.index],delta=event.delta||{};if(!block)fail(502,'Ollama returned an invalid stream event.');
        if(delta.type==='text_delta'){block.text=(block.text||'')+(delta.text||'');emit(delta.text||'');}
        else if(delta.type==='thinking_delta')block.thinking=(block.thinking||'')+(delta.thinking||'');
        else if(delta.type==='signature_delta')block.signature=(block.signature||'')+(delta.signature||'');
        else if(delta.type==='input_json_delta')block.partial=(block.partial||'')+(delta.partial_json||'');break;}
      case 'content_block_stop':{const block=blocks[event.index];if(block?.type==='tool_use'){const raw=block.partial;delete block.partial;if(raw){try{block.input=JSON.parse(raw);}catch{block.input={};block.incomplete=true;}}else block.input=block.input||{};}break;}
      case 'message_delta':stop=event.delta?.stop_reason??stop;break;
      case 'message_stop':complete=true;break;
      case 'error':{const status=STREAM_ERROR_STATUS[event.error?.type]||502;throw Object.assign(modelError({message:JSON.stringify(event.error||{}),providerStatus:status}),{providerStatus:status});}
      default:break;
    }
  };
  const resetIdle=()=>{if(!idle)return;clearTimeout(timer);timer=setTimeout(()=>{onAbort();reader.cancel().catch(()=>{});},idle);};
  try{
    resetIdle();
    while(true){
      let part;try{part=await reader.read();}catch{throw Object.assign(modelError(Error('network')),{transportFailure:true});}
      if(part.done)break;resetIdle();size+=part.value.length;
      if(size>4000000){await reader.cancel().catch(()=>{});fail(502,'Ollama returned an oversized response.');}
      buffer+=decoder.decode(part.value,{stream:true});
      let cut;while((cut=buffer.search(/\r?\n\r?\n/))>=0){
        const raw=buffer.slice(0,cut);buffer=buffer.slice(cut).replace(/^\r?\n\r?\n/,'');
        const data=raw.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).replace(/^ /,'')).join('\n');
        if(data&&data!=='[DONE]')handle(data);
      }
    }
  }catch(error){throw Object.assign(error.transportFailure||error.status?error:modelError(Error('network')),{transportFailure:true,partialText:visible(),streamedText:shown});}
  finally{clearTimeout(timer);}
  if(!complete)throw Object.assign(modelError(Error('incomplete stream')),{transportFailure:true,partialText:visible(),streamedText:shown});
  const content=blocks.filter(Boolean);
  if(content.some(b=>b.incomplete)&&stop!=='max_tokens')fail(502,'Ollama returned an incomplete tool call.');
  return {...message,content,stop_reason:stop??message.stop_reason??null};
}
async function requestOllama(key,input,request,timeout=90000,stream=null){
  let response;const controller=new AbortController();const overall=setTimeout(()=>controller.abort(),timeout);
  let firstByte=stream?.idle?setTimeout(()=>controller.abort(),stream.idle):null,capped=stream?.cap?setTimeout(()=>controller.abort(),stream.cap):null;
  const body=stream?{...input,stream:true}:input;
  try{
    try{response=await request(OLLAMA_ENDPOINT,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','anthropic-version':'2023-06-01',...(stream?{Accept:'text/event-stream'}:{})},body:JSON.stringify(body),redirect:'manual',signal:controller.signal});}catch{throw Object.assign(modelError(Error('network')),{transportFailure:true});}
    clearTimeout(firstByte);firstByte=null;
    if(!response.ok){await response.body?.cancel();throw Object.assign(modelError({providerStatus:response.status}),{providerStatus:response.status});}
    if(stream&&/text\/event-stream/i.test(response.headers.get('content-type')||'')){clearTimeout(capped);capped=null;return await readOllamaStream(response,stream.onText,{idle:stream.idle,onAbort:()=>controller.abort()});}
    const reader=response.body?.getReader();if(!reader)throw modelError(Error('empty response'));
    const chunks=[];let size=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>1000000){await reader.cancel();fail(502,'Ollama returned an oversized response.');}chunks.push(value);}}catch(error){if(error.status)throw error;throw Object.assign(modelError(Error('network')),{transportFailure:true});}
    const bytes=new Uint8Array(size);let offset=0;for(const part of chunks){bytes.set(part,offset);offset+=part.length;}
    let result;try{result=JSON.parse(new TextDecoder().decode(bytes));}catch{fail(502,'Ollama returned an invalid response.');}
    if(result.error||result.type==='error')throw modelError(Error(JSON.stringify(result.error||{})));
    if(!Array.isArray(result.content)||result.type!=='message')fail(502,'Ollama returned an invalid message.');
    // A provider that ignores stream:true still delivers its complete text once.
    if(stream){const t=visibleText(result);if(t)try{stream.onText(t);}catch{}}
    return result;
  }finally{clearTimeout(overall);clearTimeout(firstByte);clearTimeout(capped);}
}
export async function inspectOllama(key,request=fetch,model=MODEL){
  if(!isModelId(model))fail(400,'Enter a valid model name.');
  if(typeof key!=='string'||!key.trim()||key.length>1000||/[\s\u0000-\u001f]/.test(key))fail(400,'Enter a valid Ollama cloud API key.');
  let check;try{check=await requestOllama(key,ollamaInput({messages:[{role:'user',content:'Connection check. Reply OK only.'}],max_tokens:256,directAnswer:true,model}),request,24000);}catch(error){throw modelError(error,modelLabel(model));}
  if(!visibleText(check).trim())fail(503,modelLabel(model)+' returned no visible text during the connection check. Check available model access and try again.');
  return {provider:'ollama',scope:{model},fetchedAt:new Date().toISOString(),result:{model,label:modelLabel(model),verified:true,tools:'Anthropic-compatible function calling'}};
}
export async function runModel(env,input,request=fetch){
 if(input.workload==='background'&&!await backgroundAllowed(env))fail(429,'Background AI deferred to prioritise chat or provider cooldown.');
 const model=isModelId(input.model)?input.model:await resolveModel(env);
 if(input.workload==='manual')await manualStart(env);else await bump(env,input.workload==='background'?'background':'runner_or_agent');
 const mayFallback=input.allowFallback===true&&!input.tools?.length;
 const direct=input.chatFastPath===true&&input.workload==='manual'&&input.allowPartialResponse===true&&mayFallback;
 // Streaming forwards visible text only; tool requests, patches and structured
 // output are always read whole and validated before anything is used.
 const stream=typeof input.onText==='function'&&!input.tools?.length?{onText:input.onText,idle:30000}:null;
 const reset=()=>{try{input.onReset?.();}catch{}};
 const useFallback=async()=>{const response=await fallback(env,input.messages,input.max_tokens);if(stream){reset();try{stream.onText(response);}catch{}}return {response,providerModel:'cloudflare-llama-3.3-70b',content:[{type:'text',text:response}]};};
 const interrupted=err=>stream&&err?.transportFailure&&input.workload==='manual'&&input.allowPartialResponse===true&&String(err.partialText||'').trim()?{type:'message',stop_reason:'interrupted',content:[{type:'text',text:String(err.partialText).trimEnd()+'\n\n[The model connection was interrupted before this reply finished. Ask me to continue for the rest.]'}]}:null;
 let key;try{key=await modelKey(env);}catch(error){if(mayFallback&&input.workload==='manual'&&env.AI&&error.status===503){try{return await useFallback();}catch{}}throw error;}
 const readOnlyReview=input.readOnlyReview===true&&input.workload==='manual'&&input.allowPartialResponse===true&&!input.tools?.length;
 const recoverReview=readOnlyReview&&mayFallback;
 const budget=Number.isFinite(input.timeBudgetMs)?Math.min(105000,Math.max(10000,input.timeBudgetMs)):105000;
 const payload=ollamaInput({...input,model,directAnswer:direct||readOnlyReview}),deadline=Date.now()+budget;
 let result;
 // Streamed replies may run for the whole budget while text keeps arriving; an idle
 // provider still fails over quickly. Non-streamed requests keep their fixed timeouts.
 try{result=await requestOllama(key,payload,request,stream?budget:Math.min(budget,direct?24000:90000),stream&&{...stream,idle:direct?24000:stream.idle,cap:Math.min(budget,direct?24000:90000)});}catch(err){
  await providerFailure(env,err.providerStatus);
  const partial=interrupted(err);if(partial)return {...partial,response:visibleText(partial),providerModel:model,interrupted:true};
  if(mayFallback&&([402,429,500,502,503,504].includes(err.providerStatus)||((direct||recoverReview)&&(err.transportFailure||err.providerStatus===400)))){
   try{return await useFallback();}catch{if(direct)throw Object.assign(err,{code:'NO_VISIBLE_OUTPUT'});throw err;}
  }throw err;
 }
 try{result=await recoverOutputBudget(result,{payload,input:direct?{...input,retryOutputLimit:false}:input,deadline,
  request:(p,timeout)=>{if(stream)reset();return requestOllama(key,p,request,timeout,stream);},onLimit:()=>bump(env,'response_limit'),
  onRetry:()=>bump(env,'response_retry'),onError:error=>providerFailure(env,error.providerStatus)});
 }catch(error){if((!direct&&!recoverReview)||error.code!=='OUTPUT_LENGTH')throw error;try{return await useFallback();}catch{throw error;}}
 const response=visibleText(result);
 if(!response.trim()&&!input.tools?.length&&input.workload==='manual'){
  if(direct||recoverReview){try{return await useFallback();}catch{}}
  throw Object.assign(Error('The model did not produce a visible reply.'),{status:503,code:'NO_VISIBLE_OUTPUT'});
 }
 return {...result,response,providerModel:model};
}
