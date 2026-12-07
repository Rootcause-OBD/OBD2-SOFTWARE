// Domain catalogue import: no outbound network requests.
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const CAP=500, BATCH=100;
export function domainHost(value){
 const s=String(value||'').trim();if(!s||s.length>253)fail('Enter a public website domain.');
 let u;try{u=new URL(s.includes('://')?s:'https://'+s);}catch{fail('Invalid domain.');}
 const h=u.hostname.toLowerCase();
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.pathname!=='/'||u.search||u.hash||!h.includes('.')||!/[a-z]{2,}$/.test(h)||!h.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))||/\.(local|internal|localhost|test|invalid|example|onion|lan|home|arpa)$/.test(h)||h==='localhost')fail('Use a public HTTPS domain, without a path, port or credentials.');
 return h;
}
function xmlDecode(v){return v.replace(/&(?:amp|lt|gt|quot|apos);/g,m=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"}[m]));}
export function collectDomain(input){
 const host=domainHost(input?.domain),raw=input?.source;
 if(typeof raw!=='string'||!raw.trim()||raw.length>200000)fail('Paste a URL list or sitemap XML (max 200,000 characters).');
 if(/<!DOCTYPE|<!ENTITY/i.test(raw))fail('Sitemaps with DTDs or entities are not accepted.');
 if(/<(?:\w+:)?sitemapindex\b/i.test(raw))fail('This is a sitemap index. Open its child sitemap files and import their page URLs separately.');
 const xml=/<(?:\w+:)?urlset\b/i.test(raw)||/<(?:\w+:)?loc\b/i.test(raw);
 const values=xml?[...raw.matchAll(/<(?:\w+:)?loc(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?loc\s*>/gi)].map(x=>xmlDecode(x[1].trim())):raw.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 const urls=new Set();let rejected=0,duplicates=0;
 if(values.length>5000)fail('Split the sitemap into lists of at most 5,000 URLs.');
 for(const value of values){try{if(value.length>1500)throw Error();const u=new URL(value);if(u.protocol!=='https:'||u.hostname.toLowerCase()!==host||u.username||u.password||u.port||u.search||!u.pathname.startsWith('/')||/\.(zip|exe|dmg|apk|bin|iso|tar|gz|7z|msi)(?:$|\/)/i.test(u.pathname))throw Error();u.hash='';const canonical=u.href;if(urls.has(canonical)){duplicates++;continue;}urls.add(canonical);}catch{rejected++;}}
 const list=[...urls].sort();
 if(!list.length)fail('No eligible HTTPS pages found on that exact domain. Query strings, credentials and executable/archive links are excluded.');
 const offset=input?.offset??0;if(!Number.isInteger(offset)||offset<0||offset>=list.length||offset%BATCH!==0)fail('Invalid batch offset.');
 const batch=list.slice(offset,offset+BATCH);
 return {host,total:list.length,rejected,duplicates,offset,nextOffset:offset+BATCH<list.length?offset+BATCH:null,urls:batch};
}
async function urlId(url){const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(url));return 'owner-domain-'+[...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('');}
export const INSERT_SQL="INSERT OR IGNORE INTO research_notes(id,folder,title,body,sources_json,reviewed_on) SELECT json_extract(j.value,'$.id'),'08-research-links',json_extract(j.value,'$.title'),'Domain catalogue reference only. Page contents have not been fetched, reviewed or verified.',json_extract(j.value,'$.sources'),? FROM json_each(?) AS j WHERE NOT EXISTS(SELECT 1 FROM research_notes r WHERE r.id=json_extract(j.value,'$.id')) ORDER BY j.key LIMIT MAX(0, ? - (SELECT COUNT(*) FROM research_notes))";
export async function importDomain(db,input){
 if(!db)fail('Knowledge database not connected.',503);
 if(input?.confirm!==true)fail('Confirm the selected import batch.');
 const preview=collectDomain(input),items=await Promise.all(preview.urls.map(async url=>{const u=new URL(url);let label;try{label=decodeURIComponent(u.pathname);}catch{label=u.pathname;}return {id:await urlId(url),title:(preview.host+' '+label).slice(0,160),sources:JSON.stringify([url])};}));
 const r=await db.prepare(INSERT_SQL).bind(new Date().toISOString().slice(0,10),JSON.stringify(items),CAP).run();
 const count=await db.prepare('SELECT COUNT(*) AS n FROM research_notes').first();
 return {host:preview.host,eligible:preview.total,attempted:items.length,inserted:r.meta.changes,notInserted:items.length-r.meta.changes,remainingCapacity:Math.max(0,CAP-Number(count?.n||0)),nextOffset:preview.nextOffset,rejected:preview.rejected,duplicates:preview.duplicates};
}