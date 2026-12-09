#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const kitDir = path.dirname(fileURLToPath(import.meta.url));
const hooksDir = path.join(kitDir, 'hooks');

const hookFile = name => {
  for (const candidate of [name, `${name}.mjs`, `livingspec-${name}`, `livingspec-${name}.mjs`]) {
    if (fs.existsSync(path.join(hooksDir, candidate))) return candidate;
  }
  throw new Error(`No hook named ${name} in ${hooksDir}`);
};

const importsOf = file =>
  [...fs.readFileSync(path.join(hooksDir, file), 'utf8').matchAll(/from\s+'(\.\/[\w./-]+\.mjs)'/g)].map(
    ([, specifier]) => path.posix.join(path.posix.dirname(file), specifier),
  );

const packageFilesBeside = file => {
  const folder = path.posix.dirname(file);
  return folder === '.'
    ? []
    : ['LICENSE', 'package.json']
        .map(name => `${folder}/${name}`)
        .filter(candidate => fs.existsSync(path.join(hooksDir, candidate)));
};

export function withDependencies(files) {
  const needed = new Set();
  const visit = file => {
    if (needed.has(file)) return;
    needed.add(file);
    packageFilesBeside(file).forEach(extra => needed.add(extra));
    if (file.endsWith('.mjs')) importsOf(file).forEach(visit);
  };
  files.forEach(visit);
  return [...needed].sort();
}

const settingsFor = file => {
  const short = file.replace(/^livingspec-/, '').replace(/\.(mjs|sh)$/, '');
  const settings = path.join('settings', `${short}.settings.json`);
  return fs.existsSync(path.join(kitDir, settings)) ? settings : null;
};

export function install({ names, target }) {
  const kitFiles = fs.readdirSync(hooksDir);
  const requested = names.length
    ? names.map(hookFile)
    : kitFiles.filter(
        file => fs.statSync(path.join(hooksDir, file)).isFile() && fs.existsSync(path.join(target, file)),
      );
  const files = withDependencies(requested);
  fs.mkdirSync(target, { recursive: true });
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
    fs.copyFileSync(path.join(hooksDir, file), path.join(target, file));
  }
  return {
    files,
    settings: names.length ? requested.map(settingsFor).filter(Boolean) : [],
  };
}

export function parseArgs(args, home = os.homedir()) {
  const targetAt = args.indexOf('--target');
  const target =
    targetAt >= 0
      ? path.resolve(args[targetAt + 1])
      : path.join(home, args.includes('--codex') ? '.codex' : '.claude', 'hooks');
  const names = args.filter(
    (arg, index) => !arg.startsWith('--') && !(targetAt >= 0 && index === targetAt + 1),
  );
  return { names, target };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { names, target } = parseArgs(process.argv.slice(2));
  try {
    const { files, settings } = install({ names, target });
    if (files.length === 0) {
      console.log(`No kit hooks installed in ${target} yet. Name the hooks to install, e.g. node install.mjs answer-waiter`);
    } else {
      console.log(`Copied to ${target}:\n${files.map(file => `  ${file}`).join('\n')}`);
    }
    for (const file of settings) {
      console.log(`Merge the hooks block from ${file} into your settings if it isn't there yet.`);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
