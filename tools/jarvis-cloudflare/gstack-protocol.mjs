import {GSTACK} from './gstack-catalog.mjs';
import {taskList} from './runner-tasks.mjs';
export const GSTACK_MAX_STEPS=24;
export const GSTACK_DAILY_CALLS=null;
export function findGstackSkill(name){
  const value=String(name||'').replace(/^\//,'').toLowerCase();
  return GSTACK.skills.find(s=>s.id===value||s.command===value)||(value==='build-check'?GSTACK.skills.find(s=>s.command==='verify'):null);
}
export function namedGstackResume(message){
  const m=String(message||'').trim().match(/^(?:please\s+)?(?:continue|resume)\s+(?:the\s+)?\/?([a-z0-9-]+)(?:\s+workflow)?(?:[.!?]*$|(?:\s*:\s*|\s+with\s+)([\s\S]+)$)/i);
  const skill=m&&findGstackSkill(m[1]);
  return skill?{skill:skill.command,message:m[2]?.trim()||String(message).trim()}:null;
}
export function gstackRequest(message,selected,previous){
  const named=namedGstackResume(message);
  if(named)return previous?.status==='needs_input'&&previous.skill===named.skill?{...named,resume:previous.id}:null;
  const text=String(message||'').trim();
  const command=text.match(/^\/([a-z0-9-]+)(?:\s+([\s\S]*))?$/i);
  if(command){
    if(['agent','code'].includes(command[1].toLowerCase()))return {skill:'gstack',message:command[2]||'Inspect the RootCause project and ask what work the owner wants completed.'};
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
  if(previous?.status==='needs_input'&&/^(?:please\s+)?(?:continue|resume)[.!?]*$/i.test(text)&&(!selected||skill?.command===previous.skill))return {skill:previous.skill,message:text,resume:previous.id};
  // A selected skill is not permission to feed arbitrary prose into a paused run.
  if(skill&&!(previous?.status==='needs_input'&&previous.skill===skill.command))return {skill:skill.command,message:text};
  return null;
}
export function validateGstackPayload(edits){
  const p=Array.isArray(edits)&&edits.length===1&&edits[0];
  if(!p||!findGstackSkill(p.skill)||typeof p.message!=='string'||!p.message.trim()||p.message.length>4000||typeof p.thread!=='string'||! /^(legacy|[a-f0-9-]{36})$/.test(p.thread)||p.resume&&!/^[a-f0-9-]{36}$/.test(p.resume))throw Object.assign(Error('Invalid gstack task.'),{status:400});
  return [{skill:findGstackSkill(p.skill).command,message:p.message.trim(),thread:p.thread,...(p.resume?{resume:p.resume}:{})}];
}
export const GSTACK_TOOLS=[
  {name:'ListFiles',description:'Find repository files by optional glob and directory. Excludes secret paths and Git internals.',parameters:{type:'object',properties:{path:{type:'string'},glob:{type:'string'}}}},
  {name:'SearchText',description:'Search repository source with a ripgrep regular expression and optional file glob/directory. Returns source paths, line numbers and matching text.',parameters:{type:'object',properties:{pattern:{type:'string'},path:{type:'string'},glob:{type:'string'}},required:['pattern']}},
  {name:'Edit',description:'Replace an exact unique text block in a project file. Read the file first. Refuses missing or ambiguous matches.',parameters:{type:'object',properties:{path:{type:'string'},find:{type:'string'},replace:{type:'string'}},required:['path','find','replace']}},
  {name:'UpdatePlan',description:'Publish a short task plan and progress to the owner. Keep at most one step in progress and mark steps complete only after verified work.',parameters:{type:'object',properties:{steps:{type:'array',items:{type:'object',properties:{step:{type:'string'},status:{type:'string',enum:['pending','in_progress','completed']}},required:['step','status']}}},required:['steps']}},
  {name:'RunTask',description:'Run one allow-listed named task in the RootCause checkout, e.g. "web-test", "api-test tests/test_billing.py", "cargo-test edge-daemon", "git-log 10". There is no shell; tasks: '+taskList()+'.',parameters:{type:'object',properties:{task:{type:'string'}},required:['task']}},
  {name:'GitDiff',description:'Show the current changes against the pinned base revision (stat and diff).',parameters:{type:'object',properties:{}}},
  {name:'Read',description:'Read a repository file or installed gstack instructions. Line-numbered and paginated.',parameters:{type:'object',properties:{path:{type:'string'},offset:{type:'integer'},limit:{type:'integer'}},required:['path']}},
  {name:'Write',description:'Create or update a text file in the RootCause checkout. Changes are checked and published on a separate branch.',parameters:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']}},
  {name:'AskUserQuestion',description:'Ask the owner a question and pause this workflow until they answer in chat.',parameters:{type:'object',properties:{question:{type:'string'},options:{type:'array',items:{type:'string'}}},required:['question']}},
  {name:'Skill',description:'Load another installed gstack skill by name, with the real instruction file and its path.',parameters:{type:'object',properties:{name:{type:'string'}},required:['name']}},
  {name:'Agent',description:'Delegate a bounded specialist review required by the current skill. Child specialists cannot spawn more agents.',parameters:{type:'object',properties:{prompt:{type:'string'}},required:['prompt']}},
];
export function validatePlan(steps){
  if(!Array.isArray(steps)||steps.length>12||steps.some(s=>!s||typeof s.step!=='string'||!s.step.trim()||s.step.length>200||!['pending','in_progress','completed'].includes(s.status))||steps.filter(s=>s.status==='in_progress').length>1)throw Error('Use up to 12 plan steps with at most one step in progress.');
  return steps.map(s=>({step:s.step.trim(),status:s.status}));
}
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
  if(result?.stop_reason==='max_tokens')throw Object.assign(Error('The coding model reached the response limit before completing its action. Retry from the saved checkpoint.'),{status:503});
  return {content:blocks?blocks.filter(b=>b.type==='text').map(b=>b.text).join('\n'):typeof message?.content==='string'?message.content:typeof result?.response==='string'?result.response:'',calls,...(blocks?{providerContent:blocks,providerModel:result.providerModel}:{})};
}
