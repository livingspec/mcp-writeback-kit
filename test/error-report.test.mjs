import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hookReporter, pollReports } from '../hooks/livingspec-error-report.mjs';
import { waitForAnswer } from '../hooks/livingspec-answer-waiter.mjs';
import { waitForAssignments } from '../hooks/livingspec-assignment-waiter.mjs';

const dsn = 'https://public123@errors.example.com/7';

const recordingReporter = () => {
  const sent = [];
  const keys = new Set();
  return {
    sent,
    report: async (error, tags) => {
      sent.push({ message: error.message, tags });
      return true;
    },
    reportOnce: async (key, error, tags) => {
      if (keys.has(key)) return false;
      keys.add(key);
      sent.push({ key, message: error.message, tags });
      return true;
    },
  };
};

const withFetch = async (responses, run) => {
  const realFetch = globalThis.fetch;
  let call = 0;
  globalThis.fetch = async () => {
    const next = responses[Math.min(call, responses.length - 1)];
    call += 1;
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body ?? {}), { status: next.status });
  };
  try {
    return await run();
  } finally {
    globalThis.fetch = realFetch;
  }
};

test('hook reports use the kit names: its DSN variable, its logger and its release', async () => {
  const calls = [];
  const reporter = hookReporter('answer-waiter', {
    env: { LIVINGSPEC_HOOKS_SENTRY_DSN: dsn },
    readKeychain: () => undefined,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true };
    },
  });

  assert.equal(await reporter.report(new Error('poll failed'), { service: 'livingspec' }), true);

  assert.equal(calls[0].url, 'https://errors.example.com/api/7/envelope/');
  const event = JSON.parse(calls[0].init.body.trim().split('\n')[2]);
  assert.equal(event.logger, 'livingspec-hooks');
  assert.equal(event.release, 'mcp-writeback-kit');
  assert.deepEqual(event.tags, { hook: 'answer-waiter', service: 'livingspec' });
});

test('without the kit DSN variable or Keychain item nothing is sent', async () => {
  let sends = 0;
  const reporter = hookReporter('answer-waiter', {
    env: { REPLY_WAITER_SENTRY_DSN: dsn },
    readKeychain: () => undefined,
    fetchImpl: async () => {
      sends += 1;
      return { ok: true };
    },
  });
  assert.equal(await reporter.report(new Error('x')), false);
  assert.equal(sends, 0);
});

test('a failure being retried is reported on its third time in a row, once, and a success starts the count over', async () => {
  const reporter = recordingReporter();
  const polls = pollReports(reporter, { request: 'GET /mcp/questions' });
  const failure = new Error('Living Spec answered 502 to GET /mcp/questions');

  await polls.retrying(failure, 'status:502');
  await polls.retrying(failure, 'status:502');
  polls.succeeded();
  await polls.retrying(failure, 'status:502');
  await polls.retrying(failure, 'status:502');
  assert.equal(reporter.sent.length, 0);

  await polls.retrying(failure, 'status:502');
  await polls.retrying(failure, 'status:502');
  assert.deepEqual(reporter.sent, [
    { key: 'status:502', message: failure.message, tags: { service: 'livingspec', request: 'GET /mcp/questions' } },
  ]);
});

test('a refusal is reported, but lost access is not', async () => {
  const reporter = recordingReporter();
  const polls = pollReports(reporter, { request: 'GET /mcp/assignments' });

  await polls.stopped(401);
  await polls.stopped(403);
  await polls.stopped(404);
  assert.equal(reporter.sent.length, 0);

  await polls.stopped(400);
  assert.deepEqual(reporter.sent, [
    {
      key: 'stopped:400',
      message: 'Living Spec answered 400 to GET /mcp/assignments',
      tags: { service: 'livingspec', request: 'GET /mcp/assignments', status: '400' },
    },
  ]);
});

test('the answer waiter reports a server that keeps failing, then still returns the answer', async () => {
  const reporter = recordingReporter();
  const answered = { id: 'q1', status: 'answered', answerLabel: 'Yes' };
  const result = await withFetch(
    [{ status: 502 }, { status: 502 }, { status: 502 }, { status: 200, body: answered }],
    () =>
      waitForAnswer({
        apiUrl: 'https://example.test',
        token: 't',
        questionId: 'q1',
        giveUpAt: Date.now() + 60_000,
        pause: async () => {},
        polls: pollReports(reporter, { request: 'GET /mcp/questions' }),
      }),
  );

  assert.deepEqual(result, answered);
  assert.deepEqual(reporter.sent.map(entry => entry.key), ['status:502']);
});

test('the assignment waiter stops quietly when its token is refused', async () => {
  const reporter = recordingReporter();
  const result = await withFetch([{ status: 401 }], () =>
    waitForAssignments({
      apiUrl: 'https://example.test',
      token: 't',
      after: 0,
      giveUpAt: Date.now() + 60_000,
      pause: async () => {},
      polls: pollReports(reporter, { request: 'GET /mcp/assignments' }),
    }),
  );

  assert.equal(result, null);
  assert.equal(reporter.sent.length, 0);
});
