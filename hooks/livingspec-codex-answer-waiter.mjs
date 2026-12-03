#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askedQuestion, wakeMessage } from './livingspec-answer-waiter.mjs';
import {
  livingSpecConnection,
  serverNameOf,
} from './livingspec-connection.mjs';

const pollSeconds = 30;
const defaultStopWaitSeconds = 3300;
const questionLifetimeMs = 24 * 60 * 60 * 1000;
const retryAfterMs = 15 * 1000;

const parsed = text => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const stateDir = () =>
  process.env.LIVINGSPEC_CODEX_STATE_DIR ??
  path.join(os.homedir(), '.cache', 'livingspec');

const pendingFile = sessionId =>
  path.join(
    stateDir(),
    `codex-questions-${String(sessionId).replace(/[^\w-]/g, '_')}.json`,
  );

export function readPending(sessionId) {
  const file = pendingFile(sessionId);
  return (fs.existsSync(file) && parsed(fs.readFileSync(file, 'utf8'))) || [];
}

const writePending = (sessionId, questions) => {
  fs.mkdirSync(stateDir(), { recursive: true });
  fs.writeFileSync(pendingFile(sessionId), JSON.stringify(questions));
};

export function addPending(sessionId, question) {
  writePending(sessionId, [
    ...readPending(sessionId).filter(pending => pending.id !== question.id),
    question,
  ]);
}

export function removePending(sessionId, ids) {
  writePending(
    sessionId,
    readPending(sessionId).filter(pending => !ids.includes(pending.id)),
  );
}

export const liveQuestions = (questions, now = Date.now()) =>
  questions.filter(
    question => now - Date.parse(question.askedAt) < questionLifetimeMs,
  );

export async function fetchQuestion({ apiUrl, token, questionId }) {
  try {
    const response = await fetch(
      `${apiUrl}/mcp/questions/${encodeURIComponent(questionId)}?waitSeconds=${pollSeconds}`,
      {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout((pollSeconds + 15) * 1000),
      },
    );
    if (response.status === 429 || response.status >= 500) {
      return null;
    }
    if (!response.ok) {
      return { id: questionId, status: 'gone' };
    }
    return await response.json();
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

async function onStop(input, sessionId) {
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
      }),
    deadline: Date.now() + waitSeconds * 1000,
  });
  removePending(sessionId, settled);
  if (answered) {
    process.stdout.write(continueWith(wakeMessage(answered)));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const input = parsed(fs.readFileSync(0, 'utf8') || '{}') ?? {};
  const sessionId = input.session_id ?? 'session';
  const event = process.argv[2] ?? input.hook_event_name;
  if (event === 'stop' || event === 'Stop') {
    await onStop(input, sessionId);
  } else {
    onPostToolUse(input, sessionId);
  }
  process.exit(0);
}
