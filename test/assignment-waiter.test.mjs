import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { claimDecision } from '../hooks/livingspec-wake-engine/index.mjs';
import {
  addElsewhere,
  assignmentFiles,
  documentsTouched,
  elsewhereMessage,
  readElsewhere,
  sortAssignments,
  unclaimedAfterMs,
  unclaimedItems,
  waitForAssignments,
} from '../hooks/livingspec-assignment-waiter.mjs';

const toolUse = (name, input) =>
  JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', name, input }] },
  });

const assignment = (taskId, documentId, assignedAt = '2026-12-08T10:00:00Z') => ({
  taskId,
  documentId,
  documentTitle: `Doc ${documentId}`,
  title: `Task ${taskId}`,
  assignedAt,
});

const withDir = run => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'assignment-waiter-'));
  try {
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('reads the documents a session worked on from its Living Spec calls', () => {
  const transcript = [
    toolUse('mcp__livingspec__GetPage', { documentId: 'doc-a', pageId: 'p' }),
    toolUse('mcp__livingspec__UpsertSection', { documentId: 'doc-b' }),
    toolUse('mcp__other__Thing', { documentId: 'doc-c' }),
    toolUse('mcp__livingspec__ListDocuments', {}),
    'not json with documentId',
  ].join('\n');

  assert.deepEqual([...documentsTouched(transcript)].sort(), ['doc-a', 'doc-b']);
});

test('wakes for tasks in its own documents and sets the rest aside', () => {
  const { own, elsewhere } = sortAssignments(
    [assignment('1', 'doc-a'), assignment('2', 'doc-z')],
    new Set(['doc-a']),
  );

  assert.deepEqual(
    own.map(item => item.taskId),
    ['1'],
  );
  assert.deepEqual(
    elsewhere.map(item => item.taskId),
    ['2'],
  );
});

test('a session that has touched no document still wakes for everything', () => {
  const { own, elsewhere } = sortAssignments(
    [assignment('1', 'doc-a'), assignment('2', 'doc-z')],
    new Set(),
  );

  assert.equal(own.length, 2);
  assert.equal(elsewhere.length, 0);
});

test('keeps one entry per task in the elsewhere list', () =>
  withDir(dir => {
    const files = assignmentFiles(dir);
    addElsewhere(files, 'session-1', [assignment('1', 'doc-z')]);
    addElsewhere(files, 'session-1', [
      assignment('1', 'doc-z'),
      assignment('2', 'doc-y'),
    ]);

    assert.deepEqual(fs.readdirSync(dir), [
      'livingspec-assignments-elsewhere-session-1',
    ]);
    assert.deepEqual(
      readElsewhere(files, 'session-1').map(item => [
        item.taskId,
        item.shown,
        item.decided,
      ]),
      [
        ['1', false, false],
        ['2', false, false],
      ],
    );
  }));

test('a task becomes unclaimed after 30 minutes unless already decided', () => {
  const assignedAt = '2026-12-08T10:00:00Z';
  const now = Date.parse(assignedAt) + unclaimedAfterMs;
  const items = [
    { ...assignment('1', 'doc-z', assignedAt), decided: false },
    { ...assignment('2', 'doc-z', assignedAt), decided: true },
    { ...assignment('3', 'doc-z', '2026-12-08T10:20:00Z'), decided: false },
  ];

  assert.deepEqual(
    unclaimedItems(items, now).map(item => item.taskId),
    ['1'],
  );
});

test('only one session gets to decide an unclaimed task', () =>
  withDir(dir => {
    const files = assignmentFiles(dir);
    assert.equal(claimDecision(files, 'task-1'), true);
    assert.equal(claimDecision(files, 'task-1'), false);
    assert.equal(claimDecision(files, 'task-2'), true);
    assert.ok(fs.existsSync(path.join(dir, 'livingspec-assignments-decider-task-1')));
  }));

test('stops waiting when the token is refused', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('{}', { status: 401 });
  try {
    const result = await waitForAssignments({
      apiUrl: 'https://example.test',
      token: 't',
      after: 0,
      giveUpAt: Date.now() + 60_000,
      pause: async () => {},
    });
    assert.equal(result, null);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('returns an empty list when the wait window ends with nothing new', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ assignments: [] }), { status: 200 });
  try {
    const result = await waitForAssignments({
      apiUrl: 'https://example.test',
      token: 't',
      after: 0,
      giveUpAt: Date.now() + 10,
      pause: async () => {},
      waitSeconds: 0,
    });
    assert.deepEqual(result, []);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('lists the tasks set aside so the session can take or leave them', () => {
  const message = elsewhereMessage([assignment('1', 'doc-z')]);

  assert.match(message, /"Task 1" in Doc doc-z \(task 1\)/);
  assert.match(message, /TakeAssignment/);
});
