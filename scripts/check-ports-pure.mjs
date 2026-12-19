/**
 * Architecture boundary detector (ARCH-001 / ARCH-002).
 * Run: node scripts/check-ports-pure.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.cwd();
const PORTS_ROOT = path.join(REPO, 'libs', 'ports');
const WEB_SRC = path.join(REPO, 'apps', 'web', 'src');

const IMPORT_RE =
  /(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;

/** @param {string} dir @param {string[]} out */
function walkTs(dir, out = []) {
  if (!fs.existsSync(dir)) {
    return out;
  }
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules') {
      continue;
    }
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walkTs(full, out);
    } else if (ent.name.endsWith('.ts') || ent.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

/** @param {string} text */
function specifiers(text) {
  const found = [];
  IMPORT_RE.lastIndex = 0;
  let m;
  while ((m = IMPORT_RE.exec(text))) {
    found.push(m[1]);
  }
  return found;
}

/** @param {string} spec */
function isRelative(spec) {
  return spec.startsWith('.') || spec.startsWith('/');
}

const FORBIDDEN_PORT_IMPORTS = [
  'react',
  'react-dom',
  'react-router-dom',
  '@angular/',
  '@spartan-ng/',
  '@supabase/',
  '@gorecore/data-access-supabase',
  '@gorecore/adapters-mock',
];

/** @param {string} spec @param {string} rule */
function matchesImport(spec, rule) {
  return rule.endsWith('/')
    ? spec.startsWith(rule)
    : spec === rule || spec.startsWith(`${rule}/`);
}

/** @param {string} spec */
function isForbiddenPackage(spec) {
  return FORBIDDEN_PORT_IMPORTS.some((rule) => matchesImport(spec, rule));
}

/** @param {string} spec */
function isVitest(spec) {
  return spec === 'vitest' || spec.startsWith('vitest/');
}

/** @param {string} root @param {string} target */
function isInside(root, target) {
  const r = path.resolve(root);
  const t = path.resolve(target);
  return t === r || t.startsWith(r + path.sep);
}

/** @param {string} file @param {string} spec */
function relativeEscapesPorts(file, spec) {
  const resolved = path.resolve(path.dirname(file), spec);
  return !isInside(PORTS_ROOT, resolved);
}

if (!fs.existsSync(PORTS_ROOT)) {
  console.error('libs/ports not found');
  process.exit(1);
}

/** @type {string[]} */
const hits = [];

for (const file of walkTs(PORTS_ROOT)) {
  const text = fs.readFileSync(file, 'utf8');
  const loc = path.relative(REPO, file).split(path.sep).join('/');
  const specFile = loc.endsWith('.spec.ts');

  if (/\bInjectionToken\b/.test(text)) {
    hits.push(`${loc}: InjectionToken`);
  }

  for (const spec of specifiers(text)) {
    if (isRelative(spec)) {
      if (relativeEscapesPorts(file, spec)) {
        hits.push(`${loc}: relative import leaves libs/ports (${spec})`);
      }
      continue;
    }
    if (spec === 'rxjs' || spec.startsWith('rxjs/')) {
      continue;
    }
    if (isVitest(spec)) {
      if (!specFile) {
        hits.push(`${loc}: vitest outside *.spec.ts`);
      }
      continue;
    }
    if (isForbiddenPackage(spec)) {
      hits.push(`${loc}: forbidden package ${spec}`);
    }
  }
}

if (fs.existsSync(WEB_SRC)) {
  for (const file of walkTs(WEB_SRC)) {
    const text = fs.readFileSync(file, 'utf8');
    const loc = path.relative(REPO, file).split(path.sep).join('/');
    for (const spec of specifiers(text)) {
      if (spec.startsWith('@supabase/')) {
        hits.push(`${loc}: direct @supabase import (${spec})`);
      }
    }
  }
}

if (hits.length) {
  console.error('check:ports-pure FAIL:');
  for (const h of hits) {
    console.error(` - ${h}`);
  }
  process.exit(1);
}

console.log('check:ports-pure: architecture boundaries ok');
