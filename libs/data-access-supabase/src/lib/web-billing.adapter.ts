import { DEFAULT_BILLING_PLANS } from '@gorecore/ports';
import type { VersionedBillingPort } from '@gorecore/ports';
import { checkoutBillableSeatCount, effectiveTeamSeatsLimitFromSnapshot, isPerSeatBillingPlan, portOk, resolveCurrentPlanId, TEAM_PLAN_MAX_SEATS, type AddPaymentMethodInput, type BillingPort, type BillingPlan, type BillingSummary, type CheckoutSession, type Invoice, type InvoiceListPage, type InvoiceStatus, type OrganizationId, type PaymentMethod, type PortalSession, type PortResult, type SubscriptionStatus } from '@gorecore/ports';
import { BehaviorSubject, type Observable } from 'rxjs';

import { resolveBillingProvider, type SupabaseConfig } from './supabase-config';
import { SupabaseClientService } from './supabase-client.service';
import { supabaseErr } from './supabase-port-error';
import { supabaseErrFromRpc } from './supabase-rpc-error';

const BILLING_RETURN_PATH = '/workspace/settings/billing';
const YOOKASSA_PAYMENT_STORAGE_KEY = 'gorecore-yookassa-payment-id';

interface BillingSnapshotRpc {
  plan_id: string;
  seats_limit: number;
  seats_used: number;
  subscription_status?: string;
  current_period_end?: string | null;
  cancel_at_period_end?: boolean;
  billing_provider?: string;
  has_billing_customer?: boolean;
  emails_used_month?: number;
  emails_used_today?: number;
  emails_monthly_limit?: number | null;
  emails_daily_limit?: number | null;
}

const PLAN_NAMES: Readonly<Record<string, string>> = {
  free: 'Free',
  pro: 'Pro',
  team: 'Team',
};

export class WebBillingAdapter implements BillingPort {
  readonly versions?: VersionedBillingPort;
  private readonly summaries = new BehaviorSubject<BillingSummary | null>(null);
  readonly summary$: Observable<BillingSummary | null> = this.summaries.asObservable();
  private request = 0;
  // Object identity also distinguishes leaving and re-entering the same workspace.
  private summaryScope?: { id: OrganizationId };

  constructor(
    private readonly simulator: (BillingPort & {
      applyMockUpgrade(id: OrganizationId, planId: string): void;
    }) | null,
    private readonly supabase: SupabaseClientService,
    private readonly config: SupabaseConfig,
  ) {
    if (!this.isYooKassaEnabled() && !simulator) throw new Error('Missing billing simulator');
    if (this.isYooKassaEnabled()) {
      this.versions = {
        list: async () => {
          const client = this.supabase.getClient();
          if (!client) return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
          const { data, error } = await client.rpc('list_plan_versions');
          if (error || (data !== null && !Array.isArray(data))) {
            return supabaseErr('UNAVAILABLE', 'billingCatalogUnavailable');
          }
          return portOk(data);
        },
        checkout: (org, plan, revision) => this.createYooKassaPlanCheckout(org, plan, revision),
        setCancellation: (org, stop) => this.setCancellation(org, stop),
        access: async (feature, org) => {
          const client = this.supabase.getClient();
          if (!client) return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
          const { data, error } = await client.rpc('get_plan_access', {
            p_feature: feature, p_org: org ?? null,
          });
          if (error || !data || typeof data.allowed !== 'boolean' || data.feature !== feature ||
              data.organization_id !== (org ?? null) || data.scope !== (org == null ? 'personal' : 'workspace')) {
            return supabaseErr('UNAVAILABLE', 'billingAccessUnavailable');
          }
          return portOk(data);
        },
      };
    }
  }

  private get mock() {
    if (!this.simulator || this.isYooKassaEnabled()) throw new Error('Billing simulator unavailable');
    return this.simulator;
  }

  clearSummary(): void {
    this.summaryScope = undefined;
    this.request++;
    this.summaries.next(null);
  }

  async getSummary(
    organizationId: OrganizationId,
    abortSignal?: AbortSignal,
  ): Promise<PortResult<BillingSummary>> {
    if (this.summaryScope?.id !== organizationId) {
      this.clearSummary();
      this.summaryScope = { id: organizationId };
    }
    const sequence = ++this.request;
    const snapshot = await this.fetchSnapshot(organizationId);
    if (!snapshot.ok) {
      if (sequence === this.request) this.summaries.next(null);
      return snapshot;
    }
    const row = snapshot.data;
    const base = this.isYooKassaEnabled()
      ? portOk<BillingSummary>({
          organizationId, planId: null, planName: row.plan_id,
          status: 'none', currentPeriodEnd: null, trialEnd: null, cancelAtPeriodEnd: false,
          seatsUsed: row.seats_used, seatsLimit: row.seats_limit,
          meters: row.emails_used_month == null ? [] : [{
            metricId: 'emails_sent', name: 'Отправленные письма', unit: 'emails',
            consumed: row.emails_used_month, limit: row.emails_monthly_limit ?? null,
            available: true,
          }],
        })
      : await this.mock.getSummary(organizationId, abortSignal);
    if (!base.ok) return base;
    const summary = this.mergeSnapshot(base.data, row);
    if (sequence === this.request && !abortSignal?.aborted) this.summaries.next(summary);
    return portOk(summary);
  }

  async listInvoices(
    organizationId: OrganizationId,
    cursor?: string,
    abortSignal?: AbortSignal,
  ): Promise<PortResult<InvoiceListPage>> {
    if (resolveBillingProvider(this.config) === 'mock') {
      return this.mock.listInvoices(organizationId, cursor, abortSignal);
    }

    void abortSignal;
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    const { data, error } = await client.functions.invoke(
      'billing-list-invoices',
      {
        body: {
          organization_id: organizationId,
          cursor: cursor ?? undefined,
        },
      },
    );

    if (error) {
      return supabaseErr('UNAVAILABLE', 'billingInvoicesUnavailable');
    }

    const payload = data as {
      items?: unknown[];
      nextCursor?: string | null;
      error?: string;
    } | null;

    if (payload?.error) {
      if (payload.error.includes('no billing customer')) {
        return portOk({ items: [], nextCursor: null });
      }
      return supabaseErr('UNAVAILABLE', 'billingInvoicesUnavailable');
    }

    return portOk(this.mapInvoiceListPage(payload));
  }

  listAvailablePlans(
    abortSignal?: AbortSignal,
  ): Promise<PortResult<readonly BillingPlan[]>> {
    return this.isYooKassaEnabled()
      ? Promise.resolve(portOk(DEFAULT_BILLING_PLANS))
      : this.mock.listAvailablePlans(abortSignal);
  }

  async createCheckoutSession(
    organizationId: OrganizationId,
    planId: string,
    seats: number,
  ): Promise<PortResult<CheckoutSession>> {
    if (this.isYooKassaEnabled()) {
      return this.createYooKassaPlanCheckout(organizationId, planId);
    }

    return this.mock.createCheckoutSession(organizationId, planId, seats);
  }

  async confirmCheckout(
    organizationId: OrganizationId,
  ): Promise<PortResult<BillingSummary>> {
    if (this.isYooKassaEnabled()) {
      return this.confirmYooKassaCheckout(organizationId);
    }

    const result = await this.mock.confirmCheckout(organizationId);
    if (!result.ok) {
      return result;
    }
    const planId = result.data.planId ?? 'free';
    const syncError = await this.syncPlanToPostgres(
      organizationId,
      planId,
      this.seatsLimitForPlanSync(result.data),
    );
    if (syncError) {
      return syncError;
    }
    return this.getSummary(organizationId);
  }

  async changePlan(
    organizationId: OrganizationId,
    planId: string,
  ): Promise<PortResult<BillingSummary>> {
    if (this.isYooKassaEnabled()) {
      return supabaseErr('VALIDATION', 'billingUseCheckout');
    }

    const result = await this.mock.changePlan(organizationId, planId);
    if (!result.ok) {
      return result;
    }
    const syncError = await this.syncPlanToPostgres(
      organizationId,
      planId,
      this.seatsLimitForPlanSync(result.data),
    );
    if (syncError) {
      return syncError;
    }
    return this.getSummary(organizationId);
  }

  async createPortalSession(
    organizationId: OrganizationId,
    returnUrl: string,
  ): Promise<PortResult<PortalSession>> {
    if (this.isYooKassaEnabled()) {
      return supabaseErr('VALIDATION', 'billingPortalNotSupported');
    }

    return this.mock.createPortalSession(organizationId, returnUrl);
  }

  listPaymentMethods(
    organizationId: OrganizationId,
    abortSignal?: AbortSignal,
  ): Promise<PortResult<readonly PaymentMethod[]>> {
    if (this.isYooKassaEnabled()) {
      return Promise.resolve(portOk([]));
    }
    return this.mock.listPaymentMethods(organizationId, abortSignal);
  }

  addPaymentMethod(
    organizationId: OrganizationId,
    input: AddPaymentMethodInput,
  ): Promise<PortResult<PaymentMethod>> {
    if (this.isYooKassaEnabled()) {
      return Promise.resolve(
        supabaseErr('VALIDATION', 'billingPortalNotSupported'),
      );
    }
    return this.mock.addPaymentMethod(organizationId, input);
  }

  setDefaultPaymentMethod(
    organizationId: OrganizationId,
    paymentMethodId: string,
  ): Promise<PortResult<PaymentMethod>> {
    if (this.isYooKassaEnabled()) {
      return Promise.resolve(
        supabaseErr('VALIDATION', 'billingPortalNotSupported'),
      );
    }
    return this.mock.setDefaultPaymentMethod(organizationId, paymentMethodId);
  }

  removePaymentMethod(
    organizationId: OrganizationId,
    paymentMethodId: string,
  ): Promise<PortResult<void>> {
    if (this.isYooKassaEnabled()) {
      return Promise.resolve(
        supabaseErr('VALIDATION', 'billingPortalNotSupported'),
      );
    }
    return this.mock.removePaymentMethod(organizationId, paymentMethodId);
  }

  async cancelSubscription(
    organizationId: OrganizationId,
    reason: string,
  ): Promise<PortResult<void>> {
    if (this.isYooKassaEnabled()) {
      return this.setCancellation(organizationId, true);
    }

    return this.mock.cancelSubscription(organizationId, reason);
  }

  private async setCancellation(org: OrganizationId, stop: boolean): Promise<PortResult<void>> {
    const client = this.supabase.getClient();
    if (!client) return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    const { data, error } = await client.rpc('set_plan_cancellation', { p_org: org, p_cancel: stop });
    if (error || data?.organization_id !== org || data?.cancel_at_period_end !== stop ||
        typeof data?.period_end !== 'string' || !Number.isFinite(Date.parse(data.period_end))) {
      return supabaseErr('UNAVAILABLE', 'billingCancellationUnavailable');
    }
    if (this.summaries.value?.organizationId === org) this.clearSummary();
    return portOk(undefined);
  }

  async syncSubscriptionSeats(
    organizationId: OrganizationId,
    seatQuantity?: number,
  ): Promise<PortResult<BillingSummary>> {
    if (this.isYooKassaEnabled()) {
      return supabaseErr('VALIDATION', 'billingSeatSyncNotSupported');
    }

    const aligned = await this.ensureMockBillingAligned(organizationId);
    if (!aligned.ok) {
      return aligned;
    }
    const planId = resolveCurrentPlanId(aligned.data);
    if (!isPerSeatBillingPlan(planId)) {
      return supabaseErr('VALIDATION', 'billingNotPerSeatPlan');
    }

    const result = await this.mock.syncSubscriptionSeats(
      organizationId,
      seatQuantity,
    );
    if (!result.ok) {
      return result;
    }
    const syncError = await this.syncPlanToPostgres(
      organizationId,
      planId,
      result.data.seatsLimit ?? undefined,
    );
    if (syncError) {
      return syncError;
    }
    return this.getSummary(organizationId);
  }

  private isYooKassaEnabled(): boolean {
    return resolveBillingProvider(this.config) === 'custom';
  }

  private async createYooKassaPlanCheckout(
    organizationId: OrganizationId,
    planId: string,
    revision?: number,
  ): Promise<PortResult<CheckoutSession>> {
    if (planId === 'free' && revision === undefined) {
      return supabaseErr('VALIDATION', 'billingDowngradeOnly');
    }

    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    const returnUrl = `${this.billingReturnUrl()}?yookassa=return`;
    const { data, error } = await client.functions.invoke(
      'billing-yookassa-checkout',
      {
        body: {
          organization_id: organizationId,
          kind: 'plan',
          plan_id: planId,
            ...(revision === undefined ? {} : { revision }),
          return_url: returnUrl,
        },
      },
    );

    if (error) {
      if (error.context?.status === 409) {
        const conflict = await error.context.json().catch(() => null);
        if (conflict?.outcome === 'needs_review') return supabaseErr('VALIDATION', 'billingReviewRequired');
      }
      return supabaseErr('UNAVAILABLE', error.message);
    }

    const payload = data as {
      url?: string;
      confirmation_url?: string;
      payment_id?: string;
      operation_id?: string;
      error?: string;
    } | null;

    if (payload?.error) {
      return supabaseErr('UNAVAILABLE', payload.error);
    }

    const url = payload?.confirmation_url ?? payload?.url;
    const paymentId = payload?.payment_id?.trim() ?? '';
    if (!url || !paymentId) {
      return supabaseErr('UNAVAILABLE', 'checkoutMissingUrl');
    }

    try {
      sessionStorage.setItem(YOOKASSA_PAYMENT_STORAGE_KEY, paymentId);
    } catch {
      // sessionStorage may be unavailable
    }

    const operationId = payload?.operation_id;
    return portOk({ url, paymentId, ...(operationId ? { operationId } : {}) });
  }

  private async confirmYooKassaCheckout(
    organizationId: OrganizationId,
  ): Promise<PortResult<BillingSummary>> {
    let paymentId = '';
    try {
      paymentId = sessionStorage.getItem(YOOKASSA_PAYMENT_STORAGE_KEY) ?? '';
    } catch {
      paymentId = '';
    }

    if (!paymentId) return supabaseErr('NOT_FOUND', 'billingReferenceMissing');

    const scope = this.summaryScope ??= { id: organizationId };
    const isCurrent = () => this.summaryScope === scope && scope.id === organizationId
      && sessionStorage.getItem(YOOKASSA_PAYMENT_STORAGE_KEY) === paymentId;
    let fulfilled = false;
    try {
      const state = await this.pollYooKassaPayment(organizationId, paymentId);
      if (!isCurrent()) return supabaseErr('CONFLICT', 'billingUnconfirmed');
      if (state === 'pending') return supabaseErr('UNAVAILABLE', 'billingPending');
      if (state === 'unknown') return supabaseErr('UNAVAILABLE', 'billingUnconfirmed');
      if (state === 'canceled' || state === 'needs_review') {
        sessionStorage.removeItem(YOOKASSA_PAYMENT_STORAGE_KEY);
        return supabaseErr('VALIDATION', state === 'canceled' ? 'billingCanceled' : 'billingReviewRequired');
      }

      // Keep the receipt until both confirmation and the workspace refresh succeed.
      fulfilled = true;
      const result = await this.getSummary(organizationId);
      if (!isCurrent()) return supabaseErr('CONFLICT', 'billingUnconfirmed');
      if (!result.ok) return supabaseErr('UNAVAILABLE', 'billingRefreshFailed');
      sessionStorage.removeItem(YOOKASSA_PAYMENT_STORAGE_KEY);
      return result;
    } catch {
      return supabaseErr('UNAVAILABLE', fulfilled ? 'billingRefreshFailed' : 'billingUnconfirmed');
    }
  }

  private async pollYooKassaPayment(
    organizationId: OrganizationId,
    paymentId: string,
  ): Promise<'fulfilled' | 'canceled' | 'pending' | 'needs_review' | 'unknown'> {
    const client = this.supabase.getClient();
    if (!client) return 'unknown';

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const { data, error } = await client.functions.invoke(
        'billing-yookassa-payment-status',
        {
          body: {
            organization_id: organizationId,
            payment_id: paymentId,
          },
        },
      );
      if (error || data?.payment_id !== paymentId) return 'unknown';
      if (data.outcome === 'needs_review') return 'needs_review';
      if (data.outcome === 'fulfilled') {
        return data.status === 'succeeded' && data.paid === true && data.fulfilled === true
          ? 'fulfilled' : 'unknown';
      }
      if (data.outcome === 'canceled') {
        return data.status === 'canceled' && data.paid === false && data.fulfilled === false
          ? 'canceled' : 'unknown';
      }
      if (data.outcome !== 'pending') return 'unknown';
      if (attempt < 7) await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }

    return 'pending';
  }

  private billingReturnUrl(): string {
    if (typeof globalThis.location === 'undefined') {
      return BILLING_RETURN_PATH;
    }
    return `${globalThis.location.origin}${BILLING_RETURN_PATH}`;
  }

  private async fetchSnapshot(
    organizationId: OrganizationId,
  ): Promise<PortResult<BillingSnapshotRpc>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const { data, error } = await client.rpc('get_organization_billing_snapshot', {
      p_organization_id: organizationId,
    });
    if (error) {
      return supabaseErrFromRpc(error);
    }
    if (!data || typeof data.plan_id !== 'string' || typeof data.seats_used !== 'number') {
      return supabaseErr('UNAVAILABLE', 'invalidBillingSnapshot');
    }
    return portOk(data as BillingSnapshotRpc);
  }

  private mergeSnapshot(
    summary: BillingSummary,
    snapshot: BillingSnapshotRpc,
  ): BillingSummary {
    const planId = snapshot.plan_id === 'free' ? null : snapshot.plan_id;
    const status = this.mapSubscriptionStatus(snapshot.subscription_status);
    const meters = summary.meters.map((meter) => {
      if (meter.metricId === 'emails_sent') {
        return {
          ...meter,
          consumed: snapshot.emails_used_month ?? meter.consumed,
          limit: snapshot.emails_monthly_limit ?? meter.limit,
          dailyLimit: snapshot.emails_daily_limit ?? meter.dailyLimit,
          dailyConsumed: snapshot.emails_used_today ?? meter.dailyConsumed,
        };
      }
      return meter;
    });

    return {
      ...summary,
      planId,
      planName: PLAN_NAMES[snapshot.plan_id] ?? summary.planName,
      seatsLimit: effectiveTeamSeatsLimitFromSnapshot(
        snapshot.plan_id,
        snapshot.seats_used,
        snapshot.seats_limit,
      ),
      seatsUsed: snapshot.seats_used,
      status,
      currentPeriodEnd:
        snapshot.current_period_end ?? summary.currentPeriodEnd,
      cancelAtPeriodEnd: snapshot.cancel_at_period_end ?? summary.cancelAtPeriodEnd,
      meters,
    };
  }

  private mapInvoiceListPage(payload: {
    items?: unknown[];
    nextCursor?: string | null;
  } | null): InvoiceListPage {
    const items = (payload?.items ?? []).map((raw) =>
      this.mapInvoiceDto(raw),
    );
    return {
      items,
      nextCursor: payload?.nextCursor ?? null,
    };
  }

  private mapInvoiceDto(raw: unknown): Invoice {
    const row = raw as {
      id: string;
      number: string;
      amountDue: number;
      amountPaid: number;
      currency: string;
      status: string;
      created: string;
      hostedInvoiceUrl: string;
      invoicePdf: string;
    };

    const status = this.mapInvoiceStatus(row.status);

    return {
      id: row.id,
      number: row.number,
      amountDue: row.amountDue,
      amountPaid: row.amountPaid,
      currency: row.currency,
      status,
      created: row.created,
      hostedInvoiceUrl: row.hostedInvoiceUrl,
      invoicePdf: row.invoicePdf || row.hostedInvoiceUrl,
    };
  }

  private mapInvoiceStatus(status: string): InvoiceStatus {
    switch (status) {
      case 'draft':
      case 'open':
      case 'paid':
      case 'uncollectible':
      case 'void':
        return status;
      default:
        return 'open';
    }
  }

  private mapSubscriptionStatus(
    status: string | undefined,
  ): SubscriptionStatus {
    switch (status) {
      case 'active':
      case 'trialing':
      case 'past_due':
      case 'canceled':
      case 'unpaid':
      case 'incomplete':
      case 'paused':
      case 'none':
        return status;
      default:
        return 'none';
    }
  }

  /** Keep in-memory mock plan in sync with Postgres-backed billing snapshot. */
  private async ensureMockBillingAligned(
    organizationId: OrganizationId,
  ): Promise<PortResult<BillingSummary>> {
    const merged = await this.getSummary(organizationId);
    if (!merged.ok) {
      return merged;
    }
    const tier = resolveCurrentPlanId(merged.data);
    if (tier !== 'free') {
      this.mock.applyMockUpgrade(organizationId, tier);
    }
    return merged;
  }

  private seatsLimitForPlanSync(summary: BillingSummary): number | undefined {
    const planId = summary.planId ?? 'free';
    if (!isPerSeatBillingPlan(planId)) {
      return undefined;
    }
    return (
      summary.seatsLimit ??
      checkoutBillableSeatCount(planId, summary.seatsUsed, TEAM_PLAN_MAX_SEATS)
    );
  }

  private async syncPlanToPostgres(
    organizationId: OrganizationId,
    planId: string | null,
    seatsLimit?: number,
  ): Promise<PortResult<BillingSummary> | null> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }
    const tier = planId && planId !== 'free' ? planId : 'free';
    // Mock/CI only: Edge Function asserts org admin and rejects when
    // BILLING_PROVIDER is custom. update_organization_plan is
    // service_role-only (see 0000_core.sql: update_organization_plan).
    const { error } = await client.functions.invoke('billing-sync-mock-plan', {
      body: {
        organization_id: organizationId,
        plan_id: tier,
        seats_limit: seatsLimit ?? null,
      },
    });
    if (error) {
      return supabaseErr('UNAVAILABLE', error.message);
    }
    return null;
  }
}
