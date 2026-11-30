import {readFile,writeFile} from 'node:fs/promises';
import {projectPath} from './project-path.mjs';

export async function projectTool(name,args,{root,safePath,command,clean}){
  if(name==='Edit'){
    if(typeof args.find!=='string'||!args.find||typeof args.replace!=='string'||args.find.length+args.replace.length>120000)throw Error('Edit requires bounded original and replacement text.');
    const target=await safePath(root,args.path),bytes=await readFile(target);
    if(bytes.length>1000000||bytes.includes(0))throw Error('Edit supports bounded text files only.');
    const source=bytes.toString('utf8'),index=source.indexOf(args.find);
    if(index<0||source.indexOf(args.find,index+1)>=0)throw Error('Edit original text must occur exactly once. Read the file and provide more context.');
    const updated=source.slice(0,index)+args.replace+source.slice(index+args.find.length);
    await writeFile(target,updated,'utf8');return {edited:args.path,bytes:Buffer.byteLength(updated)};
  }
  const path=args.path||'.';if(path!=='.')await safePath(root,path);
  const glob=args.glob||'*';if(typeof glob!=='string'||glob.length>200)throw Error('Use a bounded file glob.');
  const listed=await command('rg',['--files','--hidden','--glob',glob,'--',path]);
  if(listed.code>1)throw Error('Could not list project files.');
  const paths=listed.output.split('\n').map(p=>p.replaceAll('\\','/').replace(/^\.\//,'')).filter(projectPath);
  if(name==='ListFiles')return {files:paths.slice(0,500),truncated:paths.length>500};
  if(typeof args.pattern!=='string'||!args.pattern||args.pattern.length>500)throw Error('SearchText requires a bounded search pattern.');
  const results=[],allowed=[];let scanned=0,clipped=false;
  // Pass explicit validated paths to rg; do not read secret files or follow symlinks.
  for(const candidate of paths.slice(0,500)){
    try{await safePath(root,candidate);}catch{continue;}
    allowed.push(candidate);
  }
  for(let offset=0;offset<allowed.length;offset+=50){
    const batch=allowed.slice(offset,offset+50);scanned+=batch.length;
    const found=await command('rg',['--json','--max-count','10','-e',args.pattern,'--',...batch]);
    if(found.code>1)throw Error('Search failed. Check the pattern.');
    if(found.output.length>=99000)clipped=true;
    for(const line of found.output.split('\n')){
      let record;try{record=JSON.parse(line);}catch{continue;}
      if(record.type==='match')results.push({path:record.data.path.text.replaceAll('\\','/').replace(/^\.\//,''),line:record.data.line_number,text:clean(record.data.lines.text).slice(0,500)});
      if(results.length>=100)break;
    }
    if(results.length>=100)break;
  }
  return {matches:results,scanned,truncated:clipped||paths.length>scanned||results.length>=100};
}
