#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { livingSpecConnection } from './livingspec-connection.mjs';

const writeTools = new Set([
  'UpdatePage',
  'AppendToPage',
  'UpsertSection',
  'RenamePage',
  'MovePage',
  'LinkFeature',
  'CreatePage',
  'ImportOkfBundle',
  'ImportMarkdownChanges',
  'CreateTask',
  'UpdateTask',
  'UpdateTaskField',
  'CreateDrawing',
  'UpdateDrawing',
  'AttachFile',
  'AskQuestion',
  'MergeBranch',
]);

const logRunReminder =
  'This session changed Living Spec. Call LogRun with a short summary of what you did and what comes next, then finish.';

const livingSpecServer = server => /livingspec/i.test(server ?? '');

const toolMatching = pattern => input => {
  const match = pattern.exec(input.tool_name ?? '');
  return match && livingSpecServer(match[1]) ? match[2] : null;
};

export const agents = {
  codex: {
    agentName: 'codex-mcp-client',
    events: {
      stop: 'Stop',
      permission: 'PermissionRequest',
      prompt: 'UserPromptSubmit',
      tool: 'PostToolUse',
      end: 'SessionEnd',
    },
    sessionOf: input => input.session_id,
    projectOf: input => input.cwd,
    toolOf: toolMatching(/^mcp__(.+?)__(\w+)$/),
    permissionMessageOf: input => input.tool_input?.description ?? null,
    alreadyContinued: input => input.stop_hook_active === true,
    continueWith: reason => ({ decision: 'block', reason }),
    quiet: null,
  },
  gemini: {
    agentName: 'gemini-cli-mcp-client',
    events: {
      stop: 'AfterAgent',
      permission: 'Notification',
      prompt: 'BeforeAgent',
      tool: 'AfterTool',
      end: 'SessionEnd',
    },
    sessionOf: input => input.session_id,
    projectOf: input => input.cwd,
    toolOf: toolMatching(/^mcp_(.+?)_([A-Z]\w*)$/),
    permissionMessageOf: input =>
      input.notification_type === 'ToolPermission'
        ? (input.message ?? null)
        : undefined,
    alreadyContinued: input => input.stop_hook_active === true,
    continueWith: reason => ({ decision: 'deny', reason }),
    quiet: {},
  },
  cursor: {
    agentName: 'cursor',
    events: {
      stop: 'stop',
      prompt: 'beforeSubmitPrompt',
      tool: 'afterMCPExecution',
      end: 'sessionEnd',
    },
    sessionOf: input => input.conversation_id ?? input.session_id,
    projectOf: input =>
      input.workspace_roots?.[0] ?? process.env.CURSOR_PROJECT_DIR,
    toolOf: input =>
      livingSpecServer(input.mcp_server_name)
        ? (/(\w+)$/.exec(input.tool_name ?? '')?.[1] ?? null)
        : null,
    permissionMessageOf: () => undefined,
    alreadyContinued: input => (input.loop_count ?? 0) > 0,
    continueWith: reason => ({ followup_message: reason }),
    quiet: {},
  },
};

const waiting = (agent, input, reason, message) => {
  const project = agent.projectOf(input);
  return {
    state: 'waiting',
    sessionId: agent.sessionOf(input),
    agentName: agent.agentName,
    project: project ? path.basename(project) : null,
    reason,
    message,
  };
};

export function decide(agent, input, session) {
  const event = input.hook_event_name;
  const { events } = agent;
  const next = { ...session };
  let status = null;
  let output = null;

  if (event === events.tool) {
    const tool = agent.toolOf(input);
    if (tool === 'LogRun') {
      next.wrote = false;
    } else if (tool && writeTools.has(tool)) {
      next.wrote = true;
    }
    if (session.waiting) {
      status = { state: 'working', sessionId: agent.sessionOf(input) };
      next.waiting = false;
    }
  } else if (event === events.prompt) {
    if (session.waiting) {
      status = { state: 'working', sessionId: agent.sessionOf(input) };
      next.waiting = false;
    }
  } else if (event === events.permission) {
    const message = agent.permissionMessageOf(input);
    if (message !== undefined) {
      status = waiting(agent, input, 'permission', message);
      next.waiting = true;
    }
  } else if (event === events.stop) {
    if (session.wrote && !agent.alreadyContinued(input)) {
      output = agent.continueWith(logRunReminder);
      next.wrote = false;
    } else {
      status = waiting(agent, input, 'input', null);
      next.waiting = true;
    }
  } else if (event === events.end) {
    if (session.waiting) {
      status = { state: 'working', sessionId: agent.sessionOf(input) };
    }
    next.ended = true;
  }

  return { status, output: output ?? agent.quiet, session: next };
}

const readStdin = () => {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
};

const sessionFile = (agentKey, sessionId) =>
  path.join(
    os.tmpdir(),
    `livingspec-${agentKey}-${String(sessionId).replace(/[^\w-]/g, '_')}.json`,
  );

const readSession = file => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
};

const report = async (status, cwd) => {
  const connection = livingSpecConnection({ cwd: cwd ?? process.cwd() });
  if (!connection || !status?.sessionId) {
    return;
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
  } catch {
    return;
  }
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const agentKey = process.argv[2];
  const agent = agents[agentKey];
  const input = readStdin();
  const sessionId = agent?.sessionOf(input);
  if (!agent || !sessionId) {
    if (agent?.quiet) {
      process.stdout.write(JSON.stringify(agent.quiet));
    }
    process.exit(0);
  }
  const file = sessionFile(agentKey, sessionId);
  const { status, output, session } = decide(agent, input, readSession(file));
  if (session.ended) {
    fs.rmSync(file, { force: true });
  } else {
    fs.writeFileSync(file, JSON.stringify(session));
  }
  await report(status, input.cwd);
  if (output) {
    process.stdout.write(JSON.stringify(output));
  }
}
