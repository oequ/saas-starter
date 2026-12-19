/**
 * Gorecore Doctor — findings for Gorecore Core.
 * @typedef {'CRITICAL' | 'WARNING'} Severity
 * @typedef {{ id: string, severity: Severity, title: string, why: string, where: string, hint: string }} Finding
 */

export const INVARIANT_BY_FINDING = {
  'GC-001': 'SEC-002',
  'GC-002': 'SEC-002',
  'GC-003': 'SEC-001',
  'GC-004': 'SEC-003',
  'GC-005': 'SEC-003',
  'GC-006': 'SEC-001',
};

export function finding(id, severity, title, why, where, hint) {
  return { id, severity, title, why, where, hint };
}

export function printFinding(f) {
  console.log(`${f.severity} ${f.id}`);
  const invariant = INVARIANT_BY_FINDING[f.id];
  if (invariant) {
    console.log(`Контракт: ${invariant}`);
  }
  console.log(f.title);
  console.log(`Почему опасно: ${f.why}`);
  console.log(`Где: ${f.where}`);
  console.log(`Что проверить: ${f.hint}`);
  console.log('');
}
