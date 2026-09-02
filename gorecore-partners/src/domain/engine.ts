import type {
  CommerceEvent,
  IngestResult,
} from '../ports/commerce-events';
import type {
  Actor,
  CommissionRow,
  CreatePartnerInput,
  LedgerRow,
  LedgerStatus,
  PartnerAgreement,
  PartnerDashboard,
  PartnerPort,
  PartnerRecord,
  PartnerStatus,
  PayoutRecord,
  RecordPayoutInput,
  ReferralLink,
} from '../ports/partner-port';
import {
  assertReferralCode,
  canonicalReferralUrl,
  generateCommissionPublicId,
  generateReferralCode,
} from './codes';
import { PartnerError } from './errors';
import {
  addUtcDays,
  addUtcMonths,
  commissionAmount,
  DEFAULT_RULE,
  isBefore,
  isOnOrBefore,
} from './money';

const ATTRIBUTION_WINDOW_DAYS = 30;

interface CommissionRuleRow {
  id: string;
  code: string;
  version: number;
  rateBps: number;
  durationMonths: number;
  holdDays: number;
  effectiveFrom: string;
}

interface TouchRow {
  id: string;
  referralLinkId: string;
  partnerId: string;
  visitorKey: string;
  occurredAt: string;
  code: string;
}

interface AttributionRow {
  id: string;
  customerId: string;
  commercialAccountId: string;
  partnerId: string;
  referralLinkId: string;
  touchId: string;
  attributedAt: string;
  locked: boolean;
}

interface AttributionCorrectionRow {
  id: string;
  attributionId: string;
  previousPartnerId: string;
  newPartnerId: string;
  reason: string;
  createdAt: string;
}

interface CommissionInternal {
  id: string;
  publicId: string;
  partnerId: string;
  customerId: string;
  commercialAccountId: string;
  paymentId: string;
  orderId: string;
  paymentEventId: string;
  ruleId: string;
  rateBps: number;
  qualifyingAmount: number;
  commissionAmount: number;
  currency: 'RUB';
  createdAt: string;
}

interface LedgerInternal {
  id: string;
  partnerId: string;
  kind: 'accrual' | 'adjustment';
  amount: number;
  status: LedgerStatus;
  eventId: string;
  commissionId: string;
  holdUntil: string | null;
  releasedAt: string | null;
  createdAt: string;
}

interface AdjustmentInternal {
  id: string;
  commissionId: string;
  refundEventId: string;
  amount: number;
  createdAt: string;
}

export class PartnerEngine implements PartnerPort {
  private nowFn: () => Date;
  private readonly partners = new Map<string, PartnerRecord>();
  private readonly agreements: PartnerAgreement[] = [];
  private readonly links = new Map<string, ReferralLink>();
  private readonly linksByCode = new Map<string, ReferralLink>();
  private readonly touches: TouchRow[] = [];
  private readonly attributions = new Map<string, AttributionRow>();
  private readonly corrections: AttributionCorrectionRow[] = [];
  private readonly rules: CommissionRuleRow[] = [];
  private readonly events = new Map<string, CommerceEvent>();
  private readonly commissions: CommissionInternal[] = [];
  private readonly commissionsByPaymentId = new Map<string, CommissionInternal>();
  private readonly ledger: LedgerInternal[] = [];
  private readonly ledgerByEventId = new Map<string, LedgerInternal>();
  private readonly adjustments: AdjustmentInternal[] = [];
  private readonly payouts: PayoutRecord[] = [];
  private readonly closedAccounts = new Set<string>();
  private readonly usedPublicIds = new Set<string>();

  constructor(now?: Date | (() => Date)) {
    this.nowFn = typeof now === 'function' ? now : () => now ?? new Date();
    this.rules.push({
      id: crypto.randomUUID(),
      code: DEFAULT_RULE.code,
      version: DEFAULT_RULE.version,
      rateBps: DEFAULT_RULE.rateBps,
      durationMonths: DEFAULT_RULE.durationMonths,
      holdDays: DEFAULT_RULE.holdDays,
      effectiveFrom: '1970-01-01T00:00:00.000Z',
    });
  }

  nowIso(): string {
    return this.nowFn().toISOString();
  }

  setNow(date: Date): void {
    this.nowFn = () => date;
  }

  advanceDays(days: number): void {
    const next = new Date(this.nowFn().getTime());
    next.setUTCDate(next.getUTCDate() + days);
    this.setNow(next);
  }

  createPartner(_actor: Actor, input: CreatePartnerInput): PartnerRecord {
    this.assertAdmin(_actor);
    if (!input.displayName.trim() || !input.inn.trim()) {
      throw new PartnerError('VALIDATION', 'displayName and inn are required');
    }
    const partner: PartnerRecord = {
      id: crypto.randomUUID(),
      displayName: input.displayName.trim(),
      legalType: input.legalType,
      inn: input.inn.trim(),
      status: 'approved',
      createdAt: this.nowIso(),
    };
    this.partners.set(partner.id, partner);
    return partner;
  }

  addAgreement(
    actor: Actor,
    partnerId: string,
    agreementReference: string,
  ): PartnerAgreement {
    this.assertAdmin(actor);
    this.requirePartner(partnerId);
    if (!agreementReference.trim()) {
      throw new PartnerError('VALIDATION', 'agreement_reference is required');
    }
    const row: PartnerAgreement = {
      id: crypto.randomUUID(),
      partnerId,
      agreementReference: agreementReference.trim(),
      signedAt: this.nowIso(),
    };
    this.agreements.push(row);
    return row;
  }

  activatePartner(actor: Actor, partnerId: string): PartnerRecord {
    this.assertAdmin(actor);
    const partner = this.requirePartner(partnerId);
    if (!this.agreements.some((a) => a.partnerId === partnerId)) {
      throw new PartnerError(
        'VALIDATION',
        'PartnerAgreement required before active status',
      );
    }
    if (partner.status === 'terminated') {
      throw new PartnerError('VALIDATION', 'terminated partner cannot be activated');
    }
    const next = { ...partner, status: 'active' as const };
    this.partners.set(partnerId, next);
    return next;
  }

  suspendPartner(actor: Actor, partnerId: string): PartnerRecord {
    this.assertAdmin(actor);
    const partner = this.requirePartner(partnerId);
    const next = { ...partner, status: 'suspended' as PartnerStatus };
    this.partners.set(partnerId, next);
    return next;
  }

  createReferralLink(actor: Actor, partnerId: string, code?: string): ReferralLink {
    this.assertAdmin(actor);
    this.requirePartner(partnerId);
    let resolved = code ?? generateReferralCode();
    if (!code) {
      while (this.linksByCode.has(resolved)) {
        resolved = generateReferralCode();
      }
    }
    assertReferralCode(resolved);
    if (this.linksByCode.has(resolved)) {
      throw new PartnerError('CONFLICT', `Referral code already exists: ${resolved}`);
    }
    const link: ReferralLink = {
      id: crypto.randomUUID(),
      partnerId,
      code: resolved,
      canonicalUrl: canonicalReferralUrl(resolved),
      createdAt: this.nowIso(),
    };
    this.links.set(link.id, link);
    this.linksByCode.set(link.code, link);
    return link;
  }

  recordTouch(code: string, visitorKey: string, occurredAt?: string): ReferralLink & { touchId: string } {
    const link = this.linksByCode.get(code);
    if (!link) {
      throw new PartnerError('NOT_FOUND', `Unknown referral code: ${code}`);
    }
    if (!visitorKey.trim()) {
      throw new PartnerError('VALIDATION', 'visitorKey is required');
    }
    const at = occurredAt ?? this.nowIso();
    const touch: TouchRow = {
      id: crypto.randomUUID(),
      referralLinkId: link.id,
      partnerId: link.partnerId,
      visitorKey: visitorKey.trim(),
      occurredAt: at,
      code: link.code,
    };
    this.touches.push(touch);
    return { ...link, touchId: touch.id };
  }

  ingest(event: CommerceEvent): IngestResult {
    const existing = this.events.get(event.eventId);
    if (existing) {
      return { eventId: event.eventId, replayed: true };
    }
    this.events.set(event.eventId, event);
    switch (event.type) {
      case 'CustomerRegistered':
        return this.onRegistered(event);
      case 'PaymentSucceeded':
        return this.onPayment(event);
      case 'RefundSucceeded':
        return this.onRefund(event);
      case 'CommercialAccountClosed':
        this.closedAccounts.add(event.commercialAccountId);
        return { eventId: event.eventId, replayed: false };
    }
  }

  /**
   * Only allowed rewrite of attribution. Requires a reason. Not exposed in v1 UI.
   */
  correctAttribution(
    actor: Actor,
    customerId: string,
    newPartnerId: string,
    reason: string,
  ): AttributionRow {
    this.assertAdmin(actor);
    if (!reason.trim()) {
      throw new PartnerError('P-004', 'AttributionCorrection requires a reason');
    }
    const current = this.attributions.get(customerId);
    if (!current) {
      throw new PartnerError('NOT_FOUND', 'No attribution to correct');
    }
    this.requirePartner(newPartnerId);
    const correction: AttributionCorrectionRow = {
      id: crypto.randomUUID(),
      attributionId: current.id,
      previousPartnerId: current.partnerId,
      newPartnerId,
      reason: reason.trim(),
      createdAt: this.nowIso(),
    };
    this.corrections.push(correction);
    const next = { ...current, partnerId: newPartnerId };
    this.attributions.set(customerId, next);
    return next;
  }

  releaseEligible(actor: Actor, asOf?: string): number {
    this.assertAdmin(actor);
    const when = asOf ?? this.nowIso();
    let n = 0;
    for (const entry of this.ledger) {
      if (entry.status !== 'pending') continue;
      if (entry.holdUntil && isOnOrBefore(entry.holdUntil, when)) {
        entry.status = 'available';
        entry.releasedAt = when;
        n += 1;
      }
    }
    return n;
  }

  recordPayout(actor: Actor, input: RecordPayoutInput): PayoutRecord {
    this.assertAdmin(actor);
    this.requirePartner(input.partnerId);
    if (!input.reference.trim()) {
      throw new PartnerError('VALIDATION', 'payout reference is required');
    }
    const available = this.ledger
      .filter((e) => e.partnerId === input.partnerId && e.status === 'available')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const picked = this.pickPayoutEntries(available, input);
    const sum = picked.reduce((s, e) => s + e.amount, 0);
    if (sum !== input.amount) {
      throw new PartnerError(
        'P-006',
        `Payout amount ${input.amount} must equal selected released entries ${sum}`,
      );
    }
    const payout: PayoutRecord = {
      id: crypto.randomUUID(),
      partnerId: input.partnerId,
      amount: input.amount,
      paidAt: input.paidAt,
      reference: input.reference.trim(),
      note: input.note,
      itemLedgerIds: picked.map((e) => e.id),
    };
    for (const entry of picked) {
      entry.status = 'paid';
    }
    this.payouts.push(payout);
    return payout;
  }

  partnerDashboard(actor: Actor, partnerId: string): PartnerDashboard {
    this.assertCanRead(actor, partnerId);
    const partner = this.requirePartner(partnerId);
    const link = [...this.links.values()].find((l) => l.partnerId === partnerId) ?? null;
    const clicks = this.touches.filter((t) => t.partnerId === partnerId).length;
    const registrations = [...this.attributions.values()].filter(
      (a) => a.partnerId === partnerId,
    ).length;
    const partnerCommissions = this.commissions.filter((c) => c.partnerId === partnerId);
    const paidCustomers = new Set(
      partnerCommissions.map((c) => c.customerId),
    ).size;
    const qualifyingSales = partnerCommissions.reduce(
      (s, c) => s + c.qualifyingAmount,
      0,
    );
    const projection = this.project(partnerId);
    return {
      partnerId,
      displayName: partner.displayName,
      status: partner.status,
      referral: link ? { code: link.code, url: link.canonicalUrl } : null,
      stats: {
        clicks,
        registrations,
        paidCustomers,
        qualifyingSales,
        pending: projection.pending,
        available: projection.available,
        paidLifetime: projection.paidLifetime,
      },
      commissions: partnerCommissions.map((c) => ({
        publicId: c.publicId,
        qualifyingAmount: c.qualifyingAmount,
        commissionAmount: this.netCommissionAmount(c.id),
        status: this.commissionStatus(c.id),
        createdAt: c.createdAt,
      })),
    };
  }

  listPartners(actor: Actor): readonly PartnerRecord[] {
    if (actor.kind === 'admin') {
      return [...this.partners.values()];
    }
    const mine = this.partners.get(actor.partnerId);
    return mine ? [mine] : [];
  }

  listCommissions(actor: Actor, partnerId?: string): readonly CommissionRow[] {
    if (partnerId) {
      this.assertCanRead(actor, partnerId);
    } else if (actor.kind === 'partner') {
      partnerId = actor.partnerId;
    } else {
      this.assertAdmin(actor);
    }
    return this.commissions
      .filter((c) => !partnerId || c.partnerId === partnerId)
      .map((c) => this.toCommissionRow(c));
  }

  listLedger(actor: Actor, partnerId: string): readonly LedgerRow[] {
    this.assertCanRead(actor, partnerId);
    return this.ledger
      .filter((e) => e.partnerId === partnerId)
      .map((e) => ({ ...e }));
  }

  listPayouts(actor: Actor, partnerId?: string): readonly PayoutRecord[] {
    if (partnerId) {
      this.assertCanRead(actor, partnerId);
    } else if (actor.kind === 'partner') {
      partnerId = actor.partnerId;
    } else {
      this.assertAdmin(actor);
    }
    return this.payouts.filter((p) => !partnerId || p.partnerId === partnerId);
  }

  getAttribution(customerId: string): AttributionRow | undefined {
    return this.attributions.get(customerId);
  }

  getCorrections(): readonly AttributionCorrectionRow[] {
    return this.corrections;
  }

  getActiveRule(): CommissionRuleRow {
    return this.rules[0];
  }

  referralLinkFor(partnerId: string): ReferralLink | undefined {
    return [...this.links.values()].find((l) => l.partnerId === partnerId);
  }

  private onRegistered(
    event: Extract<CommerceEvent, { type: 'CustomerRegistered' }>,
  ): IngestResult {
    const existing = this.attributions.get(event.customerId);
    if (existing) {
      return { eventId: event.eventId, replayed: false, attributionId: existing.id };
    }
    const touch = this.findEligibleTouch(event);
    if (!touch) {
      return { eventId: event.eventId, replayed: false };
    }
    const attribution: AttributionRow = {
      id: crypto.randomUUID(),
      customerId: event.customerId,
      commercialAccountId: event.commercialAccountId,
      partnerId: touch.partnerId,
      referralLinkId: touch.referralLinkId,
      touchId: touch.id,
      attributedAt: event.occurredAt,
      locked: true,
    };
    this.attributions.set(event.customerId, attribution);
    return {
      eventId: event.eventId,
      replayed: false,
      attributionId: attribution.id,
    };
  }

  private onPayment(
    event: Extract<CommerceEvent, { type: 'PaymentSucceeded' }>,
  ): IngestResult {
    if (event.currency !== 'RUB' || event.amount <= 0) {
      return { eventId: event.eventId, replayed: false };
    }
    if (this.closedAccounts.has(event.commercialAccountId)) {
      return { eventId: event.eventId, replayed: false };
    }
    const attribution = this.attributions.get(event.customerId);
    if (!attribution) {
      return { eventId: event.eventId, replayed: false };
    }
    const partner = this.requirePartner(attribution.partnerId);
    if (partner.status !== 'active') {
      return { eventId: event.eventId, replayed: false };
    }
    const rule = this.ruleAt(event.occurredAt);
    const windowEnd = addUtcMonths(attribution.attributedAt, rule.durationMonths);
    if (isBefore(windowEnd, event.occurredAt)) {
      return { eventId: event.eventId, replayed: false };
    }
    const amount = commissionAmount(event.amount, rule.rateBps);
    if (amount <= 0) {
      return { eventId: event.eventId, replayed: false };
    }
    const commission: CommissionInternal = {
      id: crypto.randomUUID(),
      publicId: this.nextPublicId(),
      partnerId: attribution.partnerId,
      customerId: event.customerId,
      commercialAccountId: event.commercialAccountId,
      paymentId: event.paymentId,
      orderId: event.orderId,
      paymentEventId: event.eventId,
      ruleId: rule.id,
      rateBps: rule.rateBps,
      qualifyingAmount: event.amount,
      commissionAmount: amount,
      currency: 'RUB',
      createdAt: event.occurredAt,
    };
    this.commissions.push(commission);
    this.commissionsByPaymentId.set(event.paymentId, commission);
    const holdUntil = addUtcDays(event.occurredAt, rule.holdDays);
    const entry: LedgerInternal = {
      id: crypto.randomUUID(),
      partnerId: attribution.partnerId,
      kind: 'accrual',
      amount,
      status: 'pending',
      eventId: event.eventId,
      commissionId: commission.id,
      holdUntil,
      releasedAt: null,
      createdAt: event.occurredAt,
    };
    this.pushLedger(entry);
    return {
      eventId: event.eventId,
      replayed: false,
      commissionId: commission.id,
    };
  }

  private onRefund(
    event: Extract<CommerceEvent, { type: 'RefundSucceeded' }>,
  ): IngestResult {
    const commission = this.commissionsByPaymentId.get(event.paymentId);
    if (!commission || event.amount <= 0) {
      return { eventId: event.eventId, replayed: false };
    }
    const raw = -commissionAmount(event.amount, commission.rateBps);
    const already = this.adjustments
      .filter((a) => a.commissionId === commission.id)
      .reduce((s, a) => s + a.amount, 0);
    const remaining = commission.commissionAmount + already;
    const adjAmount = Math.max(raw, -remaining);
    if (adjAmount === 0) {
      return { eventId: event.eventId, replayed: false };
    }
    const adjustment: AdjustmentInternal = {
      id: crypto.randomUUID(),
      commissionId: commission.id,
      refundEventId: event.eventId,
      amount: adjAmount,
      createdAt: event.occurredAt,
    };
    this.adjustments.push(adjustment);
    const original = this.ledger.find(
      (e) => e.commissionId === commission.id && e.kind === 'accrual',
    );
    const pendingHold =
      original?.status === 'pending' ? original.holdUntil : event.occurredAt;
    const status: LedgerStatus =
      original?.status === 'pending' ? 'pending' : 'available';
    const entry: LedgerInternal = {
      id: crypto.randomUUID(),
      partnerId: commission.partnerId,
      kind: 'adjustment',
      amount: adjAmount,
      status,
      eventId: event.eventId,
      commissionId: commission.id,
      holdUntil: status === 'pending' ? pendingHold : event.occurredAt,
      releasedAt: status === 'available' ? event.occurredAt : null,
      createdAt: event.occurredAt,
    };
    this.pushLedger(entry);
    return {
      eventId: event.eventId,
      replayed: false,
      adjustmentId: adjustment.id,
    };
  }

  private findEligibleTouch(
    event: Extract<CommerceEvent, { type: 'CustomerRegistered' }>,
  ): TouchRow | undefined {
    const windowStart = addUtcDays(event.occurredAt, -ATTRIBUTION_WINDOW_DAYS);
    const candidates = this.touches.filter((t) => {
      if (!isOnOrBefore(t.occurredAt, event.occurredAt)) return false;
      if (isBefore(t.occurredAt, windowStart)) return false;
      const partner = this.partners.get(t.partnerId);
      if (!partner || partner.status !== 'active') return false;
      if (event.visitorKey && t.visitorKey === event.visitorKey) return true;
      if (event.referralCode && t.code === event.referralCode) return true;
      return false;
    });
    candidates.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
    return candidates[0];
  }

  private pushLedger(entry: LedgerInternal): void {
    if (this.ledgerByEventId.has(entry.eventId)) {
      throw new PartnerError('P-002', `Duplicate ledger event_id ${entry.eventId}`);
    }
    this.ledger.push(entry);
    this.ledgerByEventId.set(entry.eventId, entry);
  }

  private pickPayoutEntries(
    available: LedgerInternal[],
    input: RecordPayoutInput,
  ): LedgerInternal[] {
    if (input.ledgerEntryIds && input.ledgerEntryIds.length > 0) {
      const byId = new Map(available.map((e) => [e.id, e]));
      const picked: LedgerInternal[] = [];
      for (const id of input.ledgerEntryIds) {
        const entry = byId.get(id);
        if (!entry) {
          throw new PartnerError(
            'P-006',
            'Payout items must reference released ledger entries for this partner',
          );
        }
        picked.push(entry);
      }
      return picked;
    }
    const net = available.reduce((s, e) => s + e.amount, 0);
    if (input.amount === net) {
      return available;
    }
    const negatives = available.filter((e) => e.amount < 0);
    if (negatives.length > 0) {
      throw new PartnerError(
        'P-006',
        'When adjustments are outstanding, pay the full available net or pass ledgerEntryIds',
      );
    }
    const picked: LedgerInternal[] = [];
    let sum = 0;
    for (const entry of available) {
      if (sum + entry.amount > input.amount) {
        throw new PartnerError(
          'P-006',
          'Payout amount does not match a prefix of released entries',
        );
      }
      picked.push(entry);
      sum += entry.amount;
      if (sum === input.amount) break;
    }
    return picked;
  }

  private project(partnerId: string): {
    pending: number;
    available: number;
    paidLifetime: number;
  } {
    let pending = 0;
    let available = 0;
    let paidLifetime = 0;
    for (const e of this.ledger) {
      if (e.partnerId !== partnerId) continue;
      if (e.status === 'pending') pending += e.amount;
      else if (e.status === 'available') available += e.amount;
      else paidLifetime += e.amount;
    }
    return { pending, available, paidLifetime };
  }

  private netCommissionAmount(commissionId: string): number {
    return this.ledger
      .filter((e) => e.commissionId === commissionId)
      .reduce((s, e) => s + e.amount, 0);
  }

  private commissionStatus(commissionId: string): LedgerStatus {
    const rows = this.ledger.filter((e) => e.commissionId === commissionId);
    if (rows.some((e) => e.status === 'pending')) return 'pending';
    if (rows.some((e) => e.status === 'available')) return 'available';
    return 'paid';
  }

  private toCommissionRow(c: CommissionInternal): CommissionRow {
    return {
      id: c.id,
      publicId: c.publicId,
      partnerId: c.partnerId,
      ruleId: c.ruleId,
      rateBps: c.rateBps,
      qualifyingAmount: c.qualifyingAmount,
      commissionAmount: c.commissionAmount,
      currency: 'RUB',
      createdAt: c.createdAt,
      status: this.commissionStatus(c.id),
    };
  }

  private ruleAt(at: string): CommissionRuleRow {
    const eligible = this.rules.filter((r) => isOnOrBefore(r.effectiveFrom, at));
    return eligible[eligible.length - 1] ?? this.rules[0];
  }

  private nextPublicId(): string {
    let id = generateCommissionPublicId();
    while (this.usedPublicIds.has(id)) {
      id = generateCommissionPublicId();
    }
    this.usedPublicIds.add(id);
    return id;
  }

  private requirePartner(partnerId: string): PartnerRecord {
    const partner = this.partners.get(partnerId);
    if (!partner) {
      throw new PartnerError('NOT_FOUND', `Unknown partner ${partnerId}`);
    }
    return partner;
  }

  private assertAdmin(actor: Actor): void {
    if (actor.kind !== 'admin') {
      throw new PartnerError('P-001', 'Admin actor required');
    }
  }

  private assertCanRead(actor: Actor, partnerId: string): void {
    if (actor.kind === 'admin') return;
    if (actor.kind === 'partner' && actor.partnerId === partnerId) return;
    throw new PartnerError('P-001', 'Partner cannot read another partner ledger');
  }
}

export function createDemoEngine(): PartnerEngine {
  const engine = new PartnerEngine(new Date('2026-01-15T12:00:00.000Z'));
  const admin: Actor = { kind: 'admin' };
  const a = engine.createPartner(admin, {
    displayName: 'Partner North',
    legalType: 'company',
    inn: '7700000000',
  });
  engine.addAgreement(admin, a.id, 'AGR-NORTH-1');
  engine.activatePartner(admin, a.id);
  engine.createReferralLink(admin, a.id, 'NRT4K2');

  const b = engine.createPartner(admin, {
    displayName: 'Partner South',
    legalType: 'ip',
    inn: '7700000001',
  });
  engine.addAgreement(admin, b.id, 'AGR-SOUTH-1');
  engine.activatePartner(admin, b.id);
  engine.createReferralLink(admin, b.id, 'STH8M3');
  return engine;
}
