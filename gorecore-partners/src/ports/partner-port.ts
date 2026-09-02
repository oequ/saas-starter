import type { CommerceEvent, IngestResult } from './commerce-events';

export type LegalType = 'npd' | 'ip' | 'company';
export type PartnerStatus = 'approved' | 'active' | 'suspended' | 'terminated';
export type LedgerStatus = 'pending' | 'available' | 'paid';
export type LedgerKind = 'accrual' | 'adjustment';

export type Actor =
  | { readonly kind: 'admin' }
  | { readonly kind: 'partner'; readonly partnerId: string };

export interface PartnerRecord {
  readonly id: string;
  readonly displayName: string;
  readonly legalType: LegalType;
  readonly inn: string;
  readonly status: PartnerStatus;
  readonly createdAt: string;
}

export interface PartnerAgreement {
  readonly id: string;
  readonly partnerId: string;
  readonly agreementReference: string;
  readonly signedAt: string;
}

export interface ReferralLink {
  readonly id: string;
  readonly partnerId: string;
  readonly code: string;
  readonly canonicalUrl: string;
  readonly createdAt: string;
}

export interface CommissionRow {
  readonly id: string;
  readonly publicId: string;
  readonly partnerId: string;
  readonly ruleId: string;
  readonly rateBps: number;
  readonly qualifyingAmount: number;
  readonly commissionAmount: number;
  readonly currency: 'RUB';
  readonly createdAt: string;
  readonly status: LedgerStatus;
}

export interface LedgerRow {
  readonly id: string;
  readonly partnerId: string;
  readonly kind: LedgerKind;
  readonly amount: number;
  readonly status: LedgerStatus;
  readonly eventId: string;
  readonly commissionId: string;
  readonly holdUntil: string | null;
  readonly releasedAt: string | null;
  readonly createdAt: string;
}

export interface PayoutRecord {
  readonly id: string;
  readonly partnerId: string;
  readonly amount: number;
  readonly paidAt: string;
  readonly reference: string;
  readonly note: string;
  readonly itemLedgerIds: readonly string[];
}

export interface PartnerDashboard {
  readonly partnerId: string;
  readonly displayName: string;
  readonly status: PartnerStatus;
  readonly referral: { readonly code: string; readonly url: string } | null;
  readonly stats: {
    readonly clicks: number;
    readonly registrations: number;
    readonly paidCustomers: number;
    readonly qualifyingSales: number;
    readonly pending: number;
    readonly available: number;
    readonly paidLifetime: number;
  };
  readonly commissions: readonly {
    readonly publicId: string;
    readonly qualifyingAmount: number;
    readonly commissionAmount: number;
    readonly status: LedgerStatus;
    readonly createdAt: string;
  }[];
}

export interface CreatePartnerInput {
  readonly displayName: string;
  readonly legalType: LegalType;
  readonly inn: string;
}

export interface RecordPayoutInput {
  readonly partnerId: string;
  readonly amount: number;
  readonly paidAt: string;
  readonly reference: string;
  readonly note: string;
  readonly ledgerEntryIds?: readonly string[];
}

export interface PartnerPort {
  createPartner(actor: Actor, input: CreatePartnerInput): PartnerRecord;
  addAgreement(
    actor: Actor,
    partnerId: string,
    agreementReference: string,
  ): PartnerAgreement;
  activatePartner(actor: Actor, partnerId: string): PartnerRecord;
  suspendPartner(actor: Actor, partnerId: string): PartnerRecord;
  createReferralLink(actor: Actor, partnerId: string, code?: string): ReferralLink;
  recordTouch(code: string, visitorKey: string, occurredAt?: string): void;
  ingest(event: CommerceEvent): IngestResult;
  releaseEligible(actor: Actor, asOf?: string): number;
  recordPayout(actor: Actor, input: RecordPayoutInput): PayoutRecord;
  partnerDashboard(actor: Actor, partnerId: string): PartnerDashboard;
  listPartners(actor: Actor): readonly PartnerRecord[];
  listCommissions(actor: Actor, partnerId?: string): readonly CommissionRow[];
  listLedger(actor: Actor, partnerId: string): readonly LedgerRow[];
  listPayouts(actor: Actor, partnerId?: string): readonly PayoutRecord[];
}
