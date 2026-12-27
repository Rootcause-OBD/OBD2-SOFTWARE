// Direct GitHub write path for JARVIS. The Worker applies the model's exact
// edits to the pinned base revision and opens a pull request itself, using the
// Git Data API (blobs/trees/commits/refs) so a multi-file change lands as one
// atomic commit. No GitHub Actions runner is involved.
//
// All text edits are applied with the shared, pure applyText() so the behaviour
// (create / replace-once / whole-file delete) matches the sandbox runner exactly.
// Everything goes through an injected `request` (defaults to fetch) so the flow
// is unit-testable without the network.
import {applyText} from './apply-edits.mjs';
import {projectPath} from './project-path.mjs';

export const WRITE_REPO = 'Rootcause-OBD/OBD2-SOFTWARE';
const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };
const GH_HEADERS = {'User-Agent': 'RootCause-Jarvis', 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'};

async function gh(request, repo, path, token, init = {}) {
  const headers = {...GH_HEADERS, Authorization: 'Bearer ' + token, ...(init.body ? {'Content-Type': 'application/json'} : {})};
  const response = await request('https://api.github.com/repos/' + repo + path, {...init, headers, redirect: 'manual', signal: AbortSignal.timeout(20000)});
  const raw = await response.text();
  let data = {};
  if (raw) { try { data = JSON.parse(raw); } catch { data = {}; } }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) fail(403, "JARVIS's GitHub token cannot write to the repository. Reconnect a token with Contents and Pull requests write access in Model API (GitHub returned HTTP " + response.status + ').');
    if (response.status === 404) fail(502, 'GitHub could not find ' + path + ' (HTTP 404). The base revision or repository may be out of date.');
    if (response.status === 409 || response.status === 422) fail(409, 'GitHub rejected the change (HTTP ' + response.status + '): ' + String(data.message || 'validation failed').slice(0, 180));
    fail(502, 'GitHub write failed (HTTP ' + response.status + ').');
  }
  return data;
}

// Decode one base64 blob to UTF-8 text, refusing binary and oversize content.
function decodeBlob(blob, path) {
  if (!blob || blob.encoding !== 'base64' || typeof blob.content !== 'string') fail(502, 'Unsupported source encoding for ' + path + '.');
  const bytes = Uint8Array.from(atob(blob.content.replace(/\s/g, '')), c => c.charCodeAt(0));
  if (bytes.length > 300000) fail(413, 'File is too large to edit safely: ' + path + '.');
  let text;
  try { text = new TextDecoder('utf-8', {fatal: true}).decode(bytes); } catch { fail(400, 'Binary files cannot be edited: ' + path + '.'); }
  if (text.includes('\u0000')) fail(400, 'Binary files cannot be edited: ' + path + '.');
  return text;
}

// Apply the validated edits against the base revision and open a pull request.
// edits: [{path, find, replace, create?, delete?}] (already validated upstream).
// Returns {branch, commit_sha, pr_url, pr_number, changed}.
export async function commitAndOpenPR(request, {token, branch, baseSha, title, body, edits, repo = WRITE_REPO, base = 'main'}) {
  if (!token) fail(409, 'Connect a GitHub token with write access in Model API first.');
  if (!/^[a-f0-9]{40}$/.test(String(baseSha || ''))) fail(400, 'A pinned 40-character base revision is required.');
  if (!Array.isArray(edits) || !edits.length) fail(400, 'No edits to apply.');
  // JARVIS only ever creates its own jarvis/<uuid> branch and a pull request into
  // main. It never updates an existing ref, and never touches .github/ files.
  if (!/^jarvis\/[a-f0-9-]{36}$/.test(String(branch || ''))) fail(400, 'JARVIS can only publish to its own jarvis/<job id> branch.');
  if (base !== 'main') fail(400, 'JARVIS pull requests must target main.');
  for (const edit of edits) {
    if (!projectPath(edit.path)) fail(400, 'Unsupported repository path: ' + edit.path + '.');
    if (/^\.github(?:\/|$)/i.test(edit.path)) fail(400, 'JARVIS cannot change .github/ workflow or repository automation files: ' + edit.path + '.');
  }

  // Read the base commit's tree once (modes + blob shas), so modes are preserved
  // and original content comes from the exact pinned revision.
  const baseCommit = await gh(request, repo, '/git/commits/' + baseSha, token);
  const baseTreeSha = baseCommit.tree?.sha;
  if (!/^[a-f0-9]{40}$/.test(String(baseTreeSha || ''))) fail(502, 'Base commit tree was not returned by GitHub.');
  const treeResult = await gh(request, repo, '/git/trees/' + baseTreeSha + '?recursive=1', token);
  if (treeResult.truncated) fail(502, 'The repository tree is too large to edit safely in one request.');
  const existing = new Map((treeResult.tree || []).filter(f => f.type === 'blob').map(f => [f.path, {sha: f.sha, mode: f.mode || '100644'}]));

  // Group edits by path and apply them in order against the current file text.
  const byPath = new Map();
  for (const edit of edits) { if (!byPath.has(edit.path)) byPath.set(edit.path, []); byPath.get(edit.path).push(edit); }

  const entries = [];
  for (const [path, fileEdits] of byPath) {
    const current = existing.get(path);
    let text = null;
    if (current) { const blob = await gh(request, repo, '/git/blobs/' + current.sha, token); text = decodeBlob(blob, path); }
    for (const edit of fileEdits) text = applyText(text, edit);
    const mode = current?.mode || '100644';
    if (text === null) {
      if (!current) fail(400, 'Cannot delete a file that does not exist: ' + path + '.');
      entries.push({path, mode, type: 'blob', sha: null});
    } else {
      const blob = await gh(request, repo, '/git/blobs', token, {method: 'POST', body: JSON.stringify({content: text, encoding: 'utf-8'})});
      if (!/^[a-f0-9]{40}$/.test(String(blob.sha || ''))) fail(502, 'GitHub did not return a blob id.');
      entries.push({path, mode, type: 'blob', sha: blob.sha});
    }
  }

  const newTree = await gh(request, repo, '/git/trees', token, {method: 'POST', body: JSON.stringify({base_tree: baseTreeSha, tree: entries})});
  if (!/^[a-f0-9]{40}$/.test(String(newTree.sha || ''))) fail(502, 'GitHub did not return a new tree id.');
  if (newTree.sha === baseTreeSha) fail(409, 'The edits produced no change against the base revision.');

  const commit = await gh(request, repo, '/git/commits', token, {method: 'POST', body: JSON.stringify({message: title, tree: newTree.sha, parents: [baseSha]})});
  if (!/^[a-f0-9]{40}$/.test(String(commit.sha || ''))) fail(502, 'GitHub did not return a commit id.');

  await gh(request, repo, '/git/refs', token, {method: 'POST', body: JSON.stringify({ref: 'refs/heads/' + branch, sha: commit.sha})});

  const pull = await gh(request, repo, '/pulls', token, {method: 'POST', body: JSON.stringify({title, head: branch, base, body: body || title})});
  const prUrl = typeof pull.html_url === 'string' ? pull.html_url : null;
  if (!prUrl) fail(502, 'The branch was committed but GitHub did not return a pull request URL.');

  return {branch, commit_sha: commit.sha, pr_url: prUrl, pr_number: pull.number, changed: entries.length};
}
