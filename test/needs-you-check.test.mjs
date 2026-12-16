import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { needsYouGap, needsYouGapInTail } from '../hooks/livingspec-needs-you-check.mjs';

const marker = /^\s*Do:\s*(.+)$/;
const person = text => ({ type: 'user', message: { content: [{ type: 'text', text }] } });
const reminder = { type: 'user', message: { content: [{ type: 'text', text: '<system-reminder>x</system-reminder>' }] } };
const said = text => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
const called = name => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id: name, name, input: {} }] } });

test('an ask with nothing in Needs you is caught', () => {
  assert.equal(
    needsYouGap([person('fix it'), said('Changed: x\nDo: approve the deploy\nNext: y')], { marker }),
    'approve the deploy',
  );
});

test('a plan step, plan update or question in the same turn covers it, on any server name', () => {
  for (const name of ['mcp__livingspec__SetPlan', 'mcp__livingspec-qa__UpdatePlanStep', 'mcp__claude_ai_LivingSpec__AskQuestion']) {
    assert.equal(needsYouGap([person('fix it'), called(name), said('Do: approve the deploy')], { marker }), null);
  }
});

test('"nothing", no ask line and a plan call before the last person message stay quiet', () => {
  assert.equal(needsYouGap([person('a'), said('Do: nothing')], { marker }), null);
  assert.equal(needsYouGap([person('a'), said('All done.')], { marker }), null);
  assert.equal(
    needsYouGap([called('mcp__livingspec__SetPlan'), person('a'), reminder, said('Do: sign in')], { marker }),
    'sign in',
  );
});

test('the hook stays quiet when the stop hook is already active or no marker is set', async () => {
  const { spawnSync } = await import('node:child_process');
  const hook = new URL('../hooks/livingspec-needs-you-check.mjs', import.meta.url).pathname;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'needs-you-'));
  const transcript = path.join(dir, 't.jsonl');
  fs.writeFileSync(transcript, [person('a'), said('Do: sign in')].map(JSON.stringify).join('\n'));
  const run = (env, extra = {}) =>
    spawnSync(process.execPath, [hook], {
      input: JSON.stringify({ transcript_path: transcript, ...extra }),
      env: {
        ...process.env,
        LIVINGSPEC_STOP_CHECKS: path.join(dir, 'no-stop-checks.json'),
        ...env,
      },
      encoding: 'utf8',
    }).stdout;
  try {
    assert.match(run({ LIVINGSPEC_NEEDS_YOU_MARKER: '^Do:\\s*(.+)$' }), /"decision":"block"/);
    assert.equal(run({ LIVINGSPEC_NEEDS_YOU_MARKER: '^Do:\\s*(.+)$' }, { stop_hook_active: true }), '');
    assert.equal(run({ LIVINGSPEC_NEEDS_YOU_MARKER: '' }), '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a person message more than 4 MB back in a large transcript is still found', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'needs-you-'));
  const transcript = path.join(dir, 't.jsonl');
  try {
    const filler = JSON.stringify(said('x'.repeat(1024 * 1024)));
    fs.writeFileSync(
      transcript,
      [JSON.stringify(person('a')), ...Array(6).fill(filler), JSON.stringify(said('Do: review the branch'))].join('\n'),
    );
    assert.equal(needsYouGapInTail(transcript, { marker }), 'review the branch');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
