// Build gate: verify every JavaScript module parses and required assets exist.
// (No bundling step — the server and frontend are plain ES modules.)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const required = [
  'server.js',
  'src/store.js',
  'src/auth.js',
  'src/payments.js',
  'src/seed.js',
  'public/index.html',
  'public/app.js',
  'public/styles.css',
  'public/admin.html',
  'public/admin.js',
  'public/admin.css',
  'public/favicon.svg',
];

const jsFiles = [
  'server.js',
  'src/store.js',
  'src/auth.js',
  'src/payments.js',
  'src/seed.js',
  'public/app.js',
  'public/admin.js',
];

let failed = false;
for (const rel of required) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full) || fs.statSync(full).size === 0) {
    console.error(`missing or empty: ${rel}`);
    failed = true;
  }
}
for (const rel of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', path.join(root, rel)], { stdio: 'pipe' });
    console.log(`syntax ok: ${rel}`);
  } catch (err) {
    console.error(`syntax error in ${rel}:\n${err.stderr?.toString() || err.message}`);
    failed = true;
  }
}
if (failed) process.exit(1);
console.log('Build check passed.');
