// Request authentication for the JARVIS GitHub Actions runner.
//
// Every runner request carries a fresh GitHub OIDC token (verified in
// runner.mjs). On top of that:
//   * each OIDC token (jti) is single-use, so a captured token cannot be replayed;
//   * claim/result requests must come from a job bound to the protected
//     `jarvis-runner` GitHub environment (an OIDC claim GitHub signs);
//   * the workflow actor must be on an allow-list;
//   * when RUNNER_HMAC_SECRET is configured, claim/result requests must also be
//     HMAC-SHA256 signed over timestamp, nonce, path and body, within 5 minutes,
//     with a single-use nonce.
// Uses only Web Crypto, so it runs unchanged in Cloudflare Workers and Node.

export const RUNNER_ENVIRONMENT = 'jarvis-runner';
export const DEFAULT_ACTORS = Object.freeze(['fadedyouth987']);
export const SIGNATURE_WINDOW_MS = 5 * 60 * 1000;
const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

export function allowedActors(env) {
  const raw = typeof env?.RUNNER_ALLOWED_ACTORS === 'string' ? env.RUNNER_ALLOWED_ACTORS : '';
  const list = raw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return list.length ? list : [...DEFAULT_ACTORS];
}

export function killSwitchOn(env) {
  return /^(?:1|on|true|yes)$/i.test(String(env?.RUNNER_KILL_SWITCH || '').trim());
}

export async function sha256Hex(text) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

function sameHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signatureBase(timestamp, nonce, path, bodyText) {
  return 'jarvis-runner-v1\n' + timestamp + '\n' + nonce + '\n' + path + '\n' + await sha256Hex(bodyText);
}

// Runner side: headers to add to a request.
export async function signRunnerRequest(secret, path, bodyText, {now = Date.now(), nonce = crypto.randomUUID()} = {}) {
  const timestamp = String(now);
  return {'X-Jarvis-Timestamp': timestamp, 'X-Jarvis-Nonce': nonce, 'X-Jarvis-Signature': 'v1=' + await hmacHex(secret, await signatureBase(timestamp, nonce, path, bodyText))};
}

// Worker side: verify headers. Returns the nonce (caller must consume it once).
export async function verifyRunnerSignature(secret, headers, path, bodyText, {now = Date.now()} = {}) {
  const timestamp = headers.get('x-jarvis-timestamp') || '', nonce = headers.get('x-jarvis-nonce') || '', signature = headers.get('x-jarvis-signature') || '';
  if (!/^\d{13}$/.test(timestamp) || !/^[0-9a-f-]{36}$/.test(nonce) || !/^v1=[0-9a-f]{64}$/.test(signature)) fail(401, 'Signed runner request required.');
  if (Math.abs(now - Number(timestamp)) > SIGNATURE_WINDOW_MS) fail(401, 'Runner request signature expired.');
  const expected = 'v1=' + await hmacHex(secret, await signatureBase(timestamp, nonce, path, bodyText));
  if (!sameHex(signature, expected)) fail(401, 'Invalid runner request signature.');
  return {nonce, expires: Number(timestamp) + SIGNATURE_WINDOW_MS};
}

// Single-use markers (OIDC jti and HMAC nonces) in D1.
export async function consumeOnce(env, key, expires) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS runner_replay(key TEXT PRIMARY KEY, expires INTEGER NOT NULL)').run();
  await env.DB.prepare('DELETE FROM runner_replay WHERE expires < ?').bind(Date.now()).run();
  const result = await env.DB.prepare('INSERT OR IGNORE INTO runner_replay(key, expires) VALUES (?, ?)').bind(String(key).slice(0, 200), Math.floor(expires)).run();
  if (!result.meta?.changes) fail(401, 'Runner request was already used (replay rejected).');
}
