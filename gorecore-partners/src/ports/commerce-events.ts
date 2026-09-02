/**
 * Frozen commerce events. Partner never talks to YooKassa or the commerce DB.
 * Transport is not chosen in this iteration.
 */

export type CommerceCurrency = 'RUB';

export interface CustomerRegistered {
  readonly type: 'CustomerRegistered';
  readonly eventId: string;
  readonly occurredAt: string;
  readonly customerId: string;
  readonly commercialAccountId: string;
  /** Mock/dev until Integration Iter supplies the referral cookie (DG-004). */
  readonly referralCode?: string;
  readonly visitorKey?: string;
}

export interface PaymentSucceeded {
  readonly type: 'PaymentSucceeded';
  readonly eventId: string;
  readonly occurredAt: string;
  readonly paymentId: string;
  readonly orderId: string;
  readonly customerId: string;
  readonly commercialAccountId: string;
  readonly amount: number;
  readonly currency: CommerceCurrency;
}

export interface RefundSucceeded {
  readonly type: 'RefundSucceeded';
  readonly eventId: string;
  readonly occurredAt: string;
  readonly refundId: string;
  readonly paymentId: string;
  readonly orderId: string;
  readonly customerId: string;
  readonly amount: number;
  readonly currency: CommerceCurrency;
}

export interface CommercialAccountClosed {
  readonly type: 'CommercialAccountClosed';
  readonly eventId: string;
  readonly occurredAt: string;
  readonly commercialAccountId: string;
}

export type CommerceEvent =
  | CustomerRegistered
  | PaymentSucceeded
  | RefundSucceeded
  | CommercialAccountClosed;

export interface IngestResult {
  readonly eventId: string;
  readonly replayed: boolean;
  readonly commissionId?: string;
  readonly adjustmentId?: string;
  readonly attributionId?: string;
}

export interface CommerceEventConsumer {
  ingest(event: CommerceEvent): IngestResult;
}
