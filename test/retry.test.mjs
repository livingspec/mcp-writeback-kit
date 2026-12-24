import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { waitForAnswer } from '../hooks/livingspec-answer-waiter.mjs';
import {
  assignmentFiles,
  waitForAssignments,
  waitInBackground,
} from '../hooks/livingspec-assignment-waiter.mjs';
import { quietPolls } from '../hooks/livingspec-error-report.mjs';
import { askedWaitMs, retryGaps } from '../hooks/livingspec-retry.mjs';

const refusal = (retryAfter, status = 429) =>
  new Response('', { status, headers: retryAfter === undefined ? {} : { 'retry-after': String(retryAfter) } });

const evenGaps = () => retryGaps({ random: () => 0 });

const withFetch = async (answers, run) => {
  const realFetch = globalThis.fetch;
  const queue = [...answers];
  globalThis.fetch = async () => {
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  try {
    return await run();
  } finally {
    globalThis.fetch = realFetch;
  }
};

const recordedPauses = () => {
  const pauses = [];
  return { pauses, pause: async ms => pauses.push(ms) };
};

test('reads the wait the server asks for, in seconds or as a date', () => {
  const now = Date.parse('2026-12-24T16:00:00Z');
  assert.equal(askedWaitMs(refusal(42), now), 42_000);
  assert.equal(askedWaitMs(refusal('Thu, 24 Dec 2026 16:01:30 GMT'), now), 90_000);
  assert.equal(askedWaitMs(refusal('Thu, 24 Dec 2026 15:00:00 GMT'), now), 0);
  assert.equal(askedWaitMs(refusal('soon'), now), 0);
  assert.equal(askedWaitMs(refusal(), now), 0);
  assert.equal(askedWaitMs(refusal(999_999), now), 60 * 60 * 1000);
});

test('the gap doubles with each refusal up to five minutes, and a success starts it over', () => {
  const gaps = evenGaps();
  const waits = Array.from({ length: 7 }, () => gaps.afterRefusal(refusal()) / 1000);
  assert.deepEqual(waits, [15, 30, 60, 120, 240, 300, 300]);

  gaps.succeeded();
  assert.equal(gaps.afterRefusal(refusal()), 15_000);
});

test('never retries sooner than the server asked', () => {
  const gaps = evenGaps();
  assert.equal(gaps.afterRefusal(refusal(48)), 48_000);
  assert.equal(gaps.afterRefusal(refusal(5)), 30_000);
  assert.ok(retryGaps({ random: () => 0.99 }).afterRefusal(refusal(48)) >= 48_000);
});

test('sessions refused at the same moment retry at different times', () => {
  const waits = [0, 0.5, 0.99].map(value => retryGaps({ random: () => value }).afterRefusal(refusal(40)));
  assert.equal(new Set(waits).size, 3);
});

test('the assignment waiter waits as asked and its gap grows across poll windows', async () => {
  const { pauses, pause } = recordedPauses();
  const gaps = evenGaps();
  const poll = () =>
    waitForAssignments({
      apiUrl: 'https://example.test',
      token: 't',
      after: 0,
      giveUpAt: Date.now() + 60_000,
      pause,
      waitSeconds: 0,
      gaps,
    });
  const empty = () => Response.json({ assignments: [] });

  await withFetch([refusal(48), refusal(), refusal(undefined, 503), empty(), refusal(), empty()], async () => {
    await poll();
    await poll();
  });

  assert.deepEqual(
    pauses.filter(ms => ms > 5_000),
    [48_000, 30_000, 60_000, 15_000],
  );
});

test('the answer waiter waits as asked, and a lost connection keeps its short retry', async () => {
  const { pauses, pause } = recordedPauses();
  const answered = { id: 'q1', status: 'answered' };
  const result = await withFetch(
    [refusal(48), new TypeError('fetch failed'), refusal(), Response.json(answered)],
    () =>
      waitForAnswer({
        apiUrl: 'https://example.test',
        token: 't',
        questionId: 'q1',
        giveUpAt: Date.now() + 60_000,
        pause,
        gaps: evenGaps(),
      }),
  );

  assert.deepEqual(result, answered);
  assert.deepEqual(pauses, [48_000, 15_000, 30_000]);
});

test('a waiting session keeps backing off until the limit lifts, then wakes for its task', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retry-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T16:00:00Z') });
  t.mock.method(Math, 'random', () => 0);
  const pauses = [];
  const pause = async ms => {
    pauses.push(ms);
    t.mock.timers.tick(ms);
  };
  const task = {
    taskId: 'task-1',
    title: 'Write the page',
    documentId: 'doc-a',
    documentTitle: 'Doc a',
    assignedAt: '2026-12-24T16:05:00Z',
  };

  const wake = await withFetch(
    [refusal(), refusal(), refusal(), refusal(), Response.json({ assignments: [task] })],
    () =>
      waitInBackground(
        { session_id: 'session-1' },
        { apiUrl: 'https://example.test', token: 't' },
        assignmentFiles(dir),
        quietPolls,
        pause,
      ),
  );

  assert.deepEqual(pauses, [15_000, 30_000, 60_000, 120_000]);
  assert.match(wake, /"Write the page" in Doc a \(task task-1\)/);
});
