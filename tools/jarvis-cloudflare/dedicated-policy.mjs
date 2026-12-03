// The dedicated runner starts as a staging-only, read-only smoke lane.
const ORIGIN = 'https://jarvis-dev-runner-pilot.rootcause669.workers.dev';
const KEY = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const encoder = new TextEncoder();
export const DEDICATED_SMOKE_CHECK = 'node --test tools/jarvis-cloudflare/tests/project.test.mjs';

export function dedicatedSmokeEnabled(env, origin) {
  return origin === ORIGIN && env.JARVIS_DEDICATED_SMOKE === '1' &&
    KEY.test(env.JARVIS_DEDICATED_SMOKE_TOKEN ?? '');
}

export async function dedicatedSmokeClaims(env, origin, headers) {
  const authorization = headers.get('authorization') ?? '';
  if (!authorization.startsWith('JarvisDedicated ')) return null;
  const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };
  if (!dedicatedSmokeEnabled(env, origin)) fail(403, 'Dedicated staging runner unavailable.');
  const key = authorization.slice('JarvisDedicated '.length);
  const run = headers.get('x-jarvis-run-id') ?? '';
  if (!KEY.test(key) || !UUID.test(run)) fail(401, 'Invalid dedicated runner identity.');
  const [expected, actual] = await Promise.all([env.JARVIS_DEDICATED_SMOKE_TOKEN, key]
    .map(value => crypto.subtle.digest('SHA-256', encoder.encode(value))));
  // Compare every byte of the fixed-size digests.
  const a = new Uint8Array(expected), b = new Uint8Array(actual);
  let different = 0;
  for (let i = 0; i < 32; i++) different |= a[i] ^ b[i];
  if (different !== 0) fail(401, 'Invalid dedicated runner identity.');
  return {run_id: 'dedicated:' + run, run_attempt: '1', workflow_sha: null, dedicated: true};
}

export function dedicatedSmokeJob(kind, profile) {
  return kind === 'check' && profile === 'smoke';
}

export {ORIGIN as DEDICATED_STAGING_ORIGIN};
