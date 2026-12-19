/**
 * Upstream Gorecore repository hygiene: required project documents exist.
 * Existence only (REP-002). Not a portable Doctor check.
 * Run: node scripts/check-repo.mjs
 */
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

console.log('check:repo: ok (required project documents)');
