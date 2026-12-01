#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { livingSpecConnection } from './livingspec-connection.mjs';

const keptCalls = 5;

const parsed = value => {
  if (typeof value !== 'string') {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

export function livingSpecCall(input, at = new Date()) {
  const match = /^mcp__(.+?)__(.+)$/.exec(input.tool_name ?? '');
  const documentId = input.tool_input?.documentId;
  if (!match || typeof documentId !== 'string' || !documentId) {
    return null;
  }
  return {
    server: match[1],
    tool: match[2],
    documentId,
    at: at.toISOString(),
  };
}

const createdTaskId = response => {
  const value = parsed(response);
  if (Array.isArray(value)) {
    for (const item of value) {
      const id = createdTaskId(item?.text ?? item);
      if (id) {
        return id;
      }
    }
    return null;
  }
  if (value && typeof value === 'object') {
    const id = value.task?.id ?? value.taskId ?? value.id;
    return id === undefined || id === null ? null : String(id);
  }
  if (typeof value === 'string') {
    return /#(\w+)/.exec(value)?.[1] ?? null;
  }
  return null;
};

export function nextTodos(todos, input) {
  const tool = input.tool_name;
  const toolInput = input.tool_input ?? {};
  if (tool === 'TodoWrite') {
    return Array.isArray(toolInput.todos)
      ? toolInput.todos
          .filter(todo => typeof todo?.content === 'string')
          .map(todo => ({
            key: null,
            content: todo.content,
            status: todo.status ?? 'pending',
          }))
      : null;
  }
  if (tool === 'TaskCreate') {
    const subject = toolInput.subject;
    if (typeof subject !== 'string' || !subject.trim()) {
      return null;
    }
    const id = createdTaskId(input.tool_response);
    return [
      ...todos,
      { key: id ?? `subject:${subject}`, content: subject, status: 'pending' },
    ];
  }
  if (tool === 'TaskUpdate') {
    const id = toolInput.taskId ?? toolInput.task_id ?? toolInput.id;
    const index = todos.findIndex(todo => todo.key === String(id));
    if (id === undefined || index === -1) {
      return null;
    }
    if (toolInput.status === 'deleted') {
      return todos.filter((_, at) => at !== index);
    }
    return todos.map((todo, at) =>
      at === index
        ? {
            ...todo,
            content:
              typeof toolInput.subject === 'string'
                ? toolInput.subject
                : todo.content,
            status: toolInput.status ?? todo.status,
          }
        : todo,
    );
  }
  return null;
}

export function syncRequest(state) {
  const latest = state.calls.at(-1);
  if (!latest || state.todos.length === 0) {
    return null;
  }
  return {
    server: latest.server,
    body: {
      documentId: latest.documentId,
      calls: state.calls
        .filter(call => call.documentId === latest.documentId)
        .reverse()
        .map(({ tool, at }) => ({ tool, at })),
      todos: state.todos.map(({ content, status }) => ({ content, status })),
    },
  };
}

const stateFileFor = sessionId =>
  path.join(
    os.tmpdir(),
    `livingspec-todos-${String(sessionId).replace(/[^\w-]/g, '_')}.json`,
  );

const readState = file => {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      calls: Array.isArray(state.calls) ? state.calls : [],
      todos: Array.isArray(state.todos) ? state.todos : [],
    };
  } catch {
    return { calls: [], todos: [] };
  }
};

const readStdin = () => {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const input = readStdin();
  if (!input.session_id) {
    process.exit(0);
  }
  const file = stateFileFor(input.session_id);
  const state = readState(file);
  const call = livingSpecCall(input);
  if (call) {
    state.calls = [...state.calls, call].slice(-keptCalls);
    fs.writeFileSync(file, JSON.stringify(state));
    process.exit(0);
  }
  const todos = nextTodos(state.todos, input);
  if (!todos) {
    process.exit(0);
  }
  state.todos = todos;
  fs.writeFileSync(file, JSON.stringify(state));
  const request = syncRequest(state);
  const connection =
    request &&
    livingSpecConnection({
      cwd: input.cwd ?? process.cwd(),
      serverName: request.server,
    });
  if (!request || !connection) {
    process.exit(0);
  }
  try {
    await fetch(`${connection.apiUrl}/mcp/plan-from-todos`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${connection.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    process.exit(0);
  }
}
