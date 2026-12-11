#!/usr/bin/env node
import fs from 'node:fs';
import { livingSpecConnection } from './livingspec-connection.mjs';
import { runByLoader } from './livingspec-stop-checks.mjs';
import {
  actionsIn,
  promotedStage,
  toolUsesIn,
} from './livingspec-logrun-reminder.mjs';

const defaultDetailOffer = /\b(inline|markdown file|pdf file|skip)\b/i;
const pageWriteTool =
  /^mcp__.*livingspec.*__(UpsertSection|AppendToPage|UpdatePage|ImportMarkdownChanges|CreatePage)$/i;

const fromEnv = (env, name, fallback) =>
  env[name] ? new RegExp(env[name], 'i') : fallback;

export const settingsFromEnv = (env = process.env) => ({
  changelogDocumentId: env.LIVINGSPEC_CHANGELOG_DOC || null,
  releasePattern: fromEnv(env, 'LIVINGSPEC_RELEASE_PATTERN', null),
  detailOffer: fromEnv(env, 'LIVINGSPEC_DECISION_SKIP', defaultDetailOffer),
  decisionsSince: env.LIVINGSPEC_DECISIONS_SINCE
    ? Date.parse(env.LIVINGSPEC_DECISIONS_SINCE)
    : null,
});

const beforeStart = (use, { decisionsSince }) =>
  Boolean(decisionsSince) &&
  Boolean(use.timestamp) &&
  Date.parse(use.timestamp) < decisionsSince;

const isLivingSpecTool = (use, name) =>
  new RegExp(`^mcp__.*livingspec.*__${name}$`, 'i').test(use.name ?? '');

export const isChatDecision = (use, { detailOffer } = settingsFromEnv()) => {
  if (use.name !== 'AskUserQuestion') return false;
  return (use.input?.questions ?? []).some(question => {
    const labels = (question.options ?? []).map(option => option.label ?? '');
    return !labels.every(label => detailOffer.test(label));
  });
};

const settlesChatDecision = use =>
  isLivingSpecTool(use, 'CancelQuestion') &&
  /^\s*(\w+\s+){0,2}answered in chat:|^\s*withdrawn:/i.test(
    String(use.input?.reason ?? ''),
  );

export const isRelease = (use, { releasePattern } = settingsFromEnv()) =>
  releasePattern
    ? actionsIn(use).some(action => releasePattern.test(action))
    : /-prod$/.test(promotedStage(use) ?? '');

const writesChangelog = (use, changelogDocumentId) =>
  pageWriteTool.test(use.name ?? '') &&
  use.input?.documentId === changelogDocumentId;

const questionText = use =>
  (use.input?.questions ?? [])
    .map(question => question.question ?? '')
    .join(' / ')
    .replace(/\s+/g, ' ')
    .slice(0, 120);

export function missingWriteback(uses, settings = settingsFromEnv()) {
  const unsettled = [];
  let releasedWithoutChangelog = false;
  for (const use of uses) {
    if (beforeStart(use, settings)) continue;
    if (isChatDecision(use, settings)) unsettled.push(use);
    else if (settlesChatDecision(use)) unsettled.shift();
    if (!settings.changelogDocumentId) continue;
    if (isRelease(use, settings)) releasedWithoutChangelog = true;
    else if (writesChangelog(use, settings.changelogDocumentId)) {
      releasedWithoutChangelog = false;
    }
  }
  return {
    decisions: unsettled.map(questionText),
    changelog: releasedWithoutChangelog,
  };
}

export function stopReason(missing, settings = settingsFromEnv()) {
  const lines = [];
  if (missing.decisions.length > 0) {
    lines.push(
      'Chat decisions with no Living Spec record:',
      ...missing.decisions.map(text => `- ${text}`),
      'For each: AskQuestion on the document the work belongs to (same options, a topic), then CancelQuestion with "Answered in chat: <the decision as a full sentence>".',
    );
  }
  if (missing.changelog) {
    lines.push(
      'A release has no changelog entry after it.',
      `EnsureBranch "writeback" on the changelog document (${settings.changelogDocumentId}) and UpsertSection on its current page: what people can now do, dated, plus what is not yet checked in production.`,
    );
  }
  return lines.length > 0 ? lines.join('\n') : null;
}

export const decisionReminder = (toolInput, settings = settingsFromEnv()) =>
  isChatDecision({ name: 'AskUserQuestion', input: toolInput }, settings)
    ? 'The user just decided something in chat. Record it in Living Spec now, before other work: AskQuestion on the document the work belongs to (same options, a topic) if you have not already, then CancelQuestion with "Answered in chat: <the decision as a full sentence>".'
    : null;

export function stopCheck(input, env = process.env) {
  if (!input || input.stop_hook_active || !input.transcript_path) return null;
  if (!livingSpecConnection({ env, cwd: input.cwd ?? process.cwd() })) return null;
  const settings = settingsFromEnv(env);
  return stopReason(missingWriteback(toolUsesIn(input.transcript_path), settings), settings);
}

const readInput = () => {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return null;
  }
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const mode = process.argv[2] ?? 'stop';
  const input = readInput();
  if (!input || !livingSpecConnection({ cwd: input.cwd ?? process.cwd() })) {
    process.exit(0);
  }
  try {
    if (mode === 'post') {
      const context = decisionReminder(input.tool_input);
      if (context) {
        process.stdout.write(
          JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PostToolUse',
              additionalContext: context,
            },
          }),
        );
      }
    } else if (!runByLoader('livingspec-writeback-check.mjs')) {
      const reason = stopCheck(input);
      if (reason) {
        process.stdout.write(JSON.stringify({ decision: 'block', reason }));
      }
    }
  } catch {
    process.exit(0);
  }
}
