import {readdirSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {fixResume} from './fix-resume.mjs';
const p=Object.fromEntries(readdirSync('live').filter(n=>n.endsWith('.mjs')).map(n=>[n,readFileSync('live/'+n,'utf8')]));
const out=fixResume(p);mkdirSync('patched',{recursive:true});for(const [k,v] of Object.entries(out))writeFileSync('patched/'+k,v);
if(!out['assets.mjs'])for(const d of ['live','patched'])writeFileSync(d+'/assets.mjs','export const ASSETS={};');
