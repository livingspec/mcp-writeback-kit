import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const hooksDir = path.dirname(fileURLToPath(import.meta.url));

export const defaultChecksFile = (env = process.env) =>
  env.LIVINGSPEC_STOP_CHECKS ||
  path.join(os.homedir(), '.claude', 'livingspec', 'stop-checks.json');

const isHookFileName = name =>
  typeof name === 'string' && /^[\w.-]+\.mjs$/.test(name) && !name.startsWith('.');

export function listedChecks(file = defaultChecksFile()) {
  try {
    const { checks } = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(checks)
      ? checks.filter(check => isHookFileName(check?.module))
      : [];
  } catch {
    return [];
  }
}

export const runByLoader = (moduleName, file = defaultChecksFile()) =>
  listedChecks(file).some(check => check.module === moduleName);

export async function runStopChecks(
  input,
  { file = defaultChecksFile(), dir = hooksDir, env = process.env } = {},
) {
  const reasons = [];
  for (const check of listedChecks(file)) {
    try {
      const module = await import(pathToFileURL(path.join(dir, check.module)).href);
      const reason = await module.stopCheck?.(input, { ...env, ...(check.env ?? {}) });
      if (reason) reasons.push(reason);
    } catch {
      continue;
    }
  }
  return reasons;
}
