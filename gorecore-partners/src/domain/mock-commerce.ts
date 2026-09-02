import type { CommerceEvent, IngestResult } from '../ports/commerce-events';
import type { PartnerEngine } from './engine';

/**
 * Dev injector. Emits the same four frozen event types the future Integration Iter will.
 * Holds last captured referral code for CustomerRegistered when the payload omits it.
 */
export class MockCommerceAdapter {
  lastRefCode: string | null = null;
  lastVisitorKey: string | null = null;

  constructor(private readonly engine: PartnerEngine) {}

  captureRef(code: string, visitorKey: string, occurredAt?: string): { canonicalUrl: string } {
    const touch = this.engine.recordTouch(code, visitorKey, occurredAt);
    this.lastRefCode = code;
    this.lastVisitorKey = visitorKey;
    return { canonicalUrl: touch.canonicalUrl };
  }

  customerRegistered(input: {
    eventId: string;
    customerId: string;
    commercialAccountId: string;
    occurredAt?: string;
    referralCode?: string;
    visitorKey?: string;
  }): IngestResult {
    return this.engine.ingest({
      type: 'CustomerRegistered',
      eventId: input.eventId,
      occurredAt: input.occurredAt ?? this.engine.nowIso(),
      customerId: input.customerId,
      commercialAccountId: input.commercialAccountId,
      referralCode: input.referralCode ?? this.lastRefCode ?? undefined,
      visitorKey: input.visitorKey ?? this.lastVisitorKey ?? undefined,
    });
  }

  paymentSucceeded(input: {
    eventId: string;
    paymentId: string;
    orderId: string;
    customerId: string;
    commercialAccountId: string;
    amount: number;
    occurredAt?: string;
  }): IngestResult {
    return this.engine.ingest({
      type: 'PaymentSucceeded',
      eventId: input.eventId,
      occurredAt: input.occurredAt ?? this.engine.nowIso(),
      paymentId: input.paymentId,
      orderId: input.orderId,
      customerId: input.customerId,
      commercialAccountId: input.commercialAccountId,
      amount: input.amount,
      currency: 'RUB',
    });
  }

  refundSucceeded(input: {
    eventId: string;
    refundId: string;
    paymentId: string;
    orderId: string;
    customerId: string;
    amount: number;
    occurredAt?: string;
  }): IngestResult {
    return this.engine.ingest({
      type: 'RefundSucceeded',
      eventId: input.eventId,
      occurredAt: input.occurredAt ?? this.engine.nowIso(),
      refundId: input.refundId,
      paymentId: input.paymentId,
      orderId: input.orderId,
      customerId: input.customerId,
      amount: input.amount,
      currency: 'RUB',
    });
  }

  commercialAccountClosed(input: {
    eventId: string;
    commercialAccountId: string;
    occurredAt?: string;
  }): IngestResult {
    return this.engine.ingest({
      type: 'CommercialAccountClosed',
      eventId: input.eventId,
      occurredAt: input.occurredAt ?? this.engine.nowIso(),
      commercialAccountId: input.commercialAccountId,
    });
  }

  ingest(event: CommerceEvent): IngestResult {
    return this.engine.ingest(event);
  }
}
