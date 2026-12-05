import {readdir, readFile, writeFile} from 'node:fs/promises';
import {join, relative} from 'node:path';
import {projectPath} from './project-path.mjs';

function globMatch(relPath, glob) {
  if (!glob || glob === '*' || glob === '**/*') return true;
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\u0000/g, '.*');
  const rx = new RegExp('^' + (glob.includes('/') ? escaped : '(?:.*/)?' + escaped) + '$', 'i');
  return rx.test(relPath);
}

async function walkFilesFallback(root, subPath, glob, safePath) {
  const startDir = subPath === '.' ? root : await safePath(root, subPath);
  const found = [];
  const stack = [startDir];
  while (stack.length && found.length < 2000) {
    const dir = stack.pop();
    let entries;
    try { entries = await readdir(dir, {withFileTypes: true}); } catch { continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'target') continue;
      const full = join(dir, entry.name);
      const rel = relative(root, full).replaceAll('\\', '/');
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && projectPath(rel) && globMatch(rel, glob)) {
        found.push(rel);
      }
    }
  }
  return found.sort();
}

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
  let paths,hasRg=true;
  try{
    const listed=await command('rg',['--files','--hidden','--glob',glob,'--',path]);
    if(listed.code>1)throw Error('Could not list project files.');
    paths=listed.output.split('\n').map(p=>p.replaceAll('\\','/').replace(/^\.\//,'')).filter(projectPath);
  }catch(err){
    if(err?.code!=='ENOENT')throw err;
    hasRg=false;
    paths=await walkFilesFallback(root,path,glob,safePath);
  }
  if(name==='ListFiles')return {files:paths.slice(0,500),truncated:paths.length>500};
  if(typeof args.pattern!=='string'||!args.pattern||args.pattern.length>500)throw Error('SearchText requires a bounded search pattern.');
  const results=[],allowed=[];let scanned=0,clipped=false;
  // Pass explicit validated paths to rg (or pure-Node fallback); do not read secret files or follow symlinks.
  for(const candidate of paths.slice(0,500)){
    try{await safePath(root,candidate);}catch{continue;}
    allowed.push(candidate);
  }
  if(!hasRg){
    let rx;try{rx=new RegExp(args.pattern);}catch{throw Error('Search failed. Check the pattern.');}
    for(const candidate of allowed){
      scanned++;
      let bytes;try{bytes=await readFile(await safePath(root,candidate));}catch{continue;}
      if(bytes.length>1000000||bytes.includes(0))continue;
      const lines=bytes.toString('utf8').split(/\r?\n/);
      let perFile=0;
      for(let i=0;i<lines.length;i++){
        if(rx.test(lines[i])){
          results.push({path:candidate,line:i+1,text:clean(lines[i]).slice(0,500)});
          perFile++;
          if(perFile>=10||results.length>=100)break;
        }
      }
      if(results.length>=100)break;
    }
    return {matches:results,scanned,truncated:paths.length>scanned||results.length>=100};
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
