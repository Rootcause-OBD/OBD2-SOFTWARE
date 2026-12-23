import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_WORKSPACE_VOICE_URL,
  wakeCommand,
  workspaceVoiceUrl,
} from '../ui/voice.js';

test('wakeCommand detects Jarvis wake and strips the phrase', () => {
  assert.deepEqual(wakeCommand('hey Jarvis open the runner'), {
    wake: true,
    command: 'open the runner',
  });
  assert.deepEqual(wakeCommand('ignore this', false), { wake: false, command: '' });
  assert.deepEqual(wakeCommand('continue', true), { wake: true, command: 'continue' });
});

test('workspaceVoiceUrl keeps http(s) and defaults path to /workspace', () => {
  assert.equal(workspaceVoiceUrl(''), DEFAULT_WORKSPACE_VOICE_URL);
  assert.equal(workspaceVoiceUrl('http://127.0.0.1:3000'), 'http://127.0.0.1:3000/workspace');
  assert.equal(
    workspaceVoiceUrl('http://127.0.0.1:3000/workspace?id=1'),
    'http://127.0.0.1:3000/workspace?id=1',
  );
  assert.equal(workspaceVoiceUrl('ftp://evil'), DEFAULT_WORKSPACE_VOICE_URL);
  assert.equal(workspaceVoiceUrl('not a url'), DEFAULT_WORKSPACE_VOICE_URL);
});
