
export const MODES=['manual','semi','autonomous'];
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
export function lowRisk(job){return job.profile==='docs'&&Array.isArray(job.edits)&&job.edits.length>0&&job.edits.length<=2&&job.edits.every(e=>/^docs\/[a-zA-Z0-9_/-]+\.md$/.test(e.path)&&!e.path.split('/').includes('..')&&!e.create&&e.find.length+e.replace.length<=4000);}
export function automaticAllowed(c,j){return !c.paused&&(c.mode==='autonomous'||c.mode==='semi'&&lowRisk(j));}
export async function control(env){const r=await env.DB.prepare('SELECT * FROM upgrade_control WHERE id=1').first();if(!r||!MODES.includes(r.mode))fail(503,'Upgrade policy unavailable. Execution blocked.');return r;}

