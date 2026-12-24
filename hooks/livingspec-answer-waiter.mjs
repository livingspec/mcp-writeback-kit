#!/usr/bin/env node
import {
  exitWhenCodeChanges,
  isMainModule,
  readHookInput,
  stateFiles,
  wakeSession,
} from './livingspec-wake-engine/index.mjs';
import {
  livingSpecConnection,
  serverNameOf,
} from './livingspec-connection.mjs';
import {
  pollReports,
  quietPolls,
  reportCrashes,
  statusError,
} from './livingspec-error-report.mjs';
import { retryGaps } from './livingspec-retry.mjs';

const pollSeconds = 30;
const giveUpAfterMs = 24 * 60 * 60 * 1000;
const reconnectAfterMs = 15 * 1000;
const shortestPollMs = 5 * 1000;

const parsed = text => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const askedQuestionIn = value => {
  if (typeof value === 'string') {
    return value.trim().startsWith('{') ? askedQuestionIn(parsed(value)) : null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = askedQuestionIn(item);
      if (found) {
        return found;
      }
    }
    return null;
  }
  if (!value || typeof value !== 'object') {
    return null;
  }
  if (typeof value.question?.id === 'string' && value.question.status) {
    return value.question;
  }
  return askedQuestionIn(Object.values(value));
};

export function askedQuestion(input) {
  if (!/__AskQuestion$/.test(input.tool_name ?? '')) {
    return null;
  }
  return askedQuestionIn(input.tool_response);
}

export function wakeMessage(question) {
  const lines = [
    `Living Spec: your question "${question.text}" was answered: ${question.answerLabel ?? 'no answer text'}.`,
  ];
  if (question.taskIds?.length) {
    lines.push(
      `Tasks made from the answer are already on the page, so don't create them again: ${question.taskIds.join(', ')}.`,
    );
  }
  lines.push(
    `Question ${question.id}. Carry on with the work that was waiting on it. If GetQuestion already gave you this answer, ignore this.`,
  );
  return lines.join('\n');
}

const pauseFor = ms => new Promise(resolve => setTimeout(resolve, ms));

const questionRequest = 'GET /mcp/questions';

export async function waitForAnswer({
  apiUrl,
  token,
  questionId,
  giveUpAt,
  pause = pauseFor,
  polls = quietPolls,
  gaps = retryGaps(),
}) {
  const url = `${apiUrl}/mcp/questions/${encodeURIComponent(questionId)}?waitSeconds=${pollSeconds}`;
  while (Date.now() < giveUpAt) {
    const startedAt = Date.now();
    let response;
    try {
      response = await fetch(url, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout((pollSeconds + 15) * 1000),
      });
    } catch (error) {
      polls.retrying(error, `fetch:${error?.name}`);
      await pause(reconnectAfterMs);
      continue;
    }
    if (response.status >= 500) {
      polls.retrying(statusError(response.status, questionRequest), `status:${response.status}`);
    }
    if (response.status === 429 || response.status >= 500) {
      await pause(gaps.afterRefusal(response));
      continue;
    }
    if (!response.ok) {
      await polls.stopped(response.status);
      return null;
    }
    polls.succeeded();
    gaps.succeeded();
    const question = await response.json();
    if (question.status !== 'open') {
      return question;
    }
    const elapsed = Date.now() - startedAt;
    if (elapsed < shortestPollMs) {
      await pause(shortestPollMs - elapsed);
    }
  }
  return null;
}

const answerLocks = stateFiles({ pattern: 'livingspec-answer-{id}' });

if (isMainModule(import.meta.url)) {
  const reporter = reportCrashes('answer-waiter');
  const input = readHookInput();
  const question = askedQuestion(input);
  const connection = livingSpecConnection({
    cwd: input.cwd ?? process.cwd(),
    serverName: serverNameOf(input.tool_name),
  });
  if (!connection || !question || question.status !== 'open') {
    process.exit(0);
  }
  const lockId = `${input.session_id ?? 'session'}-${question.id}`;
  if (!answerLocks.claimLock('lock', lockId)) {
    process.exit(0);
  }
  exitWhenCodeChanges(import.meta.url, { lockDir: answerLocks.dir });
  const settled = await waitForAnswer({
    apiUrl: connection.apiUrl,
    token: connection.token,
    questionId: question.id,
    giveUpAt: Date.now() + giveUpAfterMs,
    polls: pollReports(reporter, { request: questionRequest }),
  });
  answerLocks.releaseLock('lock', lockId);
  if (settled?.status === 'answered') {
    wakeSession(wakeMessage(settled));
  }
}
