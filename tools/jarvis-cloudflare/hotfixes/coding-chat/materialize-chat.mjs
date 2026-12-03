import {readdirSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {fixChat} from './fix-chat.mjs';
const parts=Object.fromEntries(readdirSync('live').filter(n=>n.endsWith('.mjs')).map(n=>[n,readFileSync('live/'+n,'utf8')]));
const patched=fixChat(parts,readFileSync('chat-work.mjs','utf8'));
mkdirSync('patched',{recursive:true});for(const [k,v] of Object.entries(patched))writeFileSync('patched/'+k,v);
const {ASSETS}=await import('./patched/assets.mjs');writeFileSync('patched/app.js',ASSETS['/app.js'].body);
