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

/** Flat price in minor currency units, with an exact number of paid hours. */
export interface PlanVersion {
  readonly plan_key: string;
  readonly revision: number;
  readonly title: string;
  readonly amount_minor: number;
  readonly currency: string;
  readonly period_hours: number;
  readonly seats: number;
  readonly personal: Readonly<Record<string, number>>;
  readonly workspace: Readonly<Record<string, number>>;
}

export interface PlanAccess {
  readonly user_id: string;
  readonly organization_id: OrganizationId | null;
  readonly scope: 'personal' | 'workspace';
  readonly feature: string;
  readonly allowed: boolean;
  readonly limit: number;
  readonly expires_at: string | null;
  readonly plan_key: string | null;
  readonly revision: number | null;
}

export interface VersionedBillingPort {
  /** null for legacy installations, [] when all sales are closed. */
  list(): Promise<PortResult<readonly PlanVersion[] | null>>;
  checkout(organization: OrganizationId, plan: string, revision: number): Promise<PortResult<CheckoutSession>>;
  access(feature: string, organization?: OrganizationId): Promise<PortResult<PlanAccess>>;
  /** Stop or resume eligibility for manual renewal without shortening paid time. */
  setCancellation?(organization: OrganizationId, stop: boolean): Promise<PortResult<void>>;
}

/**
 * Billing UI contract. Mock or ЮKassa (`custom`). No payment SDK in the UI.
 */
export interface BillingPort {
  readonly versions?: VersionedBillingPort;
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

  /** Confirm the current checkout. A return URL or existing plan alone cannot confirm payment. */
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
