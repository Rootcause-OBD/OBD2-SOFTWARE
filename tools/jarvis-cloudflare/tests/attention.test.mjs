import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attentionId,
  buildAttentionItems,
  attentionBadgeCount,
} from '../attention.mjs';
import {
  buildCapabilityDashboard,
  capabilityStatusLabel,
} from '../capability-status.mjs';
import { renderAwarenessHubHTML } from '../hub-ui.mjs';

test('buildAttentionItems aggregates pending HQ signals and respects mutes', () => {
  const items = buildAttentionItems({
    approvals: [
      { id: 'a1', title: 'Launch review', content: 'Sign off', status: 'pending', created_at: '2026-12-13T01:00:00Z' },
      { id: 'a2', title: 'Done', content: 'x', status: 'approved', created_at: '2026-12-13T00:00:00Z' },
    ],
    upgradeProposals: [
      { id: 'u1', title: 'Exact patch', status: 'pending', created_at: '2026-12-13T02:00:00Z' },
    ],
    tasks: [
      { id: 't1', title: 'Urgent fix', status: 'open', priority: 'high', created_at: '2026-12-13T00:30:00Z' },
      { id: 't2', title: 'Normal', status: 'open', priority: 'normal', created_at: '2026-12-13T00:20:00Z' },
    ],
    runner: {
      jobs: [
        { id: 'j1', title: 'Smoke failed', status: 'failed', summary: 'tests failed', completed_at: '2026-12-13T03:00:00Z' },
        { id: 'j2', title: 'Queued', status: 'queued' },
      ],
    },
    brain: {
      runs: [{ id: 'br1', status: 'error', summary: 'Index timeout', finished_at: '2026-12-13T04:00:00Z' }],
    },
    mutedIds: [attentionId('approval', 'a1')],
  });

  const ids = items.map(i => i.id);
  assert.ok(!ids.includes('approval:a1'), 'muted approval hidden');
  assert.ok(ids.includes('upgrade:u1'));
  assert.ok(ids.includes('task:t1'));
  assert.ok(!ids.includes('task:t2'), 'normal tasks excluded');
  assert.ok(ids.includes('runner:j1'));
  assert.ok(ids.includes('brain:br1'), 'brain mute key is per-run');
  assert.equal(items[0].id, 'brain:br1', 'newest first');
  assert.equal(attentionBadgeCount(items), items.length);

  const mutedLater = buildAttentionItems({
    brain: {
      runs: [{ id: 'br2', status: 'error', summary: 'New failure', finished_at: '2026-12-13T05:00:00Z' }],
    },
    mutedIds: ['brain:br1'],
  });
  assert.ok(mutedLater.some(i => i.id === 'brain:br2'), 'later brain failure still surfaces');
});

test('buildCapabilityDashboard labels Workspace-only surfaces honestly', () => {
  const snap = buildCapabilityDashboard({
    registry: {
      tools: [{ id: 'tool:voice', title: 'Voice', enabled: true, description: 'Browser voice' }],
      packs: [{ id: 'pack:gstack', title: 'gstack', enabled: false, description: 'off' }],
      connectors: [{ id: 'stripe', connected: true, enabled: true }],
      counts: { connectorsTotal: 1 },
    },
    runner: { enabled: true, connected: true },
    brain: { enabled: true, indexedFiles: 10, eligibleFiles: 20 },
    ai: true,
    upgrade: { paused: false },
  });

  assert.ok(snap.summary.ready >= 1);
  const ws = snap.rows.filter(r => r.status === 'workspace_only');
  assert.ok(ws.length >= 3);
  assert.equal(capabilityStatusLabel('workspace_only'), 'Workspace only');
  assert.ok(ws.every(r => r.go?.href), 'Workspace rows deep-link out of HQ');
  assert.equal(snap.rows.find(r => r.id === 'pack:gstack')?.status, 'disabled');
});

test('renderAwarenessHubHTML includes Go/Mute and capability honesty', () => {
  const html = renderAwarenessHubHTML({
    approvals: [{ id: 'a1', title: 'Need review', content: 'Please', status: 'pending', created_at: '2026-12-13T01:00:00Z' }],
    upgradeProposals: [],
    tasks: [],
    runner: { jobs: [] },
    brain: {},
    attentionMutedIds: [],
    registry: { tools: [], packs: [], connectors: [], counts: {} },
    ai: false,
    upgrade: {},
  }, { awarenessTab: 'inbox' });

  assert.match(html, /Attention Inbox/);
  assert.match(html, /Need review/);
  assert.match(html, /data-attention-mute="approval:a1"/);
  assert.match(html, />Go</);

  const caps = renderAwarenessHubHTML({
    approvals: [],
    upgradeProposals: [],
    tasks: [],
    runner: { enabled: false },
    brain: { enabled: false },
    attentionMutedIds: [],
    registry: { tools: [], packs: [], connectors: [], counts: {} },
    ai: false,
    upgrade: { paused: true },
  }, { awarenessTab: 'capabilities', workspaceUrl: 'http://127.0.0.1:3000/workspace' });

  assert.match(caps, /Workspace only/);
  assert.match(caps, /Open Workspace/);
  assert.match(caps, /live “what can Jarvis do now”|Capabilities/i);
});
