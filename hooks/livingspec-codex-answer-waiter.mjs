#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import { askedQuestion, wakeMessage } from './livingspec-answer-waiter.mjs';
import {
  pollReports,
  quietPolls,
  reportCrashes,
  statusError,
} from './livingspec-error-report.mjs';
import {
  exitWhenCodeChanges,
  isMainModule,
  readHookInput,
  stateFiles,
} from './livingspec-wake-engine/index.mjs';
import {
  livingSpecConnection,
  serverNameOf,
} from './livingspec-connection.mjs';

const pollSeconds = 30;
const defaultStopWaitSeconds = 3300;
const questionLifetimeMs = 24 * 60 * 60 * 1000;
const retryAfterMs = 15 * 1000;

const pendingQuestions = () =>
  stateFiles({
    dir:
      process.env.LIVINGSPEC_CODEX_STATE_DIR ??
      path.join(os.homedir(), '.cache', 'livingspec'),
    pattern: 'codex-questions-{id}.json',
  });

export const readPending = sessionId =>
  pendingQuestions().readList('pending', sessionId);

export function addPending(sessionId, question) {
  const files = pendingQuestions();
  files.removeFromList('pending', sessionId, [question.id]);
  files.addToList('pending', sessionId, [question]);
}

export function removePending(sessionId, ids) {
  pendingQuestions().removeFromList('pending', sessionId, ids);
}

export const liveQuestions = (questions, now = Date.now()) =>
  questions.filter(
    question => now - Date.parse(question.askedAt) < questionLifetimeMs,
  );

const questionRequest = 'GET /mcp/questions';

export async function fetchQuestion({
  apiUrl,
  token,
  questionId,
  polls = quietPolls,
}) {
  let response;
  try {
    response = await fetch(
      `${apiUrl}/mcp/questions/${encodeURIComponent(questionId)}?waitSeconds=${pollSeconds}`,
      {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout((pollSeconds + 15) * 1000),
      },
    );
  } catch (error) {
    polls.retrying(error, `fetch:${error?.name}`);
    return null;
  }
  if (response.status >= 500) {
    polls.retrying(statusError(response.status, questionRequest), `status:${response.status}`);
  }
  if (response.status === 429 || response.status >= 500) {
    return null;
  }
  if (!response.ok) {
    await polls.stopped(response.status);
    return { id: questionId, status: 'gone' };
  }
  try {
    const question = await response.json();
    polls.succeeded();
    return question;
  } catch {
    return null;
  }
}

const pauseFor = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function waitForAnyAnswer({
  questions,
  check,
  deadline,
  pause = pauseFor,
  now = Date.now,
}) {
  const settled = [];
  let open = [...questions];
  while (open.length > 0 && now() < deadline) {
    let reachedAny = false;
    for (const question of open) {
      const view = await check(question);
      if (!view) continue;
      reachedAny = true;
      if (view.status === 'answered') {
        return { answered: view, settled: [...settled, question.id] };
      }
      if (view.status !== 'open') {
        settled.push(question.id);
      }
    }
    open = open.filter(question => !settled.includes(question.id));
    if (!reachedAny && open.length > 0) {
      await pause(Math.max(0, Math.min(retryAfterMs, deadline - now())));
    }
  }
  return { answered: null, settled };
}

export const continueWith = reason =>
  JSON.stringify({ decision: 'block', reason });

function onPostToolUse(input, sessionId) {
  const question = askedQuestion(input);
  if (!question || question.status !== 'open') {
    return;
  }
  addPending(sessionId, {
    id: question.id,
    serverName: serverNameOf(input.tool_name),
    askedAt: new Date().toISOString(),
  });
}

async function onStop(input, sessionId, polls) {
  const questions = liveQuestions(readPending(sessionId));
  if (questions.length === 0) {
    return;
  }
  const connections = new Map(
    questions.map(question => [
      question.id,
      livingSpecConnection({
        cwd: input.cwd ?? process.cwd(),
        serverName: question.serverName,
      }),
    ]),
  );
  const reachable = questions.filter(question => connections.get(question.id));
  const waitSeconds =
    Number(process.env.LIVINGSPEC_CODEX_WAIT_SECONDS) || defaultStopWaitSeconds;
  const { answered, settled } = await waitForAnyAnswer({
    questions: reachable,
    check: question =>
      fetchQuestion({
        ...connections.get(question.id),
        questionId: question.id,
        polls,
      }),
    deadline: Date.now() + waitSeconds * 1000,
  });
  removePending(sessionId, settled);
  if (answered) {
    process.stdout.write(continueWith(wakeMessage(answered)));
  }
}

if (isMainModule(import.meta.url)) {
  const reporter = reportCrashes('codex-answer-waiter');
  const input = readHookInput();
  const sessionId = input.session_id ?? 'session';
  const event = process.argv[2] ?? input.hook_event_name;
  if (event === 'stop' || event === 'Stop') {
    exitWhenCodeChanges(import.meta.url);
    await onStop(
      input,
      sessionId,
      pollReports(reporter, { request: questionRequest }),
    );
  } else {
    onPostToolUse(input, sessionId);
  }
  process.exit(0);
}
