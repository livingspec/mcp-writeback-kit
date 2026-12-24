#!/usr/bin/env node
import os from 'node:os';
import {
  addPromptContext,
  claimDecision,
  exitWhenCodeChanges,
  isMainModule,
  overdueItems,
  readHookInput,
  readTranscript,
  stateFiles,
  touchedItems,
  wakeSession,
} from './livingspec-wake-engine/index.mjs';
import { livingSpecConnection } from './livingspec-connection.mjs';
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
export const unclaimedAfterMs = 30 * 60 * 1000;

export function wakeMessage(assignments) {
  const lines = [
    assignments.length === 1
      ? 'Living Spec: a person assigned you a task in a document you are working on.'
      : `Living Spec: a person assigned you ${assignments.length} tasks in documents you are working on.`,
    ...assignments.map(
      assignment =>
        `- "${assignment.title}" in ${assignment.documentTitle ?? 'a document'} (task ${assignment.taskId})`,
    ),
    'If you are free, take one with TakeAssignment and work it on a branch. If you are busy with something else, finish that first.',
  ];
  return lines.join('\n');
}

export function elsewhereMessage(items) {
  return [
    items.length === 1
      ? 'Living Spec: while you worked, a task was assigned to agents in a document you are not working on.'
      : `Living Spec: while you worked, ${items.length} tasks were assigned to agents in documents you are not working on.`,
    ...items.map(
      item =>
        `- "${item.title}" in ${item.documentTitle ?? 'a document'} (task ${item.taskId})`,
    ),
    'If one fits what you are doing, mention it to the person or take it with TakeAssignment. Otherwise leave it; it will not be shown to you again.',
  ].join('\n');
}

export function unclaimedMessage(item) {
  return [
    `Living Spec: nobody has taken "${item.title}" in ${item.documentTitle ?? 'a document'} (task ${item.taskId}) for 30 minutes, and you are the session asked to decide.`,
    'If you can work it, take it with TakeAssignment. If not, leave it: it shows in Needs you for the person to reassign.',
  ].join('\n');
}

export const documentsTouched = transcript =>
  touchedItems(
    transcript,
    use => (/livingspec/i.test(use.name) ? use.input.documentId : []),
    { lineHint: 'documentId' },
  );

export function sortAssignments(assignments, touched) {
  const own = [];
  const elsewhere = [];
  for (const assignment of assignments) {
    if (touched.size === 0 || touched.has(assignment.documentId)) {
      own.push(assignment);
    } else {
      elsewhere.push(assignment);
    }
  }
  return { own, elsewhere };
}

export const unclaimedItems = (items, now, afterMs = unclaimedAfterMs) =>
  overdueItems(items, now, {
    afterMs,
    at: item => item.assignedAt,
    done: item => item.decided,
  });

const pauseFor = ms => new Promise(resolve => setTimeout(resolve, ms));

const assignmentsRequest = 'GET /mcp/assignments';

async function fetchAssignments({ apiUrl, token, after, waitSeconds }) {
  const url = `${apiUrl}/mcp/assignments?waitSeconds=${waitSeconds}&after=${encodeURIComponent(new Date(after).toISOString())}`;
  return fetch(url, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout((waitSeconds + 15) * 1000),
  });
}

export async function waitForAssignments({
  apiUrl,
  token,
  after,
  giveUpAt,
  pause = pauseFor,
  waitSeconds = pollSeconds,
  polls = quietPolls,
  gaps = retryGaps(),
}) {
  while (Date.now() < giveUpAt) {
    const startedAt = Date.now();
    let response;
    try {
      response = await fetchAssignments({ apiUrl, token, after, waitSeconds });
    } catch (error) {
      polls.retrying(error, `fetch:${error?.name}`);
      await pause(reconnectAfterMs);
      continue;
    }
    if (response.status >= 500) {
      polls.retrying(statusError(response.status, assignmentsRequest), `status:${response.status}`);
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
    const { assignments = [] } = await response.json();
    if (assignments.length > 0) {
      return assignments;
    }
    const elapsed = Date.now() - startedAt;
    if (elapsed < shortestPollMs) {
      await pause(shortestPollMs - elapsed);
    }
    if (waitSeconds === 0) {
      return [];
    }
  }
  return [];
}

export async function stillOpen({ apiUrl, token, item }) {
  try {
    const response = await fetchAssignments({
      apiUrl,
      token,
      after: Date.parse(item.assignedAt) - 1,
      waitSeconds: 0,
    });
    if (!response.ok) {
      return false;
    }
    const { assignments = [] } = await response.json();
    return assignments.some(assignment => assignment.taskId === item.taskId);
  } catch {
    return false;
  }
}

export const assignmentFiles = (dir = os.tmpdir()) =>
  stateFiles({ dir, pattern: 'livingspec-assignments-{kind}-{id}' });

const byTask = item => item.taskId;

export const readElsewhere = (files, sessionId) =>
  files.readList('elsewhere', sessionId);

export const addElsewhere = (files, sessionId, assignments) =>
  files.addToList(
    'elsewhere',
    sessionId,
    assignments.map(assignment => ({
      taskId: assignment.taskId,
      title: assignment.title,
      documentId: assignment.documentId,
      documentTitle: assignment.documentTitle,
      assignedAt: assignment.assignedAt,
      shown: false,
      decided: false,
    })),
    byTask,
  );

const markElsewhere = (files, sessionId, taskIds, change) =>
  files.updateList('elsewhere', sessionId, taskIds, change, byTask);

function showElsewhere(sessionId, files) {
  const unseen = readElsewhere(files, sessionId).filter(
    item => !item.shown && !item.decided,
  );
  if (unseen.length === 0) {
    return;
  }
  markElsewhere(files, sessionId, unseen.map(byTask), { shown: true });
  addPromptContext(elsewhereMessage(unseen));
}

export async function waitInBackground(input, connection, files, polls, pause = pauseFor) {
  const sessionId = input.session_id;
  if (!files.claimLock('lock', sessionId)) {
    return undefined;
  }
  let after = files.readSince(sessionId, Date.now());
  files.writeSince(sessionId, after);
  const giveUpAt = Date.now() + giveUpAfterMs;
  const gaps = retryGaps();
  let wake;
  while (!wake && Date.now() < giveUpAt) {
    const assignments = await waitForAssignments({
      apiUrl: connection.apiUrl,
      token: connection.token,
      after,
      giveUpAt: Math.min(giveUpAt, Date.now() + pollSeconds * 1000),
      pause,
      polls,
      gaps,
    });
    if (assignments === null) {
      break;
    }
    if (assignments?.length) {
      after = Math.max(
        after,
        ...assignments.map(assignment => Date.parse(assignment.assignedAt)),
      );
      files.writeSince(sessionId, after);
      const touched = documentsTouched(readTranscript(input.transcript_path));
      const { own, elsewhere } = sortAssignments(assignments, touched);
      if (elsewhere.length) {
        addElsewhere(files, sessionId, elsewhere);
      }
      if (own.length) {
        wake = wakeMessage(own);
        break;
      }
    }
    for (const item of unclaimedItems(
      readElsewhere(files, sessionId),
      Date.now(),
    )) {
      markElsewhere(files, sessionId, [item.taskId], { decided: true });
      if (
        (await stillOpen({
          apiUrl: connection.apiUrl,
          token: connection.token,
          item,
        })) &&
        claimDecision(files, item.taskId)
      ) {
        wake = unclaimedMessage(item);
        break;
      }
    }
  }
  files.releaseLock('lock', sessionId);
  return wake;
}

if (isMainModule(import.meta.url)) {
  const reporter = reportCrashes('assignment-waiter');
  const input = readHookInput();
  const connection = livingSpecConnection({ cwd: input.cwd ?? process.cwd() });
  if (!connection || !input.session_id) {
    process.exit(0);
  }
  const files = assignmentFiles();
  if (input.hook_event_name === 'UserPromptSubmit') {
    showElsewhere(input.session_id, files);
  } else {
    exitWhenCodeChanges(import.meta.url, { lockDir: files.dir });
    const wake = await waitInBackground(
      input,
      connection,
      files,
      pollReports(reporter, { request: assignmentsRequest }),
    );
    if (wake) {
      wakeSession(wake);
    }
  }
}
