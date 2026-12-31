/**
 * YooKassa API v3 client (Basic Auth).
 * Shop: YOOKASSA_SHOP_ID / YOOKASSA_SECRET_KEY.
 * Docs: https://yookassa.ru/developers/api
 */

import { rubMinor } from './billing-rpc.ts';
import {
  formatRubAmount,
  isPaidPlanId,
  PLAN_PRICE_RUB,
  YOOKASSA_PURPOSE_PLAN,
} from './plan-pricing.ts';

const API_BASE = 'https://api.yookassa.ru/v3';

export type YooKassaPaymentStatus =
  | 'pending'
  | 'waiting_for_capture'
  | 'succeeded'
  | 'canceled';

export interface YooKassaPayment {
  readonly id: string;
  readonly status: YooKassaPaymentStatus;
  readonly paid: boolean;
  readonly test?: boolean;
  readonly amount: { readonly value: string; readonly currency: string };
  readonly created_at?: string;
  readonly metadata?: Record<string, string>;
  readonly confirmation?: {
    readonly type: string;
    readonly confirmation_url?: string;
  };
  readonly description?: string;
}

function platformCredentials(): { shopId: string; secret: string } {
  const shopId = Deno.env.get('YOOKASSA_SHOP_ID')?.trim() ?? '';
  const secret = Deno.env.get('YOOKASSA_SECRET_KEY')?.trim() ?? '';
  if (!shopId || !secret) {
    throw new Error('YOOKASSA_SHOP_ID and YOOKASSA_SECRET_KEY are required');
  }
  return { shopId, secret };
}

function basicAuthHeader(shopId: string, secret: string): string {
  return `Basic ${btoa(`${shopId}:${secret}`)}`;
}

export function yookassaConfigured(): boolean {
  if (Deno.env.get('YOOKASSA_SMOKE_STUB')?.trim() === '1') {
    return true;
  }
  return Boolean(
    Deno.env.get('YOOKASSA_SHOP_ID')?.trim() &&
      Deno.env.get('YOOKASSA_SECRET_KEY')?.trim(),
  );
}

export function defaultYooKassaReturnUrl(): string {
  return (
    Deno.env.get('YOOKASSA_RETURN_URL')?.trim() ||
    'http://localhost:4300/workspace/settings/billing?yookassa=return'
  );
}

export async function createYooKassaPayment(input: {
  readonly amountValue: string;
  readonly returnUrl: string;
  readonly description: string;
  readonly metadata: Record<string, string>;
  readonly onResponse?: (status: number) => void;
  readonly idempotenceKey: string;
}): Promise<YooKassaPayment> {
  if (Deno.env.get('YOOKASSA_SMOKE_STUB')?.trim() === '1') {
    const orgId = input.metadata.org_id?.trim() ?? '';
    const planId = input.metadata.plan_id?.trim() ?? '';
    const nonce = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    const paymentId = input.metadata.order_id
      ? ['smoke', 'order', orgId, planId, input.metadata.order_id, input.metadata.user_id,
         input.amountValue.replace('.', ''), nonce].join('.')
      : `smoke.plan.${orgId}.${planId}.${nonce}`;
    return {
      id: paymentId,
      status: 'pending',
      paid: false,
      test: true,
      amount: { value: input.amountValue, currency: 'RUB' },
      metadata: input.metadata,
      description: input.description.slice(0, 128),
      confirmation: {
        type: 'redirect',
        confirmation_url: `https://yookassa.local/smoke/${encodeURIComponent(paymentId)}`,
      },
    };
  }

  const { shopId, secret } = platformCredentials();
  const payload = {
    amount: { value: input.amountValue, currency: 'RUB' },
    capture: true,
    confirmation: {
      type: 'redirect',
      return_url: input.returnUrl,
    },
    description: input.description.slice(0, 128),
    metadata: input.metadata,
  };
  const res = await fetch(`${API_BASE}/payments`, {
    method: 'POST',
    headers: {
      Authorization: basicAuthHeader(shopId, secret),
      'Content-Type': 'application/json',
      'Idempotence-Key': input.idempotenceKey.slice(0, 64),
    },
    body: JSON.stringify(payload),
  });

  input.onResponse?.(res.status);
  const body = (await res.json()) as YooKassaPayment & {
    description?: string;
  };
  if (!res.ok) {
    throw new Error(
      body.description || `YooKassa create payment failed (${res.status})`,
    );
  }
  return body;
}

export async function getYooKassaRefund(
  refundId: string, onResponse?: (status: number) => void,
): Promise<{ id: string; payment_id: string; status: string; amount: YooKassaPayment['amount'] }> {
  if (Deno.env.get('YOOKASSA_SMOKE_STUB')?.trim() === '1') {
    throw new Error('Refund verification requires a provider or isolated transport');
  }
  const { shopId, secret } = platformCredentials();
  const response = await fetch(`${API_BASE}/refunds/${encodeURIComponent(refundId)}`, {
    method: 'GET', headers: { Authorization: basicAuthHeader(shopId, secret) },
  });
  onResponse?.(response.status);
  if (!response.ok) throw new Error('Refund verification failed');
  const refund = await response.json();
  if (refund.id !== refundId || refund.status !== 'succeeded' ||
      typeof refund.payment_id !== 'string' || !refund.payment_id.trim()) {
    throw new Error('Unexpected refund');
  }
  return refund;
}

function smokeStubPayment(paymentId: string): YooKassaPayment | null {
  if (Deno.env.get('YOOKASSA_SMOKE_STUB')?.trim() !== '1') {
    return null;
  }
  if (!paymentId.startsWith('smoke.')) {
    return null;
  }

  const parts = paymentId.split('.');
  const kind = parts[1] ?? '';

  if (kind === 'pending') {
    const orgId = parts[2] ?? '';
    return {
      id: paymentId,
      status: 'pending',
      paid: false,
      test: true,
      amount: { value: '2490.00', currency: 'RUB' },
      metadata: {
        org_id: orgId,
        purpose: YOOKASSA_PURPOSE_PLAN,
        plan_id: 'pro',
      },
      description: 'YooKassa smoke pending',
    };
  }

  if (kind === 'order') {
    const [, , org_id, plan_id, order_id, user_id, minor] = parts;
    return {
      id: paymentId, status: 'succeeded', paid: true, test: true,
      amount: { value: (Number(minor) / 100).toFixed(2), currency: 'RUB' },
      metadata: { org_id, plan_id, order_id, user_id, purpose: YOOKASSA_PURPOSE_PLAN },
    };
  }
  if (kind === 'plan') {
    const orgId = parts[2] ?? '';
    const planId = parts[3] ?? '';
    if (!isPaidPlanId(planId)) {
      throw new Error(`smoke stub: invalid plan_id ${planId}`);
    }
    return {
      id: paymentId,
      status: 'succeeded',
      paid: true,
      test: true,
      amount: {
        value: formatRubAmount(PLAN_PRICE_RUB[planId]),
        currency: 'RUB',
      },
      metadata: {
        org_id: orgId,
        purpose: YOOKASSA_PURPOSE_PLAN,
        plan_id: planId,
      },
      description: `YooKassa smoke plan ${planId}`,
    };
  }

  throw new Error(`smoke stub: unknown payment id ${paymentId}`);
}

// Validate the lookup itself before attributing a status or a trace to this payment.
export function checkPaymentResponse(paymentId: string, data: YooKassaPayment): void {
  if (!paymentId || data?.id !== paymentId || typeof data.paid !== 'boolean' ||
      !['pending', 'waiting_for_capture', 'succeeded', 'canceled'].includes(data.status) ||
      (data.status === 'succeeded' && !data.paid)) {
    throw new Error('Unexpected payment response');
  }
  rubMinor(data.amount);
}

export async function getYooKassaPayment(
  paymentId: string,
  onResponse?: (status: number) => void,
): Promise<YooKassaPayment> {
  const stub = smokeStubPayment(paymentId);
  if (stub) {
    checkPaymentResponse(paymentId, stub);
    return stub;
  }

  const { shopId, secret } = platformCredentials();
  const res = await fetch(
    `${API_BASE}/payments/${encodeURIComponent(paymentId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: basicAuthHeader(shopId, secret),
      },
    },
  );
  onResponse?.(res.status);
  const body = (await res.json()) as YooKassaPayment & {
    description?: string;
  };
  if (!res.ok) {
    throw new Error(
      body.description || `YooKassa get payment failed (${res.status})`,
    );
  }
  checkPaymentResponse(paymentId, body);
  return body;
}
