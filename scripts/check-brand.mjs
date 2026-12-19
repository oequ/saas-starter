/**
 * Fail if public/runtime identity still carries legacy OEQU names,
 * or Stripe appears in product docs/UI (AGENTS.md may forbid Stripe).
 * Run: node scripts/check-brand.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'coverage',
  '.temp',
  '.branches',
]);

const SKIP_FILES = new Set(['scripts/check-brand.mjs', 'package-lock.json']);

const IDENTITY_ROOTS = [
  'README.md',
  'AGENTS.md',
  'CONTRIBUTING.md',
  'DESIGN.md',
  'docs',
  'apps',
  'libs',
  'scripts',
  'package.json',
  '.env.example',
  '.cursor',
  '.github',
];

const STRIPE_ROOTS = [
  'README.md',
  'CONTRIBUTING.md',
  'DESIGN.md',
  'docs',
  'apps',
];

const TEXT_EXT = new Set([
  '.md',
  '.ts',
  '.tsx',
  '.mjs',
  '.js',
  '.json',
  '.example',
  '.yml',
  '.yaml',
  '.css',
  '.html',
  '.sql',
  '.mdc',
]);

/** Whole-token match: `toEqual` must not count as OEQU. */
const LEGACY_RE = /(?<![A-Za-z])oequ(?![A-Za-z])/i;
const STRIPE_RE = /\bstripe\b/i;

function shouldSkip(file) {
  const r = rel(file);
  if (SKIP_FILES.has(r)) {
    return true;
  }
  if (r === 'docs/internal' || r.startsWith('docs/internal/')) {
    return true;
  }
  return false;
}

/** @param {string} dir @param {string[]} out */
function walk(dir, out = []) {
  if (!fs.existsSync(dir)) {
    return out;
  }
  const st = fs.statSync(dir);
  if (st.isFile()) {
    out.push(dir);
    return out;
  }
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) {
      continue;
    }
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walk(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

function rel(file) {
  return path.relative(ROOT, file).split(path.sep).join('/');
}

function isTextSource(file) {
  const name = path.basename(file);
  if (name === '.env.example') {
    return true;
  }
  return TEXT_EXT.has(path.extname(file));
}

function collect(roots) {
  /** @type {string[]} */
  const files = [];
  for (const root of roots) {
    walk(path.join(ROOT, root), files);
  }
  return files.filter((file) => {
    if (shouldSkip(file)) {
      return false;
    }
    return isTextSource(file);
  });
}

function lineHits(text, re) {
  const lines = text.split(/\r?\n/);
  /** @type {{ line: number, excerpt: string }[]} */
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    if (re.test(lines[i])) {
      hits.push({ line: i + 1, excerpt: lines[i].trim().slice(0, 120) });
    }
    re.lastIndex = 0;
  }
  return hits;
}

const identityHits = [];
for (const file of collect(IDENTITY_ROOTS)) {
  const text = fs.readFileSync(file, 'utf8');
  // The GitHub owner is part of the repository address only.
  const content = rel(file) === '.github/workflows/ci.yml'
    ? text.replaceAll("github.repository == 'oequ/saas-starter'", 'repository-check')
    : text;
  const source = content.replace(/(?:https:\/\/github\.com\/|git@github\.com:)oequ\/saas-starter(?=[./'")\s]|$)|https:\/\/oequ\.github\.io\/saas-starter\//g, 'repository/');
  const hits = lineHits(source, LEGACY_RE);
  if (hits.length) {
    identityHits.push({ file: rel(file), hits });
  }
}

const stripeHits = [];
for (const file of collect(STRIPE_ROOTS)) {
  const text = fs.readFileSync(file, 'utf8');
  const hits = lineHits(text, STRIPE_RE);
  if (hits.length) {
    stripeHits.push({ file: rel(file), hits });
  }
}

let failed = false;

if (identityHits.length) {
  failed = true;
  console.error(
    'check:brand: legacy OEQU identity on public/runtime surface:',
  );
  for (const item of identityHits) {
    for (const hit of item.hits) {
      console.error(`  ${item.file}:${hit.line}: ${hit.excerpt}`);
    }
  }
}

if (stripeHits.length) {
  failed = true;
  console.error(
    'check:brand: Stripe must not appear in product docs/UI (forbid only in AGENTS.md):',
  );
  for (const item of stripeHits) {
    for (const hit of item.hits) {
      console.error(`  ${item.file}:${hit.line}: ${hit.excerpt}`);
    }
  }
}

if (failed) {
  process.exit(1);
}

console.log('check:brand: ok (Gorecore public/runtime identity)');
