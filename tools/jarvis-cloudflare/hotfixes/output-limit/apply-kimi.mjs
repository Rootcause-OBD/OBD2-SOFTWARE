function switchRootCauseModel(parts){
 const expected={ "catalog.mjs":1,"assets.mjs":8,"worker.mjs":1,"model.mjs":1,"output-budget.mjs":1,"brain-planning.mjs":1 };
 const updated={};
 for(const [name,count] of Object.entries(expected)){
   const source=parts[name];if(typeof source!=="string")throw Error("Missing "+name);
   const matches=source.match(/GLM-5\.3/gi)??[];
   if(matches.length!==count)throw Error("Unexpected model references in "+name+": "+matches.length);
   updated[name]=name==="catalog.mjs"?source.replace("export const MODEL='glm-5.3';","export const MODEL='kimi-k2.7-code';"):source.replace(/GLM-5\.3/gi,"Kimi K2.7 Code");
 }
 if(!updated["catalog.mjs"].includes("export const MODEL='kimi-k2.7-code';"))throw Error("Model declaration did not change.");
 const exact=(source, before, after)=>{const i=source.indexOf(before);if(i<0||source.indexOf(before,i+before.length)>=0)throw Error("Expected one source anchor: "+before.slice(0,90));return source.slice(0,i)+after+source.slice(i+before.length);};
 updated["worker.mjs"]=exact(updated["worker.mjs"],'chatFastPath:!execute&&!b.connection&&!code',
   'chatFastPath:!execute&&!b.connection&&!code,readOnlyReview:!execute&&!b.connection&&!!code');
 updated["model.mjs"]=exact(updated["model.mjs"]," const payload=ollamaInput({...input,directAnswer:direct}),deadline=Date.now()+105000;",
   " const readOnlyReview=input.readOnlyReview===true&&input.workload==='manual'&&input.allowPartialResponse===true&&!input.tools?.length;\n const payload=ollamaInput({...input,directAnswer:direct||readOnlyReview}),deadline=Date.now()+105000;");
 updated["model.mjs"]=exact(updated["model.mjs"],"  await requestOllama(key,ollamaInput({messages:[{role:'user',content:'Connection check. Reply OK only.'}],max_tokens:64}),request);",
   "  const check=await requestOllama(key,ollamaInput({messages:[{role:'user',content:'Connection check. Reply OK only.'}],max_tokens:256,directAnswer:true}),request,24000);\n  if(!visibleText(check).trim())fail(503,'Kimi K2.7 Code returned no visible text during the connection check. Check available model access and try again.');");
 return updated;
}
export {switchRootCauseModel};
