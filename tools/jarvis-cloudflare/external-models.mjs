// These providers are single-turn text chat, not agent, repo, workflow, or connector backends.
const config={
 openai:{label:'OpenAI',origin:'https://api.openai.com',path:'/v1/responses',model:/^(?:gpt-|o[1-9](?:-|$))[a-z0-9_.-]*$/i,key:/^sk-(?!ant-)[A-Za-z0-9_-]{12,}$/},
 anthropic:{label:'Anthropic',origin:'https://api.anthropic.com',path:'/v1/messages',model:/^claude-[a-z0-9_.-]+$/i,key:/^sk-ant-[A-Za-z0-9_-]{12,}$/},
};
export const externalProvider=id=>typeof id==='string'&&Object.hasOwn(config,id);
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export function externalModelConfig(id,model,key){
 if(!externalProvider(id))fail(400,'Choose OpenAI or Anthropic.');
 const provider=config[id],value=typeof model==='string'?model.trim():'';
 if(value.length>100||!provider.model.test(value))fail(400,'Enter a '+provider.label+' text model ID.');
 if(typeof key!=='string'||key.length>500||!provider.key.test(key))fail(400,'Enter a scoped '+provider.label+' API key in Model API, not in chat.');
 return {model:value,label:provider.label};
}
export function hasExternalSecret(text){return /\bsk-(?:ant-)?[a-z0-9_-]{12,}\b|\b(?:gh[pousr]_|github_pat_)[a-z0-9_-]{12,}\b/i.test(text);}
async function providerJson(response,label){
 if(!response.ok){
  await response.body?.cancel();
  if([401,403].includes(response.status))fail(409,label+' rejected the credential or permission. Check Model API.');
  if(response.status===404)fail(409,label+' model was not found or is not available to this key.');
  if([402,429].includes(response.status))fail(429,label+' reported a limit or billing issue. No other provider was tried.');
  fail(502,label+' could not complete the request. No other provider was tried.');
 }
 if(!response.body)fail(502,label+' returned no data.');
 const reader=response.body.getReader(),decoder=new TextDecoder();let size=0,body='';
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>384000){await reader.cancel();fail(502,label+' response exceeded the size limit.');}body+=decoder.decode(value,{stream:true});}return JSON.parse(body+decoder.decode());}
 catch(e){if(e.status)throw e;fail(502,label+' returned invalid or incomplete data.');}
}
async function call(id,key,path,payload,request){
 const c=config[id],headers=id==='openai'?{Authorization:'Bearer '+key}:{'x-api-key':key,'anthropic-version':'2023-06-01'};
 let response;
 try{response=await request(c.origin+path,{method:payload?'POST':'GET',headers:{...headers,Accept:'application/json',...(payload?{'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{}),redirect:'manual',signal:AbortSignal.timeout(payload?30000:10000)});}
 catch{fail(502,c.label+' could not be reached. No other provider was tried.');}
 return providerJson(response,c.label);
}
export async function verifyExternalModel(id,model,key,request=fetch){
 const chosen=externalModelConfig(id,model,key);
 const details=await call(id,key,'/v1/models/'+encodeURIComponent(chosen.model),null,request);
 if(!details||typeof details.id!=='string'||details.id.length>100||!config[id].model.test(details.id)||(id==='openai'&&details.id!==chosen.model))fail(502,'The provider did not return the requested model.');
 return {...chosen,model:details.id};
}
export async function externalReply(id,model,key,text,request=fetch){
 const chosen=externalModelConfig(id,model,key);
 if(typeof text!=='string'||!text.trim()||text.length>4000||hasExternalSecret(text))fail(400,'Use a plain text message without API keys.');
 const instructions='Reply to the supplied message only. You have no tools, repository access, private business data, or authority to act. Say when something cannot be verified.';
 const payload=id==='openai'?{model:chosen.model,input:text,instructions,max_output_tokens:800,store:false}:{model:chosen.model,system:instructions,max_tokens:800,messages:[{role:'user',content:text}]};
 const result=await call(id,key,config[id].path,payload,request);
 const blocks=id==='openai'?(Array.isArray(result.output)?result.output.flatMap(m=>m.type==='message'&&Array.isArray(m.content)?m.content:[]):[]):(Array.isArray(result.content)?result.content:[]);
 const allowed=id==='openai'?['output_text','refusal']:['text'];
 const response=blocks.filter(b=>b&&allowed.includes(b.type)).map(b=>b.text??b.refusal).filter(s=>typeof s==='string').join('\n').trim();
 if(!response)fail(502,chosen.label+' returned no readable text. No other provider was tried.');
 if(id==='openai'&&!['completed','incomplete'].includes(result.status))fail(502,'OpenAI did not complete a text response.');
 if(id==='anthropic'&&!['end_turn','max_tokens','stop_sequence','refusal'].includes(result.stop_reason))fail(502,'Anthropic did not complete a text response.');
 const clipped=result.status==='incomplete'||result.stop_reason==='max_tokens';
 return {response:response.slice(0,12000)+(clipped?'\n\n[The provider reached its output limit.]':''),label:chosen.label,model:chosen.model};
}
