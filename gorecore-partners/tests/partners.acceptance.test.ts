import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { COMMISSION_PUBLIC_ID_PATTERN } from '../src/domain/codes';
import { PartnerEngine } from '../src/domain/engine';
import { PartnerError } from '../src/domain/errors';
import { MockCommerceAdapter } from '../src/domain/mock-commerce';
import { commissionAmount, DEFAULT_RULE } from '../src/domain/money';
import type { Actor } from '../src/ports/partner-port';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const admin: Actor = { kind: 'admin' };

function setupTwoPartners() {
  const engine = new PartnerEngine(new Date('2026-01-15T12:00:00.000Z'));
  const mock = new MockCommerceAdapter(engine);
  const a = engine.createPartner(admin, {
    displayName: 'Partner A',
    legalType: 'company',
    inn: '1111111111',
  });
  engine.addAgreement(admin, a.id, 'AGR-A');
  engine.activatePartner(admin, a.id);
  const linkA = engine.createReferralLink(admin, a.id, 'NRT4K2');

  const b = engine.createPartner(admin, {
    displayName: 'Partner B',
    legalType: 'npd',
    inn: '2222222222',
  });
  engine.addAgreement(admin, b.id, 'AGR-B');
  engine.activatePartner(admin, b.id);
  const linkB = engine.createReferralLink(admin, b.id, 'STH8M3');

  return { engine, mock, a, b, linkA, linkB };
}

describe('money snapshot (P-005)', () => {
  it('uses the versioned rule, not scattered rates', () => {
    expect(DEFAULT_RULE.rateBps).toBe(2000);
    expect(commissionAmount(10_000, DEFAULT_RULE.rateBps)).toBe(2_000);
    expect(commissionAmount(4_000, DEFAULT_RULE.rateBps)).toBe(800);
  });
});

describe('partners acceptance', () => {
  it('1. Touch A + CustomerRegistered → attribution A', () => {
    const { engine, mock, a, linkA } = setupTwoPartners();
    mock.captureRef(linkA.code, 'visitor-1');
    const result = mock.customerRegistered({
      eventId: 'evt-reg-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
    });
    expect(result.replayed).toBe(false);
    const attr = engine.getAttribution('cus-1');
    expect(attr?.partnerId).toBe(a.id);
    expect(attr?.locked).toBe(true);
  });

  it('2. Click B after registration → remains A', () => {
    const { engine, mock, a, linkA, linkB } = setupTwoPartners();
    mock.captureRef(linkA.code, 'visitor-1');
    mock.customerRegistered({
      eventId: 'evt-reg-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
    });
    engine.advanceDays(1);
    mock.captureRef(linkB.code, 'visitor-1');
    mock.customerRegistered({
      eventId: 'evt-reg-2',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
    });
    expect(engine.getAttribution('cus-1')?.partnerId).toBe(a.id);
  });

  it('3. PaymentSucceeded 10_000 → exactly one commission 2_000 pending', () => {
    const { engine, mock, a, linkA } = setupTwoPartners();
    mock.captureRef(linkA.code, 'visitor-1');
    mock.customerRegistered({
      eventId: 'evt-reg-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
    });
    mock.paymentSucceeded({
      eventId: 'evt-pay-1',
      paymentId: 'pay-1',
      orderId: 'ord-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
      amount: 10_000,
    });
    const rows = engine.listCommissions(admin, a.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].commissionAmount).toBe(2_000);
    expect(rows[0].rateBps).toBe(DEFAULT_RULE.rateBps);
    expect(rows[0].qualifyingAmount).toBe(10_000);
    expect(rows[0].status).toBe('pending');
    expect(COMMISSION_PUBLIC_ID_PATTERN.test(rows[0].publicId)).toBe(true);
    const dash = engine.partnerDashboard({ kind: 'partner', partnerId: a.id }, a.id);
    expect(dash.stats.pending).toBe(2_000);
    expect(dash.stats.available).toBe(0);
  });

  it('4. Replay eventId ×3 → still one commission', () => {
    const { engine, mock, a, linkA } = setupTwoPartners();
    mock.captureRef(linkA.code, 'visitor-1');
    mock.customerRegistered({
      eventId: 'evt-reg-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
    });
    const payment = {
      eventId: 'evt-pay-1',
      paymentId: 'pay-1',
      orderId: 'ord-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
      amount: 10_000,
    };
    expect(mock.paymentSucceeded(payment).replayed).toBe(false);
    expect(mock.paymentSucceeded(payment).replayed).toBe(true);
    expect(mock.paymentSucceeded(payment).replayed).toBe(true);
    expect(engine.listCommissions(admin, a.id)).toHaveLength(1);
    expect(engine.listLedger({ kind: 'partner', partnerId: a.id }, a.id)).toHaveLength(1);
  });

  it('5. Hold 30 days (test clock) → available', () => {
    const { engine, mock, a, linkA } = setupTwoPartners();
    mock.captureRef(linkA.code, 'visitor-1');
    mock.customerRegistered({
      eventId: 'evt-reg-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
    });
    mock.paymentSucceeded({
      eventId: 'evt-pay-1',
      paymentId: 'pay-1',
      orderId: 'ord-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
      amount: 10_000,
    });
    engine.advanceDays(30);
    expect(engine.releaseEligible(admin)).toBe(1);
    const dash = engine.partnerDashboard({ kind: 'partner', partnerId: a.id }, a.id);
    expect(dash.stats.pending).toBe(0);
    expect(dash.stats.available).toBe(2_000);
  });

  it('6. Partial refund 4_000 → adjustment −800', () => {
    const { engine, mock, a, linkA } = setupTwoPartners();
    mock.captureRef(linkA.code, 'visitor-1');
    mock.customerRegistered({
      eventId: 'evt-reg-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
    });
    mock.paymentSucceeded({
      eventId: 'evt-pay-1',
      paymentId: 'pay-1',
      orderId: 'ord-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
      amount: 10_000,
    });
    const refund = mock.refundSucceeded({
      eventId: 'evt-rfnd-1',
      refundId: 'rfnd-1',
      paymentId: 'pay-1',
      orderId: 'ord-1',
      customerId: 'cus-1',
      amount: 4_000,
    });
    expect(refund.adjustmentId).toBeTruthy();
    const ledger = engine.listLedger(admin, a.id);
    const adj = ledger.find((e) => e.kind === 'adjustment');
    expect(adj?.amount).toBe(-800);
    expect(engine.partnerDashboard(admin, a.id).stats.pending).toBe(1_200);
    expect(engine.listCommissions(admin, a.id)).toHaveLength(1);
  });

  it('7. Replay refund ×3 → no duplicate adjustment', () => {
    const { engine, mock, a, linkA } = setupTwoPartners();
    mock.captureRef(linkA.code, 'visitor-1');
    mock.customerRegistered({
      eventId: 'evt-reg-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
    });
    mock.paymentSucceeded({
      eventId: 'evt-pay-1',
      paymentId: 'pay-1',
      orderId: 'ord-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
      amount: 10_000,
    });
    const refund = {
      eventId: 'evt-rfnd-1',
      refundId: 'rfnd-1',
      paymentId: 'pay-1',
      orderId: 'ord-1',
      customerId: 'cus-1',
      amount: 4_000,
    };
    expect(mock.refundSucceeded(refund).replayed).toBe(false);
    expect(mock.refundSucceeded(refund).replayed).toBe(true);
    expect(mock.refundSucceeded(refund).replayed).toBe(true);
    const adjustments = engine.listLedger(admin, a.id).filter((e) => e.kind === 'adjustment');
    expect(adjustments).toHaveLength(1);
    expect(adjustments[0].amount).toBe(-800);
  });

  it('8. Partner B cannot read finances of A (P-001)', () => {
    const { engine, mock, a, b, linkA } = setupTwoPartners();
    mock.captureRef(linkA.code, 'visitor-1');
    mock.customerRegistered({
      eventId: 'evt-reg-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
    });
    mock.paymentSucceeded({
      eventId: 'evt-pay-1',
      paymentId: 'pay-1',
      orderId: 'ord-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
      amount: 10_000,
    });
    const actorB: Actor = { kind: 'partner', partnerId: b.id };
    expect(() => engine.partnerDashboard(actorB, a.id)).toThrow(PartnerError);
    expect(() => engine.listLedger(actorB, a.id)).toThrow(/P-001/);
    expect(() => engine.listCommissions(actorB, a.id)).toThrow(/P-001/);
    const dashB = engine.partnerDashboard(actorB, b.id);
    expect(dashB.stats.pending).toBe(0);
    expect(dashB.commissions).toHaveLength(0);
  });

  it('9. Partner UI payload has no customer PII (P-008)', () => {
    const { engine, mock, a, linkA } = setupTwoPartners();
    mock.captureRef(linkA.code, 'visitor-1');
    mock.customerRegistered({
      eventId: 'evt-reg-1',
      customerId: 'cus-secret',
      commercialAccountId: 'acc-secret',
    });
    mock.paymentSucceeded({
      eventId: 'evt-pay-1',
      paymentId: 'pay-secret',
      orderId: 'ord-secret',
      customerId: 'cus-secret',
      commercialAccountId: 'acc-secret',
      amount: 10_000,
    });
    const dash = engine.partnerDashboard({ kind: 'partner', partnerId: a.id }, a.id);
    const json = JSON.stringify(dash);
    expect(json).not.toMatch(/cus-secret|acc-secret|pay-secret|ord-secret/);
    expect(json).not.toMatch(/@|phone|firstName|lastName|ipAddress|cardNumber/i);
    expect(dash.commissions[0].publicId).toMatch(/^COM-/);
    const page = readFileSync(join(ROOT, 'src/pages/PartnerDashboardPage.tsx'), 'utf8');
    expect(page).not.toMatch(/customerEmail|customerPhone|firstName|lastName|ipAddress/);
  });

  it('10. Manual payout → items on released entries; paid grows; history intact', () => {
    const { engine, mock, a, linkA } = setupTwoPartners();
    mock.captureRef(linkA.code, 'visitor-1');
    mock.customerRegistered({
      eventId: 'evt-reg-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
    });
    mock.paymentSucceeded({
      eventId: 'evt-pay-1',
      paymentId: 'pay-1',
      orderId: 'ord-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
      amount: 10_000,
    });
    engine.advanceDays(30);
    engine.releaseEligible(admin);
    const before = engine.listLedger(admin, a.id);
    expect(before.every((e) => e.status === 'available')).toBe(true);
    const payout = engine.recordPayout(admin, {
      partnerId: a.id,
      amount: 2_000,
      paidAt: engine.nowIso(),
      reference: 'BANK-REF-1',
      note: 'manual v1',
    });
    expect(payout.itemLedgerIds).toHaveLength(1);
    expect(payout.itemLedgerIds[0]).toBe(before[0].id);
    const dash = engine.partnerDashboard({ kind: 'partner', partnerId: a.id }, a.id);
    expect(dash.stats.available).toBe(0);
    expect(dash.stats.paidLifetime).toBe(2_000);
    expect(engine.listCommissions(admin, a.id)).toHaveLength(1);
    expect(engine.listLedger(admin, a.id)).toHaveLength(1);
    expect(engine.listLedger(admin, a.id)[0].status).toBe('paid');
    expect(() =>
      engine.recordPayout(admin, {
        partnerId: a.id,
        amount: 1,
        paidAt: engine.nowIso(),
        reference: 'x',
        note: '',
        ledgerEntryIds: before.map((e) => e.id),
      }),
    ).toThrow(/P-006/);
  });
});

describe('attribution corrections (P-004)', () => {
  it('rejects silent correction without reason', () => {
    const { engine, mock, a, b, linkA } = setupTwoPartners();
    mock.captureRef(linkA.code, 'visitor-1');
    mock.customerRegistered({
      eventId: 'evt-reg-1',
      customerId: 'cus-1',
      commercialAccountId: 'acc-1',
    });
    expect(() => engine.correctAttribution(admin, 'cus-1', b.id, '')).toThrow(/P-004/);
    engine.correctAttribution(admin, 'cus-1', b.id, 'ops error documented');
    expect(engine.getAttribution('cus-1')?.partnerId).toBe(b.id);
    expect(engine.getCorrections()).toHaveLength(1);
  });
});
