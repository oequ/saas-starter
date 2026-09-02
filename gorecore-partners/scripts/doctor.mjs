/**
 * Partner Doctor. Findings are recorded in DOGFOOD.md — do not skip checks to go green.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const findings = [];

function read(rel) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) {
    findings.push(`missing file ${rel}`);
    return '';
  }
  return fs.readFileSync(full, 'utf8');
}

const sha = '772fc49ec8cfb5382c4289ef329a0971475be7be';
const baseline = read('CORE_BASELINE.md');
if (!baseline.includes(sha)) findings.push('CORE_BASELINE.md must record Core SHA');

const invariants = read('PARTNER_INVARIANTS.md');
for (const id of ['P-001', 'P-002', 'P-003', 'P-004', 'P-005', 'P-006', 'P-007', 'P-008']) {
  if (!invariants.includes(id)) findings.push(`PARTNER_INVARIANTS.md missing ${id}`);
}

const dogfood = read('DOGFOOD.md');
if (!/DG-\d+/.test(dogfood)) findings.push('DOGFOOD.md must record DG-* findings');

const sql = read('supabase/migrations/0001_partners.sql');
const rpcs = [
  'partner.ingest_commerce_event',
  'partner.release_eligible_ledger',
  'partner.record_payout',
  'partner.correct_attribution',
];
for (const fn of rpcs) {
  if (!sql.includes(fn)) findings.push(`SQL missing financial RPC ${fn}`);
}
if (!/REVOKE ALL ON FUNCTION partner\.ingest_commerce_event/i.test(sql)) {
  findings.push('SQL must REVOKE EXECUTE on ingest_commerce_event from anon/authenticated');
}
if (!/REVOKE ALL ON FUNCTION partner\.record_payout/i.test(sql)) {
  findings.push('SQL must REVOKE EXECUTE on record_payout from anon/authenticated');
}
if (/GRANT EXECUTE ON FUNCTION partner\.ingest_commerce_event[\s\S]*TO authenticated/i.test(sql)) {
  findings.push('SQL must not GRANT ingest_commerce_event to authenticated');
}
if (!/event_id text unique/i.test(sql)) {
  findings.push('SQL ledger_entries must have unique event_id (P-002)');
}
if (!/ledger_kind_xor/.test(sql)) {
  findings.push('SQL must constrain ledger kind XOR (accrual/adjustment/payout)');
}
if (!/enable row level security/.test(sql)) {
  findings.push('SQL must enable RLS (P-001)');
}

const pkg = JSON.parse(read('package.json') || '{}');
for (const s of ['doctor', 'check:ports-pure', 'build', 'test:partners']) {
  if (!pkg.scripts?.[s]) findings.push(`package.json missing script ${s}`);
}

const dash = read('src/pages/PartnerDashboardPage.tsx');
const pii = /customerEmail|customerPhone|firstName|lastName|ipAddress|cardNumber|paymentMethod/i;
if (pii.test(dash)) findings.push('Partner dashboard source must not mention customer PII fields');

function walkTs(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkTs(full, out);
    else if (/\.(ts|tsx|sql|md)$/.test(ent.name)) out.push(full);
  }
  return out;
}

const sdkImport = /(?:from|import)\s+['"][^'"]*(yookassa|yoomoney|stripe)[^'"]*['"]/i;
for (const file of walkTs(path.join(ROOT, 'src'))) {
  const text = fs.readFileSync(file, 'utf8');
  if (sdkImport.test(text)) {
    findings.push(`Payment SDK import is forbidden: ${path.relative(ROOT, file)}`);
  }
}

if (sql.includes('RAISE EXCEPTION')) {
  // Recorded finding, not a failure — DG-007.
  console.log('doctor note: financial RPCs are stubs (DOGFOOD DG-007); REVOKE still required.');
}

if (findings.length) {
  console.error('doctor: FAIL');
  for (const f of findings) console.error(' -', f);
  process.exit(1);
}

console.log('doctor: ok');
