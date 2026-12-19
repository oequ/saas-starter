import fs from 'node:fs';
import { finding } from './findings.mjs';
import { isSourceName, lineOf, rel, walkFiles } from './walk.mjs';

/**
 * Client must not set tariff amount or write plan_id bypassing RPC/Edge.
 * @param {string} root
 * @param {string[]} scanDirs
 * @returns {import('./findings.mjs').Finding[]}
 */
export function checkAuthority(root, scanDirs) {
  /** @type {import('./findings.mjs').Finding[]} */
  const findings = [];

  for (const scanDir of scanDirs) {
    for (const file of walkFiles(scanDir, isSourceName)) {
      const text = fs.readFileSync(file, 'utf8');
      const loc = rel(root, file);

      const planUpdate =
        /\.from\(\s*['"]organizations['"]\s*\)[\s\S]{0,400}\.update\(\s*\{[^}]*plan_id/gi;
      let m;
      while ((m = planUpdate.exec(text))) {
        findings.push(
          finding(
            'GC-004',
            'CRITICAL',
            'Клиент пишет plan_id в organizations в обход RPC/Edge',
            'Тариф должен менять только webhook/poll + apply_billing_subscription, иначе UI может выдать себе Pro.',
            `${loc}:${lineOf(text, m.index)}`,
            'Убрать update plan_id с клиента; оставить только RPC/Edge после оплаты.',
          ),
        );
      }

      const amountBody =
        /(?:functions\.invoke|createCheckoutSession)\s*\([\s\S]{0,500}\b(?:amount|amount_rub|price)\s*:/gi;
      while ((m = amountBody.exec(text))) {
        findings.push(
          finding(
            'GC-005',
            'CRITICAL',
            'Клиент передаёт сумму тарифа в checkout',
            'Сумма должна браться с сервера (plan-pricing). Клиентский amount позволяет оплатить 1 ₽ за Team.',
            `${loc}:${lineOf(text, m.index)}`,
            'В body только plan_id (и org). Цену задаёт Edge/RPC.',
          ),
        );
      }

      const amountAssign = /body\s*:\s*\{[^}]*\bamount\b/gi;
      while ((m = amountAssign.exec(text))) {
        if (/plan-pricing|PLAN_PRICE|amount_kopecks/.test(text.slice(Math.max(0, m.index - 80), m.index + 80))) {
          continue;
        }
        findings.push(
          finding(
            'GC-005',
            'CRITICAL',
            'В теле запроса с клиента есть amount',
            'Клиент не должен задавать сумму оплаты.',
            `${loc}:${lineOf(text, m.index)}`,
            'Убрать amount из клиентского body; считать сумму на сервере.',
          ),
        );
      }
    }
  }

  return findings;
}
