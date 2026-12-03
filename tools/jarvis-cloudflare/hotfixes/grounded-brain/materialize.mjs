import {fixReview} from './fix-review.mjs';
import fs from 'node:fs';
const parts=Object.fromEntries(fs.readdirSync('live').map(n=>[n,fs.readFileSync('live/'+n,'utf8').replace(/\n$/,'')]));
const p=fixReview(parts);for(const [k,v] of Object.entries(p))fs.writeFileSync('patched/'+k,v);
for(const dir of ['live','patched'])fs.writeFileSync(dir+'/assets.mjs',"export const ASSETS={'/index.html':{body:'fixture',type:'text/html'}};");
