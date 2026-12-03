export function validateAttachments(items){
 const bad=(message)=>{throw Object.assign(new Error(message),{status:400})};
 if(!Array.isArray(items)||items.length>3)bad('Choose up to 3 local files.');
 let total=0;
 return items.map(f=>{
  if(!f||typeof f.name!=='string'||typeof f.content!=='string'||f.name.length>120||! /^[\w .()+@-]+\.(txt|md|csv|json|xml|log|yaml|yml|js|mjs|cjs|jsx|ts|tsx|py|rs|go|html|css|sql|toml|java|kt|c|cpp|h|sh|ini|cfg)$/i.test(f.name)||f.name.startsWith('.')||/(secret|credential|private[-_ ]?key|password|token|\.env)/i.test(f.name))bad('Unsupported or sensitive file name. Use a text or source-code file.');
  const content=f.content;total+=new TextEncoder().encode(content).length;
  if(total>24000)bad('Attachments must total 24 KB or less.');
  if(!content.trim()||/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffd]/.test(content))bad('Only non-empty UTF-8 text files are supported.');
  if(/-----BEGIN [^-]*PRIVATE KEY-----|(?:github_pat_|ghp_|sk-live-|sk_live_|rk_live_|sk-proj-|AKIA)[A-Za-z0-9_-]{12,}/i.test(content)||/(?:api[_ -]?key|password|secret|access[_ -]?token)\s*[:=]\s*["']?[A-Za-z0-9_+/=-]{16,}/i.test(content))bad('Possible credential detected. Remove secrets before attaching.');
  return {name:f.name,content};
 });
}
