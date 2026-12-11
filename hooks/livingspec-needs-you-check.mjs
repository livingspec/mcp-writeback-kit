#!/usr/bin/env node
import fs from 'node:fs';
import { runByLoader } from './livingspec-stop-checks.mjs';

const planTools = /^mcp__.*livingspec.*__(SetPlan|UpdatePlanStep|AskQuestion)$/i;
const defaultSkip = /^nothing\b/i;

const parsed = text => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const contentBlocks = entry => {
  const content = entry?.message?.content;
  if (Array.isArray(content)) return content;
  return typeof content === 'string' ? [{ type: 'text', text: content }] : [];
};

const isPersonTurn = entry =>
  entry?.type === 'user' &&
  !entry.isMeta &&
  contentBlocks(entry).some(
    block =>
      block.type === 'text' &&
      !/^\s*<(system-reminder|task-notification)/.test(block.text ?? ''),
  );

export function needsYouGap(entries, { marker, skip = defaultSkip }) {
  const start = entries.findLastIndex(isPersonTurn);
  if (start === -1) return null;
  const turn = entries.slice(start + 1).filter(entry => entry?.type === 'assistant');
  const askedInLivingSpec = turn.some(entry =>
    contentBlocks(entry).some(
      block => block.type === 'tool_use' && planTools.test(block.name ?? ''),
    ),
  );
  if (askedInLivingSpec) return null;
  const lastText = turn
    .flatMap(entry =>
      contentBlocks(entry)
        .filter(block => block.type === 'text')
        .map(block => block.text),
    )
    .at(-1);
  const match = lastText ? new RegExp(marker.source, `${marker.flags.replace('m', '')}m`).exec(lastText) : null;
  const ask = (match?.[1] ?? match?.[0])?.trim();
  return ask && !skip.test(ask) ? ask : null;
}

const tailEntries = (file, bytes) => {
  const { size } = fs.statSync(file);
  const start = Math.max(0, size - bytes);
  const buffer = Buffer.alloc(size - start);
  const handle = fs.openSync(file, 'r');
  try {
    fs.readSync(handle, buffer, 0, buffer.length, start);
  } finally {
    fs.closeSync(handle);
  }
  const lines = buffer.toString('utf8').split('\n');
  return {
    entries: (start > 0 ? lines.slice(1) : lines).filter(Boolean).map(parsed),
    whole: start === 0,
  };
};

export function needsYouGapInTail(file, options) {
  for (const megabytes of [4, 32, 256]) {
    const { entries, whole } = tailEntries(file, megabytes * 1024 * 1024);
    if (whole || entries.some(isPersonTurn)) {
      return needsYouGap(entries, options);
    }
  }
  return null;
}

const askReason = ask =>
  `Your reply asks the person to act ("${ask.slice(0, 160)}") but this turn put nothing in Living Spec's Needs you. Add it as a step the person owns with SetPlan, mark the matching step with UpdatePlanStep, or ask with AskQuestion, then end the turn.`;

export function stopCheck(input, env = process.env) {
  const markerSource = env.LIVINGSPEC_NEEDS_YOU_MARKER;
  if (
    !markerSource ||
    !input ||
    input.stop_hook_active ||
    !input.transcript_path ||
    !fs.existsSync(input.transcript_path)
  ) {
    return null;
  }
  const ask = needsYouGapInTail(input.transcript_path, {
    marker: new RegExp(markerSource, 'm'),
    skip: env.LIVINGSPEC_NEEDS_YOU_SKIP
      ? new RegExp(env.LIVINGSPEC_NEEDS_YOU_SKIP, 'i')
      : defaultSkip,
  });
  return ask ? askReason(ask) : null;
}

if (
  import.meta.url === `file://${process.argv[1]}` &&
  !runByLoader('livingspec-needs-you-check.mjs')
) {
  try {
    const reason = stopCheck(parsed(fs.readFileSync(0, 'utf8') || '{}') ?? {});
    if (reason) {
      process.stdout.write(JSON.stringify({ decision: 'block', reason }));
    }
  } catch {
    process.exit(0);
  }
}
