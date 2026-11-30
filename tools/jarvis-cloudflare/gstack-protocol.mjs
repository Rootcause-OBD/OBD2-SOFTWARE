import {GSTACK} from './gstack-catalog.mjs';
export const GSTACK_MAX_STEPS=24;
export const GSTACK_DAILY_CALLS=96;
export function findGstackSkill(name){
  const value=String(name||'').replace(/^\//,'').toLowerCase();
  return GSTACK.skills.find(s=>s.id===value||s.command===value)||(value==='build-check'?GSTACK.skills.find(s=>s.command==='verify'):null);
}
export function gstackRequest(message,selected,previous){
  const text=String(message||'').trim();
  const command=text.match(/^\/([a-z0-9-]+)(?:\s+([\s\S]*))?$/i);
  if(command){
    const skill=findGstackSkill(command[1]);
    if(skill){
      if(skill.command==='gstack'){
        const sub=(command[2]||'').match(/^([a-z0-9-]+)(?:\s+([\s\S]*))?$/i), match=sub&&findGstackSkill(sub[1]);
        if(match)return {skill:match.command,message:sub[2]||'Follow this workflow for RootCause.'};
      }
      return {skill:skill.command,message:command[2]||'Follow this workflow for RootCause. Ask for missing context.'};
    }
  }
  const skill=String(selected||'').startsWith('gstack')&&findGstackSkill(selected);
  if(skill)return {skill:skill.command,message:text,...(previous?.status==='needs_input'&&previous.skill===skill.command?{resume:previous.id}:{})};
  if(!selected&&previous?.status==='needs_input'&&!text.startsWith('/'))return {skill:previous.skill,message:text,resume:previous.id};
  return null;
}
export function validateGstackPayload(edits){
  const p=Array.isArray(edits)&&edits.length===1&&edits[0];
  if(!p||!findGstackSkill(p.skill)||typeof p.message!=='string'||!p.message.trim()||p.message.length>4000||typeof p.thread!=='string'||! /^(legacy|[a-f0-9-]{36})$/.test(p.thread)||p.resume&&!/^[a-f0-9-]{36}$/.test(p.resume))throw Object.assign(Error('Invalid gstack task.'),{status:400});
  return [{skill:findGstackSkill(p.skill).command,message:p.message.trim(),thread:p.thread,...(p.resume?{resume:p.resume}:{})}];
}
export const GSTACK_TOOLS=[
  {name:'Bash',description:'Run a command in the RootCause checkout. Includes git, rg, tests and the installed gstack CLI/browser. Never print credentials or entire environments.',parameters:{type:'object',properties:{command:{type:'string'},timeout_ms:{type:'integer'}},required:['command']}},
  {name:'Read',description:'Read a repository file or installed gstack instructions. Line-numbered and paginated.',parameters:{type:'object',properties:{path:{type:'string'},offset:{type:'integer'},limit:{type:'integer'}},required:['path']}},
  {name:'Write',description:'Create or update a text file in the RootCause checkout. Changes are checked and published on a separate branch.',parameters:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']}},
  {name:'AskUserQuestion',description:'Ask the owner a question and pause this workflow until they answer in chat.',parameters:{type:'object',properties:{question:{type:'string'},options:{type:'array',items:{type:'string'}}},required:['question']}},
  {name:'Skill',description:'Load another installed gstack skill by name, with the real instruction file and its path.',parameters:{type:'object',properties:{name:{type:'string'}},required:['name']}},
  {name:'Agent',description:'Delegate a bounded specialist review required by the current skill. Child specialists cannot spawn more agents.',parameters:{type:'object',properties:{prompt:{type:'string'}},required:['prompt']}},
];
export function normalizeGstackAnswer(result){
  const message=result?.choices?.[0]?.message;
  const blocks=Array.isArray(result?.content)?result.content:null;
  const source=blocks?blocks.filter(b=>b.type==='tool_use').map(b=>({id:b.id,name:b.name,arguments:b.input})):message?.tool_calls||result?.tool_calls||[];
  const calls=source.map((call,index)=>{
    const name=call.function?.name||call.name;
    let args=call.function?.arguments??call.arguments??{};
    if(typeof args==='string'){try{args=JSON.parse(args);}catch{throw Error('AI returned malformed tool arguments.');}}
    if(!GSTACK_TOOLS.some(t=>t.name===name)||!args||typeof args!=='object'||Array.isArray(args))throw Error('AI returned an unsupported tool call.');
    return {id:call.id||'tool-'+index,name,arguments:args};
  });
  if(result?.stop_reason==='max_tokens')throw Object.assign(Error('Claude Sonnet reached the response limit before completing its action. Retry from the saved checkpoint.'),{status:503});
  return {content:blocks?blocks.filter(b=>b.type==='text').map(b=>b.text).join('\n'):typeof message?.content==='string'?message.content:typeof result?.response==='string'?result.response:'',calls,...(blocks?{providerContent:blocks}:{})};
}
