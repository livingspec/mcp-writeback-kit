#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { livingSpecConnection } from './livingspec-connection.mjs';

const resumingEvents = new Set([
  'UserPromptSubmit',
  'PostToolUse',
  'SessionEnd',
]);

const reasonOf = input =>
  input.notification_type === 'permission_prompt' ||
  /permission/i.test(input.message ?? '')
    ? 'permission'
    : 'input';

export function nextStatus(input, wasWaiting) {
  const sessionId = input.session_id;
  if (!sessionId) {
    return null;
  }
  if (input.hook_event_name === 'Notification') {
    return {
      state: 'waiting',
      sessionId,
      agentName: 'claude-code',
      project: input.cwd ? path.basename(input.cwd) : null,
      reason: reasonOf(input),
      message: input.message ?? null,
    };
  }
  if (wasWaiting && resumingEvents.has(input.hook_event_name)) {
    return { state: 'working', sessionId };
  }
  return null;
}

const readStdin = () => {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
};

const markerFor = sessionId =>
  path.join(
    os.tmpdir(),
    `livingspec-waiting-${sessionId.replace(/[^\w-]/g, '_')}`,
  );

if (import.meta.url === `file://${process.argv[1]}`) {
  const input = readStdin();
  const connection = livingSpecConnection({ cwd: input.cwd ?? process.cwd() });
  if (!connection || !input.session_id) {
    process.exit(0);
  }
  const marker = markerFor(input.session_id);
  const status = nextStatus(input, fs.existsSync(marker));
  if (!status) {
    process.exit(0);
  }
  try {
    await fetch(`${connection.apiUrl}/mcp/agent-status`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${connection.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(status),
      signal: AbortSignal.timeout(3000),
    });
    if (status.state === 'waiting') {
      fs.writeFileSync(marker, '');
    } else {
      fs.rmSync(marker, { force: true });
    }
  } catch {
    process.exit(0);
  }
}
