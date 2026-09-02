/**
 * Fail if gorecore-partners/src/ports contains framework or adapter imports.
 * Stricter than Core (also bans rxjs) — see DOGFOOD.md DG-002.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ports');
const FORBIDDEN =
  /from\s+['"]@angular\/|from\s+['"]@spartan-ng\/|from\s+['"]rxjs['"]|InjectionToken|from\s+['"]@supabase\/|from\s+['"][^'"]*(yookassa|yoomoney|stripe)/i;

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else if (ent.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

if (!fs.existsSync(ROOT)) {
  console.error('src/ports not found');
  process.exit(1);
}

const hits = [];
for (const file of walk(ROOT)) {
  const text = fs.readFileSync(file, 'utf8');
  if (FORBIDDEN.test(text)) {
    hits.push(path.relative(process.cwd(), file));
  }
}

if (hits.length) {
  console.error('src/ports must stay framework-agnostic. Forbidden markers in:');
  for (const h of hits) console.error(' -', h);
  process.exit(1);
}

console.log('check-ports-pure: ok (no Angular/rxjs/SDK in src/ports)');
