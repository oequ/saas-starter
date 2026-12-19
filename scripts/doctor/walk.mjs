import fs from 'node:fs';
import path from 'node:path';

const SKIP = new Set(['node_modules', 'dist', '.git', 'coverage']);

/**
 * @param {string} dir
 * @param {(name: string) => boolean} [ok]
 * @returns {string[]}
 */
export function walkFiles(dir, ok) {
  if (!fs.existsSync(dir)) return [];
  /** @type {string[]} */
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...walkFiles(full, ok));
    } else if (!ok || ok(ent.name)) {
      out.push(full);
    }
  }
  return out;
}

export function isSourceName(name) {
  return /\.(ts|tsx|js|mjs|css|sql)$/.test(name);
}

export function rel(root, file) {
  return path.relative(root, file).replaceAll('\\', '/');
}

export function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}
