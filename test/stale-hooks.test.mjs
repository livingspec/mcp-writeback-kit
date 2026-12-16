import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const hooks = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hooks');
const longRunning = {
  'livingspec-answer-waiter.mjs': /exitWhenCodeChanges\(import\.meta\.url, \{ lockDir: answerLocks\.dir \}\);/,
  'livingspec-assignment-waiter.mjs': /exitWhenCodeChanges\(import\.meta\.url, \{ lockDir: files\.dir \}\);/,
  'livingspec-codex-answer-waiter.mjs': /exitWhenCodeChanges\(import\.meta\.url\);/,
};

for (const [hook, call] of Object.entries(longRunning)) {
  test(`${hook} exits when an install replaces its code, freeing its own locks`, () => {
    const text = fs.readFileSync(path.join(hooks, hook), 'utf8');
    assert.match(text, call);
    assert.ok(
      text.indexOf('exitWhenCodeChanges(import.meta.url') > text.indexOf('isMainModule(import.meta.url)'),
      'called from the script entry, not on import',
    );
  });
}
