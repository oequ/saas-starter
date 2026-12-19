import fs from 'node:fs';
import { finding } from './findings.mjs';
import { lineOf, rel, walkFiles } from './walk.mjs';

/** Known org/tenant tables in Gorecore Core — not a generic Postgres analyzer. */
const TENANT_TABLES = new Set([
  'organizations',
  'organization_members',
  'organization_billing',
  'organization_invoices',
]);

/**
 * @param {string} root
 * @param {string} migrationsDir
 * @returns {import('./findings.mjs').Finding[]}
 */
export function checkRls(root, migrationsDir) {
  /** @type {import('./findings.mjs').Finding[]} */
  const findings = [];
  const files = walkFiles(migrationsDir, (n) => n.endsWith('.sql')).sort();
  const created = new Map();
  const rlsOn = new Set();
  const policies = new Set();

  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    const loc = rel(root, file);

    const createRe = /create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/gi;
    let m;
    while ((m = createRe.exec(text))) {
      const table = m[1];
      if (!created.has(table)) {
        created.set(table, `${loc}:${lineOf(text, m.index)}`);
      }
    }

    const rlsRe = /alter\s+table\s+public\.(\w+)\s+enable\s+row\s+level\s+security/gi;
    while ((m = rlsRe.exec(text))) {
      rlsOn.add(m[1]);
    }

    const polRe = /create\s+policy\s+[\s\S]*?\s+on\s+public\.(\w+)/gi;
    while ((m = polRe.exec(text))) {
      policies.add(m[1]);
    }
  }

  for (const table of TENANT_TABLES) {
    if (!created.has(table)) continue;
    if (!rlsOn.has(table)) {
      findings.push(
        finding(
          'GC-003',
          'CRITICAL',
          `Таблица ${table} без RLS`,
          'На опасном контуре (организации/члены/биллинг) отсутствие RLS даёт утечку tenant.',
          created.get(table),
          'Добавить ALTER TABLE … ENABLE ROW LEVEL SECURITY и политики SELECT/INSERT/UPDATE.',
        ),
      );
    } else if (!policies.has(table)) {
      findings.push(
        finding(
          'GC-006',
          'WARNING',
          `Таблица ${table}: RLS включён, политик не видно`,
          'ENABLE RLS без policy обычно закрывает доступ, но это легко сломать следующей миграцией.',
          created.get(table),
          'Проверить, что для authenticated есть явные policy на нужные команды.',
        ),
      );
    }
  }

  return findings;
}
