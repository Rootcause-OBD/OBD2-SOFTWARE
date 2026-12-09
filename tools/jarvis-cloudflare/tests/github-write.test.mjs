import test from 'node:test';
import assert from 'node:assert/strict';
import {commitAndOpenPR} from '../github-write.mjs';

const SHA = 'a'.repeat(40), BASE_TREE = 'c'.repeat(40);
const json = (x, status = 200) => new Response(JSON.stringify(x), {status, headers: {'content-type': 'application/json'}});

// A mock GitHub Git Data API backed by a tiny in-memory tree. Records the write
// payloads so tests can assert exactly what would be committed.
function mockGitHub({tree, overrides = {}} = {}) {
  const blobs = new Map([
    ['a1'.repeat(20), 'hello world'],
    ['a2'.repeat(20), 'to remove\n'],
  ]);
  const posts = [];
  const request = async (url, init = {}) => {
    const u = String(url), method = (init.method || 'GET').toUpperCase();
    if (overrides[method + ' ' + u.split('OBD2-SOFTWARE')[1]]) return overrides[method + ' ' + u.split('OBD2-SOFTWARE')[1]];
    if (method === 'POST') posts.push({url: u, body: init.body ? JSON.parse(init.body) : null});
    if (u.includes('/git/commits/') && method === 'GET') return json({sha: SHA, tree: {sha: BASE_TREE}});
    if (u.includes('/git/trees/') && method === 'GET') return json({tree: tree || [
      {type: 'blob', path: 'docs/a.md', sha: 'a1'.repeat(20), mode: '100644'},
      {type: 'blob', path: 'docs/old.md', sha: 'a2'.repeat(20), mode: '100644'},
    ]});
    if (u.includes('/git/blobs/') && method === 'GET') {
      const sha = u.split('/git/blobs/')[1];
      return json({encoding: 'base64', content: btoa(blobs.get(sha) ?? '')});
    }
    if (u.endsWith('/git/blobs') && method === 'POST') return json({sha: 'b' + Math.random().toString(16).slice(2).padEnd(39, '0').slice(0, 39)});
    if (u.endsWith('/git/trees') && method === 'POST') return json({sha: 'e'.repeat(40)});
    if (u.endsWith('/git/commits') && method === 'POST') return json({sha: 'f'.repeat(40)});
    if (u.endsWith('/git/refs') && method === 'POST') return json({ref: init.body ? JSON.parse(init.body).ref : ''}, 201);
    if (u.endsWith('/pulls') && method === 'POST') return json({html_url: 'https://github.com/Rootcause-OBD/OBD2-SOFTWARE/pull/42', number: 42}, 201);
    throw new Error('Unexpected request: ' + method + ' ' + u);
  };
  return {request, posts};
}

test('commitAndOpenPR applies modify, create and delete as one commit and opens a PR', async () => {
  const {request, posts} = mockGitHub();
  const result = await commitAndOpenPR(request, {
    token: 'write-token', branch: 'jarvis/0b0e7d1c-1111-4222-8333-444455556666', baseSha: SHA, title: 'Change a few files', body: 'why',
    edits: [
      {path: 'docs/a.md', find: 'world', replace: 'there'},
      {path: 'docs/new.md', create: true, find: '', replace: 'brand new'},
      {path: 'docs/old.md', delete: true, find: 'to remove\n', replace: ''},
    ],
  });
  assert.equal(result.pr_url, 'https://github.com/Rootcause-OBD/OBD2-SOFTWARE/pull/42');
  assert.equal(result.pr_number, 42);
  assert.equal(result.branch, 'jarvis/0b0e7d1c-1111-4222-8333-444455556666');
  assert.equal(result.commit_sha, 'f'.repeat(40));
  assert.equal(result.changed, 3);

  const blobBodies = posts.filter(p => p.url.endsWith('/git/blobs')).map(p => p.body.content);
  assert.ok(blobBodies.includes('hello there'), 'the modified file keeps unchanged text and applies the edit');
  assert.ok(blobBodies.includes('brand new'), 'the created file carries its new content');
  assert.equal(blobBodies.length, 2, 'a deletion creates no blob');

  const treePost = posts.find(p => p.url.endsWith('/git/trees'));
  assert.equal(treePost.body.base_tree, BASE_TREE);
  const del = treePost.body.tree.find(e => e.path === 'docs/old.md');
  assert.equal(del.sha, null, 'deleted path is committed as a null sha against the base tree');

  const prPost = posts.find(p => p.url.endsWith('/pulls'));
  assert.equal(prPost.body.base, 'main');
  assert.equal(prPost.body.head, 'jarvis/0b0e7d1c-1111-4222-8333-444455556666');
});

test('commitAndOpenPR refuses to write without a token', async () => {
  const {request} = mockGitHub();
  await assert.rejects(
    commitAndOpenPR(request, {token: '', branch: 'jarvis/0b0e7d1c-1111-4222-8333-444455556666', baseSha: SHA, title: 't', edits: [{path: 'docs/a.md', find: 'world', replace: 'there'}]}),
    e => e.status === 409 && /write access/i.test(e.message));
});

test('commitAndOpenPR fails clearly when the original text does not match', async () => {
  const {request} = mockGitHub();
  await assert.rejects(
    commitAndOpenPR(request, {token: 'k', branch: 'jarvis/0b0e7d1c-1111-4222-8333-444455556666', baseSha: SHA, title: 't', edits: [{path: 'docs/a.md', find: 'not present', replace: 'x'}]}),
    /occur exactly once|original text|missing/i);
});

test('commitAndOpenPR surfaces a write-permission error as a clear token message', async () => {
  const {request} = mockGitHub({overrides: {'POST /git/blobs': new Response('{"message":"Resource not accessible"}', {status: 403, headers: {'content-type': 'application/json'}})}});
  await assert.rejects(
    commitAndOpenPR(request, {token: 'read-only', branch: 'jarvis/0b0e7d1c-1111-4222-8333-444455556666', baseSha: SHA, title: 't', edits: [{path: 'docs/a.md', find: 'world', replace: 'there'}]}),
    e => e.status === 403 && /cannot write/i.test(e.message));
});

test('commitAndOpenPR rejects an unsupported or unsafe path before any write', async () => {
  const {request, posts} = mockGitHub();
  await assert.rejects(
    commitAndOpenPR(request, {token: 'k', branch: 'jarvis/0b0e7d1c-1111-4222-8333-444455556666', baseSha: SHA, title: 't', edits: [{path: '../secret', find: 'a', replace: 'b'}]}),
    /Unsupported repository path/);
  assert.equal(posts.length, 0, 'nothing is written when a path is rejected');
});

test('commitAndOpenPR requires a pinned 40-character base revision', async () => {
  const {request} = mockGitHub();
  await assert.rejects(
    commitAndOpenPR(request, {token: 'k', branch: 'jarvis/0b0e7d1c-1111-4222-8333-444455556666', baseSha: 'main', title: 't', edits: [{path: 'docs/a.md', find: 'world', replace: 'there'}]}),
    e => e.status === 400 && /base revision/i.test(e.message));
});
