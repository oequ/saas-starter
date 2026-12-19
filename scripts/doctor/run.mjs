#!/usr/bin/env node
/**
 * Gorecore Doctor — проверка контракта Gorecore Core.
 * Usage: node scripts/doctor/run.mjs
 *        node scripts/doctor/run.mjs --self-test
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAuthority } from './checks-authority.mjs';
import { checkRls } from './checks-rls.mjs';
import { checkSecrets } from './checks-secrets.mjs';
import { printFinding } from './findings.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const selfTest = process.argv.includes('--self-test');

const scan = selfTest
  ? {
      secrets: path.join(root, 'scripts/doctor/fixtures/bad-app'),
      rls: path.join(root, 'scripts/doctor/fixtures/bad-app'),
      authority: [path.join(root, 'scripts/doctor/fixtures/bad-app')],
    }
  : {
      secrets: path.join(root, 'apps/web'),
      rls: path.join(root, 'supabase/migrations'),
      authority: [
        path.join(root, 'apps/web'),
        path.join(root, 'libs/data-access-supabase'),
      ],
    };

const findings = [
  ...checkSecrets(root, scan.secrets),
  ...checkRls(root, scan.rls),
  ...checkAuthority(root, scan.authority),
];

const critical = findings.filter((f) => f.severity === 'CRITICAL');
const warnings = findings.filter((f) => f.severity === 'WARNING');

console.log(selfTest ? 'Gorecore Doctor (self-test)\n' : 'Gorecore Doctor\n');

for (const f of findings) {
  printFinding(f);
}

if (selfTest) {
  const expected = ['GC-001', 'GC-002', 'GC-003', 'GC-004', 'GC-005'];
  const got = new Set(critical.map((f) => f.id));
  const missing = expected.filter((id) => !got.has(id));
  if (missing.length) {
    console.log(
      `self-test FAIL: doctor не поймал ${missing.join(', ')} (это баг детектора)`,
    );
    process.exit(2);
  }
  console.log(
    `self-test PASS: посаженные CRITICAL пойманы (${[...got].sort().join(', ')})`,
  );
  process.exit(0);
}

if (critical.length) {
  console.log(`FAIL  CRITICAL=${critical.length}  WARNING=${warnings.length}`);
  process.exit(1);
}
if (warnings.length) {
  console.log(`WARN  CRITICAL=0  WARNING=${warnings.length}`);
  process.exit(0);
}
console.log('PASS  CRITICAL=0  WARNING=0');
process.exit(0);
