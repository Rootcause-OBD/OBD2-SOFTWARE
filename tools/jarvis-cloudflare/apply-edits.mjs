// Pure filesystem edit application, shared by the trusted GitHub Actions runner
// (action-runner.mjs) and the isolated staging lane (dedicated-smoke.mjs). These
// functions only read, write and delete files under a given root; they never run
// project code, so the string find/replace work is safe to perform on the host
// before the (network-none, read-only, non-root) sandbox runs any check.
import {readFile, writeFile, mkdir, lstat, realpath, unlink} from 'node:fs/promises';
import {resolve, dirname, relative, isAbsolute} from 'node:path';
import {projectPath} from './project-path.mjs';

export function applyText(original, edit) {
  if (edit.create) {
    if (original !== null || edit.find !== '' || edit.delete) throw Error('New file already exists or invalid creation.');
    return edit.replace;
  }
  if (original === null || !edit.find) throw Error('File or original text is missing.');
  if (edit.delete) {
    if (edit.find !== original || edit.replace !== '') throw Error('Deletion must match the entire current file.');
    return null;
  }
  const at = original.indexOf(edit.find);
  if (at < 0 || original.indexOf(edit.find, at + 1) !== -1) throw Error('Original text must occur exactly once.');
  return original.slice(0, at) + edit.replace + original.slice(at + edit.find.length);
}

export async function safePath(root, path) {
  if (!projectPath(path)) throw Error('Unsupported repository path.');
  const base = await realpath(root), target = resolve(base, path);
  const rel = relative(base, target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw Error('Path escapes the repository.');
  let part = base;
  for (const segment of path.split('/')) {
    part = resolve(part, segment);
    let info;
    try { info = await lstat(part); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    if (info.isSymbolicLink()) throw Error('Repository symlinks cannot be edited.');
  }
  return target;
}

export async function applyEdits(root, edits) {
  // Validate every edit before writing any file, including repeated edits to one file.
  const planned = new Map();
  for (const edit of edits) {
    const target = await safePath(root, edit.path);
    let original = planned.get(target);
    if (!planned.has(target)) {
      try { original = await readFile(target, 'utf8'); }
      catch (e) { if (e.code !== 'ENOENT') throw e; original = null; }
    }
    planned.set(target, applyText(original, edit));
  }
  for (const [target, content] of planned) {
    if (content === null) await unlink(target);
    else { await mkdir(dirname(target), {recursive: true}); await writeFile(target, content, 'utf8'); }
  }
}
