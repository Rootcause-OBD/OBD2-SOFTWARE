// Autonomous Missions v1 Host Runtime (Phase 4 — MISSION-COMPLETION.md).
// Provides:
//  1. Durable SHA-256 verified evidence storage (`d1EvidenceStore`)
//  2. Candidate path/diff verifier outside candidate execution (`verifyCandidateChanges`)
//  3. Credential-free, bounded isolated executor adapter (`createIsolatedMissionExecutor`)
//  4. Scheduler & durable lease recovery honoring owner pause/cancel (`tickMissionScheduler`)
//  5. Separate owner-approved draft-PR publication with rollback tracking (`publishReviewedMissionCandidate`)
//
// Security invariant: NEVER reuses the privileged GitHub Actions Bash runner and
// NEVER touches Workspace 002 or RootCause OBD-II production databases.
import { d1Store } from './missions-v1.mjs';
import { advanceMission } from './mission-coordinator.mjs';
import { MISSION_WORKSPACE } from './mission-api.mjs';
import { projectPath } from './project-path.mjs';
import { control } from './upgrade-policy.mjs';

const enc = new TextEncoder();
const SHA = /^[a-f0-9]{40}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const CANDIDATE_REF = /^candidate:[a-f0-9]{64}$/;

const FORBIDDEN_ENV_PATTERN = /^(GH_TOKEN|GITHUB_TOKEN|OLLAMA_API_KEY|ENCRYPTION_KEY|SETUP_CODE_HASH|CLOUDFLARE_.*|STRIPE_.*|AWS_.*|DATABASE_URL|.*_SECRET|.*_PRIVATE_KEY.*)$/i;

export async function sha256Digest(value) {
  const canonical = typeof value === 'string' ? value : JSON.stringify(value);
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(canonical));
  return 'sha256:' + Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}

export function sanitizeIsolatedEnv(rawEnv = {}) {
  const safe = {};
  for (const [k, v] of Object.entries(rawEnv)) {
    if (typeof v === 'string' && !FORBIDDEN_ENV_PATTERN.test(k)) {
      safe[k] = v;
    }
  }
  return safe;
}

export async function verifyCandidateChanges(baseSha, changes = []) {
  if (!SHA.test(baseSha || '')) throw Error('Valid 40-char baseSha required.');
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > 16) {
    throw Error('Candidate patch must contain 1–16 file changes.');
  }
  let totalBytes = 0;
  const normalized = [];
  const seen = new Set();
  for (const c of changes) {
    if (!c || typeof c.path !== 'string' || !projectPath(c.path)) {
      throw Error(`Candidate touches disallowed or unsafe path: ${c?.path || '<empty>'}`);
    }
    if (seen.has(c.path)) throw Error(`Duplicate candidate path: ${c.path}`);
    seen.add(c.path);
    if (typeof c.content !== 'string' && c.delete !== true) {
      throw Error(`Candidate change for ${c.path} requires string content or delete:true.`);
    }
    const size = c.delete === true ? 0 : c.content.length;
    if (size > 200_000) throw Error(`Candidate file ${c.path} exceeds 200 KB ceiling.`);
    totalBytes += size;
    normalized.push(c.delete === true ? { path: c.path, delete: true } : { path: c.path, content: c.content });
  }
  if (totalBytes > 500_000) throw Error('Candidate patch exceeds 500 KB total ceiling.');
  normalized.sort((a, b) => a.path.localeCompare(b.path));
  const hash = (await sha256Digest({ baseSha, files: normalized })).slice(7);
  return {
    checkpoint: 'candidate:' + hash,
    files: normalized,
    totalBytes,
  };
}

export function d1EvidenceStore(db) {
  return {
    async init() {
      await db.prepare(
        `CREATE TABLE IF NOT EXISTS jarvis_mission_evidence (
          digest TEXT PRIMARY KEY,
          mission_id TEXT NOT NULL,
          slice_key TEXT NOT NULL,
          kind TEXT NOT NULL,
          checkpoint TEXT,
          independent_review INTEGER NOT NULL DEFAULT 0,
          payload TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`
      ).run();
    },
    async put({ missionId, sliceKey, kind, checkpoint = null, independentReview = false, record }) {
      await this.init();
      const canonical = JSON.stringify({
        missionId,
        sliceKey,
        kind,
        checkpoint,
        independentReview: Boolean(independentReview),
        record,
      });
      const digest = await sha256Digest(canonical);
      await db.prepare(
        `INSERT OR IGNORE INTO jarvis_mission_evidence
         (digest, mission_id, slice_key, kind, checkpoint, independent_review, payload, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        digest,
        missionId,
        sliceKey,
        kind,
        checkpoint,
        independentReview ? 1 : 0,
        canonical,
        new Date().toISOString()
      ).run();
      return digest;
    },
    async getVerified(digest) {
      if (!DIGEST.test(digest || '')) throw Error('Invalid evidence digest format.');
      await this.init();
      const row = await db.prepare('SELECT * FROM jarvis_mission_evidence WHERE digest = ?').bind(digest).first();
      if (!row) return null;
      const actual = await sha256Digest(row.payload);
      if (actual !== digest) throw Error('Evidence digest integrity verification failed.');
      return {
        digest,
        missionId: row.mission_id,
        sliceKey: row.slice_key,
        kind: row.kind,
        checkpoint: row.checkpoint,
        independentReview: Boolean(row.independent_review),
        data: JSON.parse(row.payload),
      };
    },
  };
}

export function createIsolatedMissionExecutor({
  evidenceStore,
  runSandboxSlice,
  maxModelCalls = 6,
  maxMemoryMb = 512,
}) {
  if (!evidenceStore || typeof runSandboxSlice !== 'function') {
    throw Error('Isolated mission executor requires evidenceStore and runSandboxSlice.');
  }
  const records = new Map();

  return {
    async start(slice) {
      if (slice.scope?.workspace !== MISSION_WORKSPACE) {
        throw Error('Isolated executor refuses non-rootcause mission workspace.');
      }
      if (records.has(slice.key)) return;

      const missionId = slice.key.split(':')[0];
      const sandboxSpec = Object.freeze({
        network: 'none',
        readOnlyRootfs: true,
        dropAllCapabilities: true,
        credentials: 'none',
        maxModelCalls,
        maxMemoryMb,
        deadlineAt: slice.until,
        env: sanitizeIsolatedEnv({ CI: '1', TZ: 'Australia/Adelaide' }),
      });

      records.set(slice.key, { status: 'running', key: slice.key, lease: slice.lease });

      try {
        const raw = await runSandboxSlice(slice, sandboxSpec);
        let checkpoint = slice.checkpoint;
        if (slice.kind === 'patch' && raw.outcome === 'passed') {
          const verified = await verifyCandidateChanges(slice.baseSha, raw.changes || []);
          checkpoint = verified.checkpoint;
        }
        const independentReview = slice.kind === 'review' && raw.independentReview === true;
        const checks = Array.isArray(raw.checks) ? raw.checks : [];
        const evidence = await evidenceStore.put({
          missionId,
          sliceKey: slice.key,
          kind: slice.kind,
          checkpoint,
          independentReview,
          record: {
            baseSha: slice.baseSha,
            inputCheckpoint: slice.checkpoint,
            outcome: raw.outcome,
            checks,
            sandbox: { network: 'none', credentials: 'none', maxModelCalls, maxMemoryMb },
          },
        });
        records.set(slice.key, {
          status: raw.outcome === 'stopped' ? 'stopped' : 'finished',
          key: slice.key,
          lease: slice.lease,
          baseSha: slice.baseSha,
          kind: slice.kind,
          outcome: raw.outcome,
          checks,
          inputCheckpoint: slice.checkpoint,
          checkpoint: slice.kind === 'patch' && raw.outcome === 'passed' ? checkpoint : slice.checkpoint,
          independentReview,
          isolated: true,
          noExternalEffects: true,
          retrySafe: raw.retrySafe === true,
          executorStopped: raw.outcome === 'stopped',
          evidence,
        });
      } catch (err) {
        const evidence = await evidenceStore.put({
          missionId,
          sliceKey: slice.key,
          kind: slice.kind,
          checkpoint: slice.checkpoint,
          independentReview: false,
          record: { error: String(err?.message || err).slice(0, 500) },
        });
        records.set(slice.key, {
          status: 'finished',
          key: slice.key,
          lease: slice.lease,
          baseSha: slice.baseSha,
          kind: slice.kind,
          outcome: 'failed',
          checks: [{ name: 'isolated-executor-gate', exitCode: 1 }],
          inputCheckpoint: slice.checkpoint,
          isolated: true,
          noExternalEffects: true,
          retrySafe: false,
          evidence,
        });
      }
    },
    async lookup(key, lease) {
      const rec = records.get(key);
      if (!rec || rec.lease !== lease) return null;
      return { ...rec };
    },
    async stop(key, lease) {
      const rec = records.get(key);
      if (!rec || rec.lease !== lease) return false;
      const missionId = key.split(':')[0];
      const evidence = await evidenceStore.put({
        missionId,
        sliceKey: key,
        kind: rec.kind || 'stop',
        checkpoint: null,
        independentReview: false,
        record: { stoppedByCoordinator: true },
      });
      records.set(key, {
        ...rec,
        status: 'stopped',
        outcome: 'stopped',
        executorStopped: true,
        isolated: true,
        noExternalEffects: true,
        evidence,
      });
      return true;
    },
  };
}

export async function tickMissionScheduler(env, { executor, now = Date.now(), leaseMs = 300_000 }) {
  const store = d1Store(env.DB);
  await store.init();
  const policy = await control(env);
  const rows = (
    await env.DB.prepare('SELECT id, owner, workspace, state FROM jarvis_missions_v1 WHERE workspace = ?')
      .bind(MISSION_WORKSPACE)
      .all()
  ).results || [];

  const summary = [];
  for (const row of rows) {
    const state = JSON.parse(row.state);
    if (['completed', 'cancelled', 'expired'].includes(state.status)) continue;
    // When global execution is paused, never claim new queued slices, but DO allow
    // active/blocked/cancel_requested missions to reconcile or stop cleanly.
    if (policy.paused && !state.active) continue;
    const scope = { owner: row.owner, workspace: MISSION_WORKSPACE };
    const lease = 'lease-' + crypto.randomUUID();
    const updated = await advanceMission({
      store,
      executor,
      id: row.id,
      scope,
      now,
      lease,
      leaseMs,
    });
    summary.push({ id: updated.id, status: updated.status, cursor: updated.cursor, slices: updated.slices });
  }
  return { processed: summary.length, missions: summary };
}

export async function publishReviewedMissionCandidate(env, {
  missionId,
  scope,
  evidenceStore,
  githubPublish,
  ownerApproved = false,
}) {
  if (ownerApproved !== true) {
    throw Object.assign(new Error('Explicit owner approval is required before publishing a mission candidate.'), { status: 403 });
  }
  if (!scope || scope.workspace !== MISSION_WORKSPACE) {
    throw Object.assign(new Error('Invalid mission workspace scope.'), { status: 403 });
  }
  const store = d1Store(env.DB);
  await store.init();
  const state = await store.get(missionId, scope);
  if (!state) throw Object.assign(new Error('Mission not found.'), { status: 404 });
  if (state.status !== 'completed') {
    throw Object.assign(new Error('Only completed missions can be published as a draft PR.'), { status: 409 });
  }
  if (!CANDIDATE_REF.test(state.checkpoint || '')) {
    throw Object.assign(new Error('Inspection-only missions have no candidate diff to publish.'), { status: 400 });
  }

  // Verify stored SHA-256 evidence digests prove both test AND independent review
  // ran against the exact final immutable candidate checkpoint.
  let verifiedTest = false;
  let verifiedReview = false;
  for (const step of state.steps) {
    if (!step.evidence) continue;
    const ev = await evidenceStore.getVerified(step.evidence);
    if (!ev || ev.missionId !== missionId) {
      throw Object.assign(new Error('Mission evidence digest missing or tampered.'), { status: 409 });
    }
    if (step.kind === 'test' && ev.checkpoint === state.checkpoint && ev.data?.record?.outcome === 'passed') {
      verifiedTest = true;
    }
    if (step.kind === 'review' && ev.checkpoint === state.checkpoint && ev.independentReview === true && ev.data?.record?.outcome === 'passed') {
      verifiedReview = true;
    }
  }
  if (!verifiedTest || !verifiedReview) {
    throw Object.assign(new Error('Candidate requires verified test and independent review digests on the final checkpoint.'), { status: 409 });
  }

  const branch = `jarvis/mission-${missionId}`;
  const published = await githubPublish({
    missionId,
    branch,
    baseSha: state.baseSha,
    checkpoint: state.checkpoint,
    draft: true,
  });

  return {
    ok: true,
    missionId,
    branch,
    draftPrUrl: published.prUrl || null,
    commitSha: published.commitSha,
    rollbackRef: state.baseSha,
  };
}
