import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
  listedChecks,
  runByLoader,
  runStopChecks,
} from '../hooks/livingspec-stop-checks.mjs';

const hook = name => new URL(`../hooks/${name}`, import.meta.url).pathname;
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'stop-checks-'));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const jsonl = entries => entries.map(entry => JSON.stringify(entry)).join('\n');

test('only plain hook file names are listed', () => {
  const dir = tempDir();
  const file = path.join(dir, 'checks.json');
  writeJson(file, {
    checks: [
      { module: 'a-check.mjs' },
      { module: '../outside.mjs' },
      { module: '/abs/path.mjs' },
      { module: 'not-a-module.js' },
    ],
  });
  assert.deepEqual(listedChecks(file).map(check => check.module), ['a-check.mjs']);
  assert.equal(runByLoader('a-check.mjs', file), true);
  assert.equal(runByLoader('other.mjs', file), false);
  assert.deepEqual(listedChecks(path.join(dir, 'missing.json')), []);
});

test('listed checks run with their own env, and a failing one is skipped', async () => {
  const dir = tempDir();
  fs.writeFileSync(
    path.join(dir, 'greets.mjs'),
    'export const stopCheck = (input, env) => `${env.GREETING} ${input.who}`;',
  );
  fs.writeFileSync(path.join(dir, 'throws.mjs'), 'export const stopCheck = () => { throw new Error("x"); };');
  fs.writeFileSync(path.join(dir, 'quiet.mjs'), 'export const stopCheck = () => null;');
  const file = path.join(dir, 'checks.json');
  writeJson(file, {
    checks: [
      { module: 'throws.mjs' },
      { module: 'greets.mjs', env: { GREETING: 'hello' } },
      { module: 'quiet.mjs' },
    ],
  });
  assert.deepEqual(await runStopChecks({ who: 'Dylan' }, { file, dir, env: {} }), ['hello Dylan']);
});

test('a session that runs only the LogRun reminder still gets the listed checks', () => {
  const dir = tempDir();
  const transcript = path.join(dir, 't.jsonl');
  fs.writeFileSync(
    transcript,
    jsonl([
      { type: 'user', message: { content: [{ type: 'text', text: 'which one?' }] } },
      {
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'q1',
              name: 'AskUserQuestion',
              input: { questions: [{ question: 'Ship A or B?', options: [{ label: '1 — A' }, { label: '2 — B' }] }] },
            },
          ],
        },
      },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Changed: x\nDo: approve the deploy' }] } },
    ]),
  );
  const checks = path.join(dir, 'checks.json');
  writeJson(checks, {
    checks: [
      { module: 'livingspec-writeback-check.mjs' },
      { module: 'livingspec-needs-you-check.mjs', env: { LIVINGSPEC_NEEDS_YOU_MARKER: '^\\s*Do:\\s*(.+)$' } },
    ],
  });
  const env = { ...process.env, HOME: dir, LIVINGSPEC_TOKEN: 'test', LIVINGSPEC_STOP_CHECKS: checks };
  const input = JSON.stringify({ transcript_path: transcript, session_id: 's', cwd: dir });

  const result = spawnSync('node', [hook('livingspec-logrun-reminder.mjs')], { input, env, timeout: 10000 });

  assert.equal(result.status, 0, String(result.stderr));
  const { decision, reason } = JSON.parse(String(result.stdout));
  assert.equal(decision, 'block');
  assert.match(reason, /Chat decisions with no Living Spec record:\n- Ship A or B\?/);
  assert.match(reason, /asks the person to act \("approve the deploy"\)/);

  for (const name of ['livingspec-writeback-check.mjs', 'livingspec-needs-you-check.mjs']) {
    const own = spawnSync('node', [hook(name), 'stop'], {
      input,
      env: { ...env, LIVINGSPEC_NEEDS_YOU_MARKER: '^\\s*Do:\\s*(.+)$' },
      timeout: 10000,
    });
    assert.equal(String(own.stdout), '', `${name} should leave a listed check to the loader`);
  }
});
