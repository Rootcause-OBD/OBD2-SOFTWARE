export function fixQueueCard(parts) {
 const before="SELECT id,skill,status,report,messages,updated_at FROM gstack_runs WHERE thread_id=? ORDER BY updated_at DESC LIMIT 8";
 const after="SELECT g.id,g.skill,COALESCE(c.status,g.status) AS status,CASE WHEN c.status IN ('failed','cancelled') AND g.report='' THEN COALESCE(c.summary,'') ELSE g.report END AS report,g.messages,g.updated_at FROM gstack_runs g LEFT JOIN code_jobs c ON c.id=g.id WHERE g.thread_id=? ORDER BY g.updated_at DESC LIMIT 8";
 const name='gstack-service.mjs',s=parts[name];
 if(typeof s!=='string'||s.split("\x27"+before+"\x27").length!==2)throw Error('gstack status query changed; refusing to patch');
 return {...parts,[name]:s.replace("\x27"+before+"\x27",JSON.stringify(after))};
}
