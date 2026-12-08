#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claimLock, releaseLock } from './process-lock.mjs';
import { livingSpecConnection } from './livingspec-connection.mjs';

const pollSeconds = 30;
const giveUpAfterMs = 24 * 60 * 60 * 1000;
const retryAfterMs = 15 * 1000;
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

const toolUses = entry => {
  const content = entry?.message?.content;
  return Array.isArray(content)
    ? content.filter(part => part?.type === 'tool_use')
    : [];
};

export function documentsTouched(transcript) {
  const touched = new Set();
  for (const line of String(transcript).split('\n')) {
    if (!line.includes('documentId')) {
      continue;
    }
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    for (const use of toolUses(entry)) {
      const documentId = use.input?.documentId;
      if (
        /livingspec/i.test(String(use.name)) &&
        typeof documentId === 'string' &&
        documentId
      ) {
        touched.add(documentId);
      }
    }
  }
  return touched;
}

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

export function unclaimedItems(items, now, afterMs = unclaimedAfterMs) {
  return items.filter(
    item =>
      !item.decided &&
      item.assignedAt &&
      now - Date.parse(item.assignedAt) >= afterMs,
  );
}

const pauseFor = ms => new Promise(resolve => setTimeout(resolve, ms));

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
}) {
  while (Date.now() < giveUpAt) {
    const startedAt = Date.now();
    let response;
    try {
      response = await fetchAssignments({ apiUrl, token, after, waitSeconds });
    } catch {
      await pause(retryAfterMs);
      continue;
    }
    if (response.status === 429 || response.status >= 500) {
      await pause(retryAfterMs);
      continue;
    }
    if (!response.ok) {
      return null;
    }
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

const safe = value => String(value).replace(/[^\w-]/g, '_');

export const fileFor = (kind, id, directory = os.tmpdir()) =>
  path.join(directory, `livingspec-assignments-${kind}-${safe(id)}`);

export function claimDecision(taskId, directory = os.tmpdir()) {
  try {
    fs.writeFileSync(fileFor('decider', taskId, directory), String(process.pid), {
      flag: 'wx',
    });
    return true;
  } catch {
    return false;
  }
}

export function readElsewhere(file) {
  try {
    const items = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

export function addElsewhere(file, assignments) {
  const items = readElsewhere(file);
  const known = new Set(items.map(item => item.taskId));
  for (const assignment of assignments) {
    if (!known.has(assignment.taskId)) {
      items.push({
        taskId: assignment.taskId,
        title: assignment.title,
        documentId: assignment.documentId,
        documentTitle: assignment.documentTitle,
        assignedAt: assignment.assignedAt,
        shown: false,
        decided: false,
      });
    }
  }
  fs.writeFileSync(file, JSON.stringify(items));
  return items;
}

const updateElsewhere = (file, taskIds, change) => {
  const ids = new Set(taskIds);
  const items = readElsewhere(file).map(item =>
    ids.has(item.taskId) ? { ...item, ...change } : item,
  );
  fs.writeFileSync(file, JSON.stringify(items));
};

const readSince = (file, fallback) => {
  const saved = Number(
    fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '',
  );
  return Number.isFinite(saved) && saved > 0 ? saved : fallback;
};

const readStdin = () => {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
};

const readTranscript = file => {
  try {
    return file ? fs.readFileSync(file, 'utf8') : '';
  } catch {
    return '';
  }
};

function showElsewhere(input) {
  const file = fileFor('elsewhere', input.session_id);
  const unseen = readElsewhere(file).filter(
    item => !item.shown && !item.decided,
  );
  if (unseen.length === 0) {
    return;
  }
  updateElsewhere(
    file,
    unseen.map(item => item.taskId),
    { shown: true },
  );
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: elsewhereMessage(unseen),
      },
    }),
  );
}

async function waitInBackground(input, connection) {
  const lock = fileFor('lock', input.session_id);
  if (!claimLock(lock)) {
    return;
  }
  const sinceFile = fileFor('since', input.session_id);
  const elsewhereFile = fileFor('elsewhere', input.session_id);
  let after = readSince(sinceFile, Date.now());
  fs.writeFileSync(sinceFile, String(after));
  const giveUpAt = Date.now() + giveUpAfterMs;
  let wake;
  while (!wake && Date.now() < giveUpAt) {
    const assignments = await waitForAssignments({
      apiUrl: connection.apiUrl,
      token: connection.token,
      after,
      giveUpAt: Math.min(giveUpAt, Date.now() + pollSeconds * 1000),
    });
    if (assignments === null) {
      break;
    }
    if (assignments?.length) {
      after = Math.max(
        after,
        ...assignments.map(assignment => Date.parse(assignment.assignedAt)),
      );
      fs.writeFileSync(sinceFile, String(after));
      const touched = documentsTouched(readTranscript(input.transcript_path));
      const { own, elsewhere } = sortAssignments(assignments, touched);
      if (elsewhere.length) {
        addElsewhere(elsewhereFile, elsewhere);
      }
      if (own.length) {
        wake = wakeMessage(own);
        break;
      }
    }
    for (const item of unclaimedItems(readElsewhere(elsewhereFile), Date.now())) {
      updateElsewhere(elsewhereFile, [item.taskId], { decided: true });
      if (
        (await stillOpen({
          apiUrl: connection.apiUrl,
          token: connection.token,
          item,
        })) &&
        claimDecision(item.taskId)
      ) {
        wake = unclaimedMessage(item);
        break;
      }
    }
  }
  releaseLock(lock);
  if (wake) {
    process.stderr.write(`${wake}\n`);
    process.exit(2);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const input = readStdin();
  const connection = livingSpecConnection({ cwd: input.cwd ?? process.cwd() });
  if (!connection || !input.session_id) {
    process.exit(0);
  }
  if (input.hook_event_name === 'UserPromptSubmit') {
    showElsewhere(input);
  } else {
    await waitInBackground(input, connection);
  }
}
