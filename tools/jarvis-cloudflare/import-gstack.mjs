import {readFile, readdir, writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {resolve, join} from 'node:path';

const root=resolve(process.argv[2]||'');
if(!process.argv[2])throw Error('Pass the installed gstack source directory.');
const revision=execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
const version=(await readFile(join(root,'VERSION'),'utf8')).trim();
const files=[{command:'gstack',path:'SKILL.md'}];
for(const item of await readdir(root,{withFileTypes:true}))if(item.isDirectory()){
  try{await readFile(join(root,item.name,'SKILL.md'),'utf8');files.push({command:item.name,path:item.name+'/SKILL.md'});}catch(e){if(e.code!=='ENOENT')throw e;}
}
const prerequisites={
  'ios-qa':'A connected iPhone and its local debug bridge', 'ios-fix':'A connected iPhone and Xcode', 'ios-design-review':'A connected iPhone and its local debug bridge',
  'ios-clean':'An iOS source project', 'ios-sync':'An iOS source project',
  'claude-code':'An authenticated Claude Code CLI', codex:'An authenticated Codex CLI',
  'setup-browser-cookies':'A local browser session; cloud runners cannot read your desktop cookies',
  'open-gstack-browser':'A desktop browser for interactive viewing', 'pair-agent':'A reachable browser and pairing approval',
  'design-shotgun':'An image-generation provider', 'design-motion':'An image/video-generation provider',
  ubicloud:'An authorized Ubicloud account', 'benchmark-models':'Credentials for the requested model providers',
};
const skills=[];
for(const file of files){
  const source=await readFile(join(root,file.path),'utf8');
  const front=source.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/), lines=(front?.[1]||'').split(/\r?\n/);
  const index=lines.findIndex(line=>line.startsWith('description:'));
  let description=index<0?'gstack engineering workflow.':lines[index].slice(12).trim();
  if(/^[|>]/.test(description))description=lines.slice(index+1).filter((line,i,array)=>array.slice(0,i+1).every(l=>/^\s|^$/.test(l))).map(l=>l.trim()).join(' ');
  description=description.replace(/^["']|["']$/g,'').replace(/\s+/g,' ').slice(0,500);
  const dependency=prerequisites[file.command]||null;
  skills.push({id:file.command==='gstack'?'gstack':'gstack-'+file.command,command:file.command,title:'gstack /'+file.command,category:'gstack',origin:'gstack',description,requires:dependency,content:description+(dependency?' Requires: '+dependency+'.':''),path:file.path});
}
const data={version,revision,repository:'garrytan/gstack',license:'MIT',skills};
await writeFile(new URL('./gstack-catalog.mjs',import.meta.url),'// Generated from the installed gstack skill base. Run import-gstack.mjs to refresh.\nexport const GSTACK='+JSON.stringify(data,null,2)+';\n');
await writeFile(new URL('./GSTACK-LICENSE.txt',import.meta.url),await readFile(join(root,'LICENSE'),'utf8'));
console.log(JSON.stringify({version,revision,skills:skills.length}));
