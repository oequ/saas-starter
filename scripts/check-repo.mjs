/**
 * Upstream Gorecore repository hygiene: required project documents exist.
 * Also reject tracked files excluded by the repository's own rules.
 * Run: node scripts/check-repo.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

const REQUIRED_DOCS = [
  'README.md',
  'LICENSE',
  'CONTRIBUTING.md',
  'CODE_OF_CONDUCT.md',
  'SECURITY.md',
  'AGENTS.md',
  'DESIGN.md',
  'INVARIANTS.md',
];

const missing = REQUIRED_DOCS.filter(
  (name) => !fs.existsSync(path.join(ROOT, name)),
);

if (missing.length) {
  console.error('check:repo: missing required project document:');
  for (const name of missing) {
    console.error(`  ${name}`);
  }
  process.exit(1);
}

// Use only the shared rules, not a contributor's global Git exclusions.
if (fs.existsSync(path.join(ROOT, '.git'))) {
  const ignored = execFileSync('git', [
    'ls-files', '--cached', '--ignored', '--exclude-from=.gitignore', '-z',
  ]);
  if (ignored.length) {
    console.error('check:repo: tracked files match .gitignore. Review git ls-files -ci --exclude-from=.gitignore locally.');
    process.exit(1);
  }
}

console.log('check:repo: ok');
