import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { install, parseArgs } from '../install.mjs';

const engineFiles = [
  'livingspec-wake-engine/LICENSE',
  'livingspec-wake-engine/claims.mjs',
  'livingspec-wake-engine/digest.mjs',
  'livingspec-wake-engine/green.mjs',
  'livingspec-wake-engine/index.mjs',
  'livingspec-wake-engine/lock.mjs',
  'livingspec-wake-engine/mailbox.mjs',
  'livingspec-wake-engine/package.json',
  'livingspec-wake-engine/report.mjs',
  'livingspec-wake-engine/scope.mjs',
  'livingspec-wake-engine/sessions.mjs',
  'livingspec-wake-engine/stale.mjs',
  'livingspec-wake-engine/state.mjs',
  'livingspec-wake-engine/takeover.mjs',
  'livingspec-wake-engine/time.mjs',
  'livingspec-wake-engine/wake.mjs',
];

const installed = target =>
  fs
    .readdirSync(target, { recursive: true })
    .filter(file => fs.statSync(path.join(target, file)).isFile())
    .sort();

const withTarget = run => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-install-'));
  try {
    run(target);
  } finally {
    fs.rmSync(target, { recursive: true, force: true });
  }
};

test('installing a hook copies the files it imports', () =>
  withTarget(target => {
    const { files, settings } = install({ names: ['answer-waiter'], target });
    assert.deepEqual(files, [
      'livingspec-answer-waiter.mjs',
      'livingspec-connection.mjs',
      'livingspec-error-report.mjs',
      'livingspec-retry.mjs',
      ...engineFiles,
    ]);
    assert.deepEqual(settings, ['settings/answer-waiter.settings.json']);
    assert.deepEqual(installed(target), files);
  }));

test('with no names, refreshes the kit hooks already installed and what they now import', () =>
  withTarget(target => {
    fs.writeFileSync(path.join(target, 'livingspec-assignment-waiter.mjs'), 'old');
    fs.writeFileSync(path.join(target, 'someone-elses-hook.mjs'), 'keep');
    const { files } = install({ names: [], target });
    assert.deepEqual(files, [
      'livingspec-assignment-waiter.mjs',
      'livingspec-connection.mjs',
      'livingspec-error-report.mjs',
      'livingspec-retry.mjs',
      ...engineFiles,
    ]);
    assert.notEqual(fs.readFileSync(path.join(target, 'livingspec-assignment-waiter.mjs'), 'utf8'), 'old');
    assert.equal(fs.readFileSync(path.join(target, 'someone-elses-hook.mjs'), 'utf8'), 'keep');
  }));

test('the Codex answer waiter brings the Claude waiter it imports', () =>
  withTarget(target => {
    const { files } = install({ names: ['codex-answer-waiter'], target });
    assert.ok(files.includes('livingspec-answer-waiter.mjs'));
    assert.ok(files.includes('livingspec-wake-engine/index.mjs'));
  }));

test('an unknown hook name fails without copying anything', () =>
  withTarget(target => {
    assert.throws(() => install({ names: ['nope'], target }), /No hook named nope/);
    assert.deepEqual(fs.readdirSync(target), []);
  }));

test('the command line keeps every hook name and reads --target and --codex', () => {
  assert.deepEqual(parseArgs(['logrun-reminder'], '/home/me'), {
    names: ['logrun-reminder'],
    target: '/home/me/.claude/hooks',
  });
  assert.deepEqual(parseArgs(['--codex', 'agent-hooks', 'codex-answer-waiter'], '/home/me'), {
    names: ['agent-hooks', 'codex-answer-waiter'],
    target: '/home/me/.codex/hooks',
  });
  assert.deepEqual(parseArgs(['answer-waiter', '--target', '/tmp/hooks'], '/home/me'), {
    names: ['answer-waiter'],
    target: '/tmp/hooks',
  });
});
