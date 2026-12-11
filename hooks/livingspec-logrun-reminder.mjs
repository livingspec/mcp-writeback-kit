#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { livingSpecConnection } from './livingspec-connection.mjs';
import { runStopChecks } from './livingspec-stop-checks.mjs';

const tailBytes = 16 * 1024 * 1024;

const shippingCommands = [
  /^git\s+push\b(?!.*--dry-run)/,
  /^(gh|glab)\s+(pr|mr)\s+merge\b/,
  /^(npm|yarn|pnpm)\s+publish\b/,
];

const commandsIn = script =>
  script
    .split(/<<-?\s*['"]?(\w+)['"]?[^\n]*\n[\s\S]*?\n\1\b/)
    .filter((_, index) => index % 2 === 0)
    .join('\n')
    .split(/&&|\|\||;|\||\n/)
    .map(part => part.trim().replace(/^(\w+=\S*\s+)+/, '').replace(/^(command|exec)\s+/, ''));

const extraPattern = () =>
  process.env.LIVINGSPEC_LOGRUN_AFTER
    ? new RegExp(process.env.LIVINGSPEC_LOGRUN_AFTER, 'i')
    : null;

const isLogRun = name => /^mcp__.*livingspec.*__LogRun$/i.test(name);
const isLivingSpecTool = name => /^mcp__.*livingspec.*__/i.test(name ?? '');
const isBrowserTool = name =>
  /^mcp__.*(chrome|browser|devtools|playwright)/i.test(name ?? '');

const kargoPromotePage = /kargo[^"\s]*\/promote\/[^"\s]*\/stage\/([\w-]+)/i;
const kargoPromoteCommand = /^kargo\s+promote\b.*?--stage[=\s]+([\w-]+)/;

export const actionsIn = toolUse => {
  if (toolUse.name === 'Bash') {
    return commandsIn(String(toolUse.input?.command ?? ''));
  }
  return isBrowserTool(toolUse.name) ? [JSON.stringify(toolUse.input ?? {})] : [];
};

export function promotedStage(toolUse) {
  for (const action of actionsIn(toolUse)) {
    const found =
      action.match(kargoPromotePage) ?? action.match(kargoPromoteCommand);
    if (found) return found[1];
  }
  return null;
}

export function shippedWork(toolUse, extra = extraPattern()) {
  const stage = promotedStage(toolUse);
  if (stage) return `Kargo promotion to ${stage}`;
  if (toolUse.name === 'Bash') {
    const shipped = commandsIn(String(toolUse.input?.command ?? '')).find(command =>
      shippingCommands.some(pattern => pattern.test(command)),
    );
    if (shipped) return shipped.slice(0, 100);
  }
  if (!toolUse.name?.startsWith('mcp__') || isLivingSpecTool(toolUse.name)) {
    return null;
  }
  const input = JSON.stringify(toolUse.input ?? {});
  if (extra?.test(`${toolUse.name} ${input}`)) {
    return `${toolUse.name} ${input.slice(0, 80)}`;
  }
  return null;
}

const readTail = file => {
  const { size } = fs.statSync(file);
  const start = Math.max(0, size - tailBytes);
  const buffer = Buffer.alloc(size - start);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, buffer, 0, buffer.length, start);
  } finally {
    fs.closeSync(fd);
  }
  const lines = buffer.toString('utf8').split('\n');
  return start > 0 ? lines.slice(1) : lines;
};

export function toolUsesIn(transcriptPath) {
  const uses = [];
  for (const line of readTail(transcriptPath)) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const content = entry?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type === 'tool_use') {
        uses.push(entry.timestamp ? { ...block, timestamp: entry.timestamp } : block);
      }
    }
  }
  return uses;
}

export function unloggedWork(uses, extra = extraPattern()) {
  const lastLogRun = uses.findLastIndex(use => isLogRun(use.name));
  return uses
    .slice(lastLogRun + 1)
    .map(use => ({ id: use.id, what: shippedWork(use, extra) }))
    .filter(work => work.what);
}

export function reminderFor({ transcriptPath, sessionId, stateDir }) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return null;
  const work = unloggedWork(toolUsesIn(transcriptPath));
  if (work.length === 0) return null;
  const marker = path.join(
    stateDir,
    `logrun-reminded-${String(sessionId).replace(/[^\w-]/g, '_')}`,
  );
  const latest = work.at(-1).id;
  if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === latest) {
    return null;
  }
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(marker, latest);
  const list = [...new Set(work.map(item => item.what))]
    .slice(-5)
    .map(what => `- ${what}`)
    .join('\n');
  return `Work shipped since this session's last Living Spec LogRun:\n${list}\nCall LogRun now: what shipped, including work outside Living Spec, and what comes next. Pass documentId if this session changed nothing in Living Spec.`;
}

const ownReminder = input =>
  livingSpecConnection({ cwd: input.cwd ?? process.cwd() })
    ? reminderFor({
        transcriptPath: input.transcript_path,
        sessionId: input.session_id ?? 'session',
        stateDir: path.join(os.homedir(), '.claude', 'livingspec'),
      })
    : null;

const main = async () => {
  let input = {};
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return;
  }
  if (input.stop_hook_active) {
    return;
  }
  const reasons = [];
  try {
    reasons.push(ownReminder(input));
  } catch {
    reasons.push(null);
  }
  reasons.push(...(await runStopChecks(input)));
  const reason = reasons.filter(Boolean).join('\n\n');
  if (reason) {
    process.stdout.write(JSON.stringify({ decision: 'block', reason }));
  }
};

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(() => process.exit(0));
}
