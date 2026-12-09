import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { reminderFor, shippedWork } from '../hooks/livingspec-logrun-reminder.mjs';

const toolUse = (id, name, input) =>
  JSON.stringify({ message: { content: [{ type: 'tool_use', id, name, input }] } });

const withTranscript = (lines, run) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logrun-reminder-'));
  try {
    const transcriptPath = path.join(dir, 'session.jsonl');
    fs.writeFileSync(transcriptPath, lines.join('\n'));
    run({ transcriptPath, sessionId: 's1', stateDir: path.join(dir, 'state') });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

const push = id => toolUse(id, 'Bash', { command: 'git push origin HEAD:main' });
const logRun = id => toolUse(id, 'mcp__livingspec__LogRun', { summary: 'done' });

test('a push after the last LogRun asks for one, once', () =>
  withTranscript([push('a'), logRun('b'), push('c')], options => {
    assert.match(reminderFor(options), /git push origin HEAD:main/);
    assert.equal(reminderFor(options), null);
  }));

test('a LogRun after the last push stays quiet', () =>
  withTranscript([push('a'), logRun('b')], options => {
    assert.equal(reminderFor(options), null);
  }));

test('a later push asks again', () => {
  const lines = [push('a')];
  withTranscript(lines, options => {
    assert.ok(reminderFor(options));
    fs.appendFileSync(options.transcriptPath, `\n${push('d')}`);
    assert.ok(reminderFor(options));
  });
});

test('merges, publishes and Kargo promotions count as shipping; dry runs and reads do not', () => {
  const shipped = input => shippedWork({ name: 'Bash', input });
  assert.ok(shipped({ command: 'glab mr merge 12' }));
  assert.ok(shipped({ command: 'npm publish' }));
  assert.equal(shipped({ command: 'git push --dry-run origin main' }), null);
  assert.equal(shipped({ command: 'git status' }), null);
  assert.ok(shipped({ command: 'cd kit && GH_TOKEN=abc git push -q origin HEAD:main 2>&1 | tail -3' }));
  assert.equal(shipped({ command: "cat > notes.md <<'EOF'\ngit push origin main\nEOF\necho done" }), null);
  assert.equal(shipped({ command: 'grep -n "git push" README.md' }), null);
  assert.equal(shippedWork({ name: 'Write', input: { content: 'kargo promote' } }), null);
  assert.equal(
    shippedWork({
      name: 'mcp__claude-in-chrome__navigate',
      input: { url: 'https://kargo.example.com/project/app/promote/freight/abc123/stage/api-prod' },
    }),
    'Kargo promotion to api-prod',
  );
  assert.equal(
    shippedWork({
      name: 'mcp__claude-in-chrome__browser_batch',
      input: { actions: [{ name: 'navigate', input: { url: 'https://kargo.example.com/project/app/promote/freight/abc123/stage/app-qa' } }] },
    }),
    'Kargo promotion to app-qa',
  );
  assert.equal(
    shipped({ command: 'kargo promote --project app --freight abc123 --stage api-prod' }),
    'Kargo promotion to api-prod',
  );
  assert.ok(shippedWork({ name: 'mcp__flipr__deploy', input: { env: 'prod' } }, /flipr__deploy/));
});

test('text that only mentions a promotion is not one', () => {
  assert.equal(
    shippedWork({
      name: 'mcp__livingspec__LogRun',
      input: { next: 'Dylan promotes foiled-goose to api-prod in Kargo' },
    }),
    null,
  );
  assert.equal(
    shippedWork({
      name: 'mcp__livingspec__AskQuestion',
      input: { question: 'The hooks misfire when a note mentions a Kargo promotion' },
    }),
    null,
  );
  assert.equal(
    shippedWork({
      name: 'mcp__livingspec__UpsertSection',
      input: { markdown: 'https://kargo.example.com/project/app/promote/freight/abc/stage/api-prod' },
    }),
    null,
  );
  assert.equal(
    shippedWork({ name: 'mcp__livingspec__LogRun', input: { summary: 'flipr__deploy' } }, /flipr__deploy/),
    null,
  );
  assert.equal(
    shippedWork({ name: 'SendMessage', input: { message: 'kargo promote --stage api-prod' } }),
    null,
  );
});
