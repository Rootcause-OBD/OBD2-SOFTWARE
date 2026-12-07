// The dedicated runner starts as a staging-only, read-only smoke lane.
export const WORKSTATION_ORIGIN = 'https://jarvis-rootcause.rootcause669.workers.dev';
const ORIGIN = 'https://jarvis-dev-runner-pilot.rootcause669.workers.dev';
const KEY = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const encoder = new TextEncoder();
// Allowlisted checks the isolated staging lane may run. Node-only, so they run in
// the pinned smoke image with no extra toolchain, and every one runs inside the same
// hardened sandbox (network-none, read-only source, non-root, resource-limited). A
// check job may carry [{check:'<id>'}]; an empty/absent selector means 'smoke'.
// Adding a non-node check requires the sandbox image to include that toolchain, so
// keep this list to commands the pinned JARVIS_SMOKE_IMAGE can actually run.
export const DEDICATED_CHECKS = {
  smoke: 'node --test tools/jarvis-cloudflare/tests/project.test.mjs',
  tests: 'node --test tools/jarvis-cloudflare/tests/*.test.mjs',
};
export const DEDICATED_SMOKE_CHECK = DEDICATED_CHECKS.smoke;

// edits is the job's parsed edits array (a check job may carry [{check:'<id>'}]).
// Returns the allowlisted check id, or null when the selector is not allowlisted.
export function dedicatedCheckId(edits) {
  const id = Array.isArray(edits) && edits[0] && typeof edits[0].check === 'string' ? edits[0].check : 'smoke';
  return Object.prototype.hasOwnProperty.call(DEDICATED_CHECKS, id) ? id : null;
}
// The exact command for a check job's selector, or null when it is not allowlisted.
export function dedicatedCheckCommand(edits) {
  const id = dedicatedCheckId(edits);
  return id ? DEDICATED_CHECKS[id] : null;
}

// Every kind of job the isolated staging lane may run. All are node-only and
// offline, so they run in the pinned image with no extra toolchain: an
// allowlisted smoke check, or an agent-profile `verify` (apply an approved
// proposal's edits to the extracted checkout, then run the jarvis suite). The
// lane never commits, pushes or opens a PR — publication stays in GitHub Actions.
export function dedicatedLaneJob(kind, profile) {
  return (kind === 'check' && profile === 'smoke') || (kind === 'verify' && profile === 'agent');
}
// The exact command the isolated lane runs for a dedicated job, or null when the
// job is not one the lane may run. `edits` is the job's parsed edits array (a
// check job may carry [{check:'<id>'}]; a verify job carries its source edits).
export function dedicatedJobCommand({kind, profile, edits} = {}) {
  if (kind === 'check' && profile === 'smoke') return dedicatedCheckCommand(edits);
  if (kind === 'verify' && profile === 'agent') return DEDICATED_CHECKS.tests;
  return null;
}

export function dedicatedSmokeEnabled(env, origin) {
  return origin === ORIGIN && env.JARVIS_DEDICATED_SMOKE === '1' &&
    KEY.test(env.JARVIS_DEDICATED_SMOKE_TOKEN ?? '');
}

export function workstationEnabled(env, origin) {
  return origin === WORKSTATION_ORIGIN && env.JARVIS_WORKSTATION === '1' &&
    KEY.test(env.JARVIS_WORKSTATION_TOKEN ?? '');
}

export async function dedicatedSmokeClaims(env, origin, headers) {
  const authorization = headers.get('authorization') ?? '';
  if (!authorization.startsWith('JarvisDedicated ')) return null;
  const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };
  const workstation = workstationEnabled(env, origin);
  if (!workstation && !dedicatedSmokeEnabled(env, origin)) fail(403, 'Isolated runner unavailable.');
  const secret = workstation ? env.JARVIS_WORKSTATION_TOKEN : env.JARVIS_DEDICATED_SMOKE_TOKEN;
  const key = authorization.slice('JarvisDedicated '.length);
  const run = headers.get('x-jarvis-run-id') ?? '';
  if (!KEY.test(key) || !UUID.test(run)) fail(401, 'Invalid dedicated runner identity.');
  const [expected, actual] = await Promise.all([secret, key]
    .map(value => crypto.subtle.digest('SHA-256', encoder.encode(value))));
  // Compare every byte of the fixed-size digests.
  const a = new Uint8Array(expected), b = new Uint8Array(actual);
  let different = 0;
  for (let i = 0; i < 32; i++) different |= a[i] ^ b[i];
  if (different !== 0) fail(401, 'Invalid dedicated runner identity.');
  return {run_id: (workstation ? 'workstation:' : 'dedicated:') + run, run_attempt: '1', workflow_sha: null, dedicated: true, workstation};
}

export {ORIGIN as DEDICATED_STAGING_ORIGIN};
