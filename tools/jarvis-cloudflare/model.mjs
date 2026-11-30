import {MODEL} from './catalog.mjs';

// Keep the runner's provider-neutral transcript; translate only at the AI boundary.
export function sonnetInput({messages,tools,max_tokens=2000}){
  const system=messages.filter(m=>m.role==='system').map(m=>m.content).join('\n\n');
  const turns=[];
  for(const message of messages){
    if(message.role==='system')continue;
    let role=message.role,content;
    if(role==='tool'){
      role='user';content=[{type:'tool_result',tool_use_id:message.tool_call_id,content:message.content||''}];
    }else if(role==='assistant'&&Array.isArray(message.provider_content)){
      // Includes signed thinking/progress blocks: do not reconstruct or redact them.
      content=message.provider_content;
    }else{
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
  return {system,messages:turns,max_tokens,thinking:{type:'between_tools'},output_config:{effort:'medium'},
    ...(tools?.length?{tools:tools.map(t=>({name:t.name,description:t.description,input_schema:t.parameters}))}:{})};
}

export function modelError(error){
  // Classify provider diagnostics, but never return raw errors that can contain credentials.
  const detail=String(error?.message||error||'');
  if(/credit|balance|billing|payment|\b402\b|2044|no.*(?:credential|key)|credential.*(?:missing|not found)/i.test(detail))
    return Object.assign(Error('Claude Sonnet needs AI Gateway credits. Add credits in the Rootcause Cloudflare account, then retry or continue this workflow.'),{status:503});
  if(/429|rate.?limit|quota/i.test(detail))return Object.assign(Error('Claude Sonnet capacity or quota was reached. Retry or continue when capacity is available.'),{status:503});
  if(/400|invalid_request|unsupported|schema|tool_use|tool_result/i.test(detail))return Object.assign(Error('Claude Sonnet rejected the model context. The workflow checkpoint is preserved for diagnosis.'),{status:502});
  return Object.assign(Error('Claude Sonnet is temporarily unavailable. Retry or continue from the saved workflow checkpoint.'),{status:503});
}

export async function runModel(env,input){
  if(!env.AI)throw Object.assign(Error('The Cloudflare AI binding is not connected.'),{status:503});
  let result;
  try{result=await env.AI.run(MODEL,sonnetInput(input));}catch(error){throw modelError(error);}
  // Some gateways return errors in a successful HTTP envelope.
  if(result?.error||result?.success===false)throw modelError(Error(JSON.stringify(result.error||result.errors||{})));
  const response=Array.isArray(result?.content)?result.content.filter(b=>b.type==='text').map(b=>b.text).join('\n'):result?.response||'';
  return {...result,response};
}
