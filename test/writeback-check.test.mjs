import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
  decisionReminder,
  isRelease,
  missingWriteback,
  stopReason,
} from '../hooks/livingspec-writeback-check.mjs';

const settings = {
  changelogDocumentId: 'changelog-doc',
  releasePattern: /promotes?\b[^"]*\bto\s+[\w-]+-prod\b/i,
  detailOffer: /\b(inline|markdown file|pdf file|skip)\b/i,
};

const asked = (...labels) => ({
  name: 'AskUserQuestion',
  input: { questions: [{ question: 'Which way?', options: labels.map(label => ({ label })) }] },
});
const settled = reason => ({ name: 'mcp__livingspec__CancelQuestion', input: { reason } });
const promoted = { name: 'mcp__claude-in-chrome__computer', input: { action_summary: 'Promotes app 0.0.12 to app-prod' } };
const changelogWrite = documentId => ({ name: 'mcp__livingspec__UpsertSection', input: { documentId } });

test('a chat decision without a Living Spec record is reported', () => {
  assert.deepEqual(missingWriteback([asked('1 — A', '2 — B')], settings).decisions, ['Which way?']);
});

test('"Answered in chat" or "Withdrawn" settles a decision, on any server name', () => {
  for (const reason of ['Answered in chat: A', 'Dylan answered in chat: A', 'Withdrawn: scope changed']) {
    assert.deepEqual(missingWriteback([asked('A', 'B'), settled(reason)], settings).decisions, []);
  }
  assert.deepEqual(
    missingWriteback([asked('A', 'B'), { name: 'mcp__livingspec-qa__CancelQuestion', input: { reason: 'Answered in chat: B' } }], settings).decisions,
    [],
  );
});

test('a cancel for another reason does not settle it', () => {
  assert.deepEqual(missingWriteback([asked('A', 'B'), settled('Took the default')], settings).decisions, ['Which way?']);
});

test('questions about how to deliver detail are not decisions', () => {
  assert.deepEqual(
    missingWriteback([asked('1 — Inline', '2 — Markdown file', '3 — PDF file', '0 — Skip')], settings).decisions,
    [],
  );
  assert.equal(decisionReminder({ questions: [{ options: [{ label: 'Inline' }, { label: 'Skip' }] }] }, settings), null);
  assert.match(decisionReminder({ questions: [{ options: [{ label: 'A' }, { label: 'B' }] }] }, settings), /Answered in chat/);
});

test('a release needs a changelog write after it', () => {
  assert.equal(missingWriteback([promoted], settings).changelog, true);
  assert.equal(missingWriteback([promoted, changelogWrite('changelog-doc')], settings).changelog, false);
  assert.equal(missingWriteback([promoted, changelogWrite('other-doc')], settings).changelog, true);
  assert.equal(missingWriteback([changelogWrite('changelog-doc'), promoted], settings).changelog, true);
});

test('without a changelog document the release check is off', () => {
  assert.equal(missingWriteback([promoted], { ...settings, changelogDocumentId: null }).changelog, false);
});

test('the stop reason names each gap', () => {
  const reason = stopReason({ decisions: ['Which way?'], changelog: true }, settings);
  assert.match(reason, /- Which way\?/);
  assert.match(reason, /changelog-doc/);
  assert.equal(stopReason({ decisions: [], changelog: false }, settings), null);
});

test('the hook stays quiet when the stop hook is already active', () => {
  const hook = new URL('../hooks/livingspec-writeback-check.mjs', import.meta.url).pathname;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'writeback-check-'));
  const transcript = path.join(dir, 't.jsonl');
  fs.writeFileSync(transcript, `${JSON.stringify({ message: { content: [{ type: 'tool_use', ...asked('A', 'B') }] } })}\n`);
  const run = input =>
    spawnSync('node', [hook, 'stop'], { input: JSON.stringify(input), encoding: 'utf8' }).stdout;
  assert.equal(run({ transcript_path: transcript, stop_hook_active: true, cwd: dir }), '');
});

test('by default only opening a Kargo promote page for a -prod stage, or running kargo promote to one, is a release', () => {
  const defaults = { releasePattern: null };
  const opened = stage => ({
    name: 'mcp__claude-in-chrome__navigate',
    input: { url: `https://kargo.example.com/project/app/promote/freight/abc/stage/${stage}` },
  });
  assert.equal(isRelease(opened('api-prod'), defaults), true);
  assert.equal(isRelease(opened('api-qa'), defaults), false);
  assert.equal(
    isRelease({ name: 'Bash', input: { command: 'kargo promote --project app --freight abc --stage app-prod' } }, defaults),
    true,
  );
  assert.equal(
    isRelease({ name: 'mcp__livingspec__LogRun', input: { next: 'Dylan promotes foiled-goose to api-prod in Kargo' } }, defaults),
    false,
  );
  assert.equal(
    isRelease({ name: 'mcp__livingspec__AskQuestion', input: { question: `Open ${opened('api-prod').input.url}?` } }, defaults),
    false,
  );
});

test('a custom release pattern is matched against actions, not against text written into Living Spec', () => {
  assert.equal(isRelease(promoted, settings), true);
  assert.equal(
    isRelease({ name: 'mcp__livingspec__LogRun', input: { summary: 'Promotes app 0.0.12 to app-prod' } }, settings),
    false,
  );
});

test('decisions and records from before LIVINGSPEC_DECISIONS_SINCE are left out', () => {
  const at = (use, timestamp) => ({ ...use, timestamp });
  const since = { ...settings, decisionsSince: Date.parse('2026-12-11T06:00:00Z') };
  const uses = [
    at(asked('1 — Old', '2 — Older'), '2026-12-10T10:00:00Z'),
    at(settled('Answered in chat: an older choice'), '2026-12-11T05:59:00Z'),
    at(asked('1 — New', '2 — Newer'), '2026-12-11T06:05:00Z'),
  ];
  assert.deepEqual(missingWriteback(uses, since).decisions, ['Which way?']);
  assert.deepEqual(missingWriteback(uses.slice(0, 2), since).decisions, []);
});
