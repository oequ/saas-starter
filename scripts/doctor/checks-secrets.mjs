import fs from 'node:fs';
import { finding } from './findings.mjs';
import { isSourceName, lineOf, rel, walkFiles } from './walk.mjs';

/** Public Vite vars that are not private secrets. */
const VITE_ALLOW = new Set([
  'VITE_GORECORE_PORTS',
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_PUBLISHABLE_KEY',
  'VITE_SUPABASE_ANON_KEY',
  'VITE_BILLING_PROVIDER',
]);

const SECRET_PATTERNS = [
  {
    id: 'GC-001',
    re: /\bsk_live_[A-Za-z0-9]{8,}/g,
    title: 'Хардкод live-ключа платежного провайдера',
    why: 'Live-ключ в исходниках утекает в git и в бандл клиента.',
    hint: 'Убрать литерал; ключ только в серверном env (не VITE_*).',
  },
  {
    id: 'GC-001',
    re: /\bsk_test_[A-Za-z0-9]{8,}/g,
    title: 'Хардкод test-ключа платежного провайдера',
    why: 'Test-ключ в репозитории всё равно секрет магазина.',
    hint: 'Убрать литерал; ключ только в серверном env.',
  },
  {
    id: 'GC-001',
    re: /\bSERVICE_ROLE[_A-Z]*\s*[:=]\s*['"][^'"]{20,}['"]/g,
    title: 'Хардкод service_role / секрета роли',
    why: 'service_role обходит RLS; в клиенте это полный компромисс tenant.',
    hint: 'Не класть service_role в apps/web и не коммитить в исходники.',
  },
  {
    id: 'GC-001',
    re: /\byookassa[_-]?secret[_-]?key\s*[:=]\s*['"][^'"]{8,}['"]/gi,
    title: 'Хардкод секрета ЮKassa',
    why: 'Секрет магазина в клиентском дереве попадает в git и бандл.',
    hint: 'Только supabase/.env (не в git) или secrets Edge.',
  },
];

/**
 * @param {string} root
 * @param {string} scanDir
 * @returns {import('./findings.mjs').Finding[]}
 */
export function checkSecrets(root, scanDir) {
  /** @type {import('./findings.mjs').Finding[]} */
  const findings = [];
  for (const file of walkFiles(scanDir, isSourceName)) {
    const text = fs.readFileSync(file, 'utf8');
    const loc = rel(root, file);

    for (const p of SECRET_PATTERNS) {
      p.re.lastIndex = 0;
      let m;
      while ((m = p.re.exec(text))) {
        findings.push(
          finding(
            p.id,
            'CRITICAL',
            p.title,
            p.why,
            `${loc}:${lineOf(text, m.index)}`,
            p.hint,
          ),
        );
      }
    }

    const viteRe = /\b(VITE_[A-Z0-9_]+)\s*[:=]\s*['"]([^'"]+)['"]/g;
    let vm;
    while ((vm = viteRe.exec(text))) {
      const name = vm[1];
      const value = vm[2];
      if (VITE_ALLOW.has(name)) continue;
      if (looksLikePrivateSecret(name, value)) {
        findings.push(
          finding(
            'GC-002',
            'CRITICAL',
            `VITE_* похож на приватный секрет (${name})`,
            'VITE_* попадает в браузерный бандл. Приватный ключ нельзя отдавать клиенту.',
            `${loc}:${lineOf(text, vm.index)}`,
            'Публичные только URL и anon key. Секреты магазина/service_role — только сервер.',
          ),
        );
      }
    }
  }
  return findings;
}

function looksLikePrivateSecret(name, value) {
  if (/SECRET|PRIVATE|SERVICE_ROLE|PASSWORD|TOKEN|SHOP_ID/i.test(name)) {
    return value.length >= 8 && !/^https?:\/\//i.test(value);
  }
  if (value.startsWith('sk_') || value.startsWith('rk_')) return true;
  return false;
}
