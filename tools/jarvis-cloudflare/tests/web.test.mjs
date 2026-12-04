import test from 'node:test';
import assert from 'node:assert/strict';
import {browsableUrl, fetchWeb, webBrowseTools, wantsWeb, WEB_TOOLS} from '../web.mjs';

const ok = (body, headers = {}, status = 200) => new Response(body, {status, headers: {'content-type': 'text/html; charset=utf-8', ...headers}});

test('browsableUrl accepts a public https URL and strips the fragment', () => {
  const u = browsableUrl('https://example.com/docs?q=1#section');
  assert.equal(u.protocol, 'https:');
  assert.equal(u.hostname, 'example.com');
  assert.equal(u.hash, '');
  assert.equal(u.href, 'https://example.com/docs?q=1');
});

test('browsableUrl rejects every unsafe target', () => {
  const bad = [
    'http://example.com',                 // not https
    'https://user:pass@example.com',      // embedded credentials
    'https://example.com:8443/',          // non-default port
    'https://93.184.216.34/',             // IPv4 literal
    'https://[::1]/',                     // IPv6 literal
    'https://localhost/',                 // localhost
    'https://127.0.0.1/',                 // loopback literal
    'https://169.254.169.254/latest/',    // link-local metadata literal
    'https://service.internal/',          // internal TLD
    'https://box.local/',                 // mDNS TLD
    'https://nodot/',                     // no public domain
    'ftp://example.com/',                 // wrong scheme
    'not a url',                          // unparseable
    '',                                   // empty
    'https://example.com/' + 'a'.repeat(3000), // too long
  ];
  for (const s of bad) assert.throws(() => browsableUrl(s), e => e.status === 400, 'should reject ' + s);
  // non-string input
  assert.throws(() => browsableUrl(null), e => e.status === 400);
});

test('fetchWeb returns readable text and the page title from HTML', async () => {
  const html = '<html><head><title>Hello &amp; World</title><style>.x{color:red}</style></head>'
    + '<body><script>evil()</script><h1>Heading</h1><p>First&nbsp;line.</p><p>Second line.</p></body></html>';
  const page = await fetchWeb('https://example.com/', async () => ok(html));
  assert.equal(page.title, 'Hello & World');
  assert.equal(page.truncated, false);
  assert.match(page.text, /Heading/);
  assert.match(page.text, /First line\./);
  assert.match(page.text, /Second line\./);
  assert.doesNotMatch(page.text, /evil\(\)/, 'script contents must be stripped');
  assert.doesNotMatch(page.text, /color:red/, 'style contents must be stripped');
  assert.doesNotMatch(page.text, /</, 'no raw tags should remain');
});

test('fetchWeb follows a redirect and re-validates each hop', async () => {
  const seen = [];
  const req = async (href) => {
    seen.push(href);
    if (href === 'https://example.com/old') return new Response('', {status: 301, headers: {location: 'https://example.com/new'}});
    return ok('<title>New</title><p>moved here</p>');
  };
  const page = await fetchWeb('https://example.com/old', req);
  assert.deepEqual(seen, ['https://example.com/old', 'https://example.com/new']);
  assert.equal(page.url, 'https://example.com/new');
  assert.match(page.text, /moved here/);
});

test('fetchWeb refuses a redirect that points at a private address', async () => {
  const req = async () => new Response('', {status: 302, headers: {location: 'https://127.0.0.1/admin'}});
  await assert.rejects(fetchWeb('https://example.com/', req), e => e.status === 400);
});

test('fetchWeb rejects non-text content and HTTP errors', async () => {
  await assert.rejects(fetchWeb('https://example.com/f.pdf', async () => ok('%PDF', {'content-type': 'application/pdf'})), e => e.status === 415);
  await assert.rejects(fetchWeb('https://example.com/missing', async () => ok('nope', {}, 404)), e => e.status === 404);
  await assert.rejects(fetchWeb('https://example.com/boom', async () => ok('err', {}, 500)), e => e.status === 502);
  await assert.rejects(fetchWeb('https://example.com/big', async () => ok('x', {'content-length': String(5_000_000)})), e => e.status === 413);
  await assert.rejects(fetchWeb('https://example.com/down', async () => { throw new Error('network'); }), e => e.status === 502);
});

test('fetchWeb caps the number of bytes read and truncates the text handed back', async () => {
  const huge = 'a'.repeat(2_500_000);
  const page = await fetchWeb('https://example.com/huge', async () => ok(huge, {'content-type': 'text/plain'}));
  assert.equal(page.truncated, true);
  assert.equal(page.text.length, 8000);
});

test('webBrowseTools executes calls, caps per-turn fetches, and reports errors safely', async () => {
  const req = async () => ok('<title>T</title><p>body</p>');
  const calls = [
    {id: 'a', name: 'web_fetch', input: {url: 'https://example.com/1'}},
    {id: 'b', name: 'web_fetch', input: {url: 'https://example.com/2'}},
    {id: 'c', name: 'web_fetch', input: {url: 'https://example.com/3'}},
    {id: 'd', name: 'other_tool', input: {}},
  ];
  const out = await webBrowseTools(calls, req, {max: 2});
  assert.equal(out.length, 3, 'non-web_fetch call is skipped');
  assert.equal(out[0].text, 'body');
  assert.equal(out[1].text, 'body');
  assert.equal(out[2].error, 'Web fetch limit reached for this turn.');

  const bad = await webBrowseTools([{id: 'x', name: 'web_fetch', input: {url: 'http://localhost/'}}], req);
  assert.ok(bad[0].error, 'unsafe url yields an error, not a throw');
  assert.equal(bad[0].url, 'http://localhost/');
});

test('wantsWeb gates only turns that plausibly need the web', () => {
  assert.equal(wantsWeb('can you check https://rootcause.example/docs'), true);
  assert.equal(wantsWeb('what is the latest OBD-II news'), true);
  assert.equal(wantsWeb('look that up for me'), true);
  assert.equal(wantsWeb('thanks mate, that is all'), false);
  assert.equal(wantsWeb('summarise our edge daemon design'), false);
  assert.equal(wantsWeb(12345), false);
});

test('the web_fetch tool definition matches the model tool shape', () => {
  assert.equal(WEB_TOOLS.length, 1);
  const t = WEB_TOOLS[0];
  assert.equal(t.name, 'web_fetch');
  assert.equal(typeof t.description, 'string');
  assert.equal(t.parameters.type, 'object');
  assert.deepEqual(t.parameters.required, ['url']);
  assert.equal(t.parameters.additionalProperties, false);
});
