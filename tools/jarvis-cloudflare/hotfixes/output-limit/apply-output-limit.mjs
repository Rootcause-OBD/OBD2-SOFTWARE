// Apply only to the matching deployed RootCause bundle, NOT the older Git main snapshot.
const replaceOnce = (source, before, after) => {
  const at = source.indexOf(before);
  if (at < 0 || source.indexOf(before, at + before.length) >= 0) throw Error('Expected one exact source anchor: ' + before.slice(0,120));
  return source.slice(0,at) + after + source.slice(at + before.length);
};
export function patchOutputLimit({model, worker, assets}) {
  model = replaceOnce(model,"import {MODEL} from './catalog.mjs';","import {MODEL} from './catalog.mjs';\nimport {recoverOutputBudget,visibleText} from './output-budget.mjs';");
  model = replaceOnce(model,"async function requestOllama(key,input,request){","async function requestOllama(key,input,request,timeout=90000){");
  model = replaceOnce(model,"signal:AbortSignal.timeout(90000)","signal:AbortSignal.timeout(timeout)");
  model = replaceOnce(model," let result;\n try{result=await requestOllama(key,ollamaInput(input),request);}catch(err){",
    " const payload=ollamaInput(input),deadline=Date.now()+105000;\n let result;\n try{result=await requestOllama(key,payload,request);}catch(err){");
  model = replaceOnce(model," if(result.stop_reason==='max_tokens'){await bump(env,'response_limit');fail(503,'GLM-5.3 reached the response length limit, not the daily usage limit. Retry with a smaller request.');}\n const response=result.content.filter(b=>b.type==='text').map(b=>b.text).join('\\n');return {...result,response,providerModel:MODEL};",
    " result=await recoverOutputBudget(result,{payload,input,deadline,\n  request:(p,timeout)=>requestOllama(key,p,request,timeout),onLimit:()=>bump(env,'response_limit'),\n  onRetry:()=>bump(env,'response_retry'),onError:error=>providerFailure(env,error.providerStatus)});\n return {...result,response:visibleText(result),providerModel:MODEL};");
  worker = replaceOnce(worker,'max_tokens:4000,workload:"manual",allowFallback:true','max_tokens:4000,workload:"manual",allowFallback:true,allowPartialResponse:true,retryOutputLimit:true');
  worker = replaceOnce(worker,'max_tokens:execute?6000:code?2400:1000,workload:"manual",allowFallback:!execute&&!b.connection',
    'max_tokens:execute?6000:code?3200:2400,workload:"manual",allowFallback:!execute&&!b.connection,allowPartialResponse:!execute,retryOutputLimit:true');
  assets = replaceOnce(assets,'${data.aiUsed} of ${data.aiLimit} daily app requests used. Ollama account usage limits also apply.','${data.aiUsed} requests today. No JARVIS daily chat cap. Ollama account and response-length limits still apply.');
  return {model,worker,assets};
}
