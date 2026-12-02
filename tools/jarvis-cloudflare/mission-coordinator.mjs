// Host-only mission dispatcher. The injected executor must be independently authenticated,
// credential-free for candidate execution, isolated and idempotent by slice key.
// Do not expose these functions or accept executor reports through public request bodies.
const SHA = /^[a-f0-9]{40}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const CHECKPOINT = /^[a-zA-Z0-9:_-]{1,160}$/;

export function resultEvent(state, report) {
  const active = state.active;
  const stage = state.steps[state.cursor];
  if (!active || !stage || !report || report.key !== active.key ||
      report.lease !== active.lease || report.baseSha !== state.baseSha ||
      report.kind !== stage.kind || !DIGEST.test(report.evidence || '')) {
    throw Error('Executor evidence does not match the claimed slice');
  }
  if (report.noExternalEffects !== true || report.isolated !== true) {
    throw Error('Executor isolation and no external effects must be verified');
  }
  if (!['passed','failed','needs_input','stopped'].includes(report.outcome)) {
    throw Error('Invalid executor outcome');
  }
  if (report.outcome === 'passed') {
    if (!Array.isArray(report.checks) || !report.checks.length ||
        report.checks.some(c => !c || typeof c.name !== 'string' ||
          !c.name.trim() || c.exitCode !== 0)) throw Error('Verified named checks required');
    if (stage.kind === 'patch' && !CHECKPOINT.test(report.checkpoint || '')) {
      throw Error('Patch must produce an immutable candidate reference');
    }
    if (stage.kind === 'test' || stage.kind === 'review') {
      const expectedCandidate = state.checkpoint ?? 'base:' + state.baseSha;
      if (report.inputCheckpoint !== expectedCandidate ||
          (report.checkpoint != null && report.checkpoint !== expectedCandidate)) {
        throw Error('Test and review must verify the same candidate');
      }
      if (stage.kind === 'review' && report.independentReview !== true) {
        throw Error('Independent review required');
      }
    }
  }
  return {
    type:'result', key:active.key, lease:active.lease, verified:true,
    outcome:report.outcome, checks:report.checks, evidence:report.evidence,
    // Only a successful patch changes the candidate. Failed or paused stages
    // cannot quietly replace a candidate which a later test will verify.
    ...(stage.kind === 'patch' && report.outcome === 'passed' ? {checkpoint:report.checkpoint} : {}),
    retrySafe:report.retrySafe === true, noExternalEffects:true
  };
}

export async function advanceMission({store, executor, id, scope, now, lease, leaseMs=300000}) {
  const state = await store.get(id, scope);
  if (!state || !SHA.test(state.baseSha || '')) throw Error('Pinned mission unavailable');
  const apply = event => store.apply(id, scope, event, now);
  if (['completed','cancelled','expired'].includes(state.status)) return state;
  if (state.active) {
    // A failed dispatch or restarted coordinator never submits the slice again.
    // The executor lookup must be authoritative; missing is not proof of stop.
    const report = await executor.lookup(state.active.key, state.active.lease);
    if (state.status === 'blocked') {
      if ((report?.status === 'stopped' || (report?.status === 'finished' && report.executorStopped === true)) && report.key === state.active.key &&
          report.lease === state.active.lease && report.noExternalEffects === true &&
          report.isolated === true && DIGEST.test(report.evidence || '')) {
        return apply({type:'reconcile',executorStopped:true,noExternalEffects:true});
      }
      if (state.stopIntent === 'cancel') await executor.stop(state.active.key, state.active.lease);
      return state;
    }
    if (state.stopIntent === 'cancel' || state.status === 'cancel_requested') {
      if (report?.status !== 'finished' && report?.status !== 'stopped') {
        await executor.stop(state.active.key, state.active.lease);
      }
    }
    if (now >= state.active.until) return apply({type:'tick'});
    if (report?.status === 'finished' || report?.status === 'stopped') {
      return apply(resultEvent(state, report));
    }
    return state;
  }
  if (state.status !== 'queued') return state;
  const claimed = await apply({type:'claim',lease,leaseMs});
  if (claimed.status !== 'running') return claimed;
  const step = claimed.steps[claimed.cursor];
  // This happens only after the store has durably claimed the slice. Any
  // ambiguous error is left running for reconciliation; never blindly retry.
  await executor.start({
    key:claimed.active.key,lease:claimed.active.lease,until:claimed.active.until,
    baseSha:claimed.baseSha,kind:step.kind,task:step.task,
    checkpoint:claimed.checkpoint ?? 'base:' + claimed.baseSha,scope:{...claimed.scope}
  });
  return claimed;
}
