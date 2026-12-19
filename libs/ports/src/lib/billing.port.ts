import type { Observable } from 'rxjs';

import type {
  AddPaymentMethodInput,
  BillingPlan,
  BillingSummary,
  CheckoutSession,
  InvoiceListPage,
  PaymentMethod,
  PortalSession,
} from './models/billing.model';
import type { PortResult } from './models/common.model';
import type { OrganizationId } from './models/org.model';

export type { BillingProviderId } from './billing-provider.model';

/**
 * Billing UI contract. Mock or ЮKassa (`custom`). No payment SDK in the UI.
 */
export interface BillingPort {
  /** Optional hot stream for shell; prefer rxResource per organizationId in features. */
  readonly summary$: Observable<BillingSummary | null>;

  getSummary(
    organizationId: OrganizationId,
    abortSignal?: AbortSignal,
  ): Promise<PortResult<BillingSummary>>;

  listInvoices(
    organizationId: OrganizationId,
    cursor?: string,
    abortSignal?: AbortSignal,
  ): Promise<PortResult<InvoiceListPage>>;

  listAvailablePlans(
    abortSignal?: AbortSignal,
  ): Promise<PortResult<readonly BillingPlan[]>>;

  createCheckoutSession(
    organizationId: OrganizationId,
    planId: string,
    seats: number,
  ): Promise<PortResult<CheckoutSession>>;

  /** After hosted/embedded checkout completes (mock: simulated; v1.0: polls backend). */
  confirmCheckout(
    organizationId: OrganizationId,
  ): Promise<PortResult<BillingSummary>>;

  /** Immediate plan change (mock). ЮKassa uses hosted checkout, not this. */
  changePlan(
    organizationId: OrganizationId,
    planId: string,
  ): Promise<PortResult<BillingSummary>>;

  createPortalSession(
    organizationId: OrganizationId,
    returnUrl: string,
  ): Promise<PortResult<PortalSession>>;

  listPaymentMethods(
    organizationId: OrganizationId,
    abortSignal?: AbortSignal,
  ): Promise<PortResult<readonly PaymentMethod[]>>;

  /** Mock: test card in memory. ЮKassa collects the card on the bank page. */
  addPaymentMethod(
    organizationId: OrganizationId,
    input: AddPaymentMethodInput,
  ): Promise<PortResult<PaymentMethod>>;

  setDefaultPaymentMethod(
    organizationId: OrganizationId,
    paymentMethodId: string,
  ): Promise<PortResult<PaymentMethod>>;

  removePaymentMethod(
    organizationId: OrganizationId,
    paymentMethodId: string,
  ): Promise<PortResult<void>>;

  cancelSubscription(
    organizationId: OrganizationId,
    reason: string,
  ): Promise<PortResult<void>>;

  /** Team per-seat: mock/CI bump of Postgres seats_limit. ЮKassa does not sync seats this way. */
  syncSubscriptionSeats(
    organizationId: OrganizationId,
    seatQuantity?: number,
  ): Promise<PortResult<BillingSummary>>;
}
