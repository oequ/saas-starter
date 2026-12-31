import { type InboxPort, type InboxItem, type EmailListQuery, type EmailsPort, emailPeriodCutoffIso, type OutboundEmail, type OrganizationId, portOk, type PortResult, resolveCurrentPlanId, type SimulateOutboundEmailRecord, type SimulateOutboundEmailsInput, type SimulateOutboundEmailsResult } from '@gorecore/ports';

import { MockApiKeysAdapter } from './mock-api-keys.adapter';
import { MockAuthAdapter } from './mock-auth.adapter';
import { MockBillingAdapter } from './mock-billing.adapter';
import { mockErr, mockErrFrom } from './mock-port-error';
import {
  billableOutboundCount,
  countBillableEmailsToday,
  emailQuotaForPlan,
} from './email-usage-stats';
import {
  mockOutboundEmailsForOrg,
  MOCK_OUTBOUND_EMAILS_BY_ORG,
} from './data/mock-emails-data';

const DEMO_EMAILS_SNAPSHOT_KEY = 'gorecore-demo-emails-snapshot';

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

function readSnapshot(): Record<string, readonly OutboundEmail[]> | null {
  if (typeof sessionStorage === 'undefined') {
    return null;
  }
  const raw = sessionStorage.getItem(DEMO_EMAILS_SNAPSHOT_KEY);
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as Record<string, readonly OutboundEmail[]>;
  } catch {
    return null;
  }
}

function writeSnapshot(record: Record<string, readonly OutboundEmail[]>): void {
  if (typeof sessionStorage === 'undefined') {
    return;
  }
  sessionStorage.setItem(DEMO_EMAILS_SNAPSHOT_KEY, JSON.stringify(record));
}

function matchesQuery(email: OutboundEmail, query?: EmailListQuery): boolean {
  if (!query) {
    return true;
  }
  if (query.status && query.status !== 'all' && email.status !== query.status) {
    return false;
  }
  if (query.apiKeyId && query.apiKeyId !== 'all') {
    if (email.apiKeyId !== query.apiKeyId) {
      return false;
    }
  }
  if (query.period) {
    const cutoff = emailPeriodCutoffIso(query.period);
    if (email.sentAt < cutoff) {
      return false;
    }
  }
  const search = query.search?.trim().toLowerCase();
  if (search) {
    const haystack = `${email.to} ${email.subject}`.toLowerCase();
    if (!haystack.includes(search)) {
      return false;
    }
  }
  return true;
}

export class MockEmailsAdapter implements EmailsPort {
  private readonly feeds = new Map<string, { items: InboxItem[]; email: boolean }>();

  private async feed(org: string) {
    const actor = await this.authAdapter.getVerifiedUser();
    const key = org + ':' + (actor.ok ? actor.data?.id : 'guest');
    let feed = this.feeds.get(key);
    if (!feed) {
      const ago = (hours: number) => new Date(Date.now() - hours * 3600000).toISOString();
      feed = { email: true, items: [
        { id: 'renewal', kind: 'renewal_failed', createdAt: ago(1), read: false, actionRequired: true },
        { id: 'payment', kind: 'payment_confirmed', createdAt: ago(720), read: false, actionRequired: false },
        { id: 'previous', kind: 'payment_confirmed', createdAt: ago(1440), read: true, actionRequired: false },
      ] };
      this.feeds.set(key, feed);
    }
    return feed;
  }

  readonly inbox: InboxPort = {
    list: async (org, filter) => {
      const feed = (await this.feed(org));
      return portOk({
        items: feed.items.filter(n => filter === 'all' || (filter === 'unread' ? !n.read : n.actionRequired)),
        actions: feed.items.filter(n => n.actionRequired).length, emailEnabled: feed.email, more: false,
      });
    },
    mark: async (org, id, read) => {
      const feed = (await this.feed(org));
      feed.items = feed.items.map(n => !id || n.id === id ? { ...n, read } : n);
      return portOk(undefined);
    },
    email: async (org, enabled) => {
      (await this.feed(org)).email = enabled;
      return portOk(undefined);
    },
  };

  private readonly store = new Map<string, OutboundEmail[]>(
    Object.entries(MOCK_OUTBOUND_EMAILS_BY_ORG).map(([orgId, emails]) => [
      orgId,
      emails.map((email) => ({ ...email })),
    ]),
  );

  constructor(
    private readonly authAdapter: MockAuthAdapter,
    private readonly billingAdapter: MockBillingAdapter,
    private readonly apiKeysAdapter: MockApiKeysAdapter,
  ) {
    this.billingAdapter.bindEmailsAdapter(this);
    const snapshot = readSnapshot();
    if (snapshot) {
      for (const [orgId, emails] of Object.entries(snapshot)) {
        this.store.set(orgId, emails.map((email) => ({ ...email })));
      }
    }
    this.syncAllOrgMeters();
  }

  /** Source of truth for metrics and billing `emails_sent` usage. */
  outboundSnapshot(organizationId: OrganizationId): readonly OutboundEmail[] {
    return this.getEmails(organizationId).map((email) => ({ ...email }));
  }

  resetMockState(): void {
    this.store.clear();
    for (const orgId of Object.keys(MOCK_OUTBOUND_EMAILS_BY_ORG)) {
      this.store.set(orgId, mockOutboundEmailsForOrg(orgId).map((e) => ({ ...e })));
    }
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(DEMO_EMAILS_SNAPSHOT_KEY);
    }
    this.syncAllOrgMeters();
  }

  async listOutbound(
    organizationId: OrganizationId,
    query?: EmailListQuery,
    abortSignal?: AbortSignal,
  ): Promise<PortResult<readonly OutboundEmail[]>> {
    await delay(200, abortSignal);
    const session = await this.authAdapter.getClaims();
    if (!session.ok || !session.data) {
      return mockErr('UNAUTHENTICATED', 'notSignedIn');
    }

    const emails = this.getEmails(organizationId)
      .filter((email) => matchesQuery(email, query))
      .sort((a, b) => b.sentAt.localeCompare(a.sentAt));

    return portOk(emails);
  }

  async simulateOutbound(
    organizationId: OrganizationId,
    input?: SimulateOutboundEmailsInput,
  ): Promise<PortResult<SimulateOutboundEmailsResult>> {
    await delay(input?.records?.length ? 80 : 500);
    const session = await this.authAdapter.getClaims();
    if (!session.ok || !session.data) {
      return mockErr('UNAUTHENTICATED', 'notSignedIn');
    }

    const billing = await this.billingAdapter.getSummary(organizationId);
    if (!billing.ok) {
      return mockErrFrom(billing.error);
    }

    const meter = billing.data.meters.find((m) => m.metricId === 'emails_sent');
    const emails = this.getEmails(organizationId);
    const monthlyCount = billableOutboundCount(emails);
    const todayCount = countBillableEmailsToday(emails);
    const planId = resolveCurrentPlanId(billing.data);
    const quota = emailQuotaForPlan(planId);
    const monthlyLimit = meter?.limit ?? quota.monthlyLimit;
    const dailyLimit = meter?.dailyLimit ?? quota.dailyLimit;

    const keys = await this.apiKeysAdapter.listKeys(organizationId);
    const apiKey = keys.ok && keys.data.length > 0 ? keys.data[0] : null;

    const defaultSubject =
      input?.subject?.trim() || 'Welcome вЂ” your account is ready';
    const defaultTo = input?.to?.trim() || 'customer@example.com';

    const requestedRecords = input?.records;
    const requestedCount = requestedRecords?.length
      ? requestedRecords.length
      : Math.min(Math.max(input?.count ?? 8, 1), 50);

    const { allowedRecords, capped } = this.capRecordsToQuota(
      requestedRecords ??
        this.buildInstantRecords(requestedCount, {
          defaultSubject,
          defaultTo,
        }),
      monthlyCount,
      todayCount,
      monthlyLimit,
      dailyLimit,
    );

    if (allowedRecords.length === 0) {
      return this.quotaExceededErr(
        monthlyCount,
        todayCount,
        monthlyLimit,
        dailyLimit,
      );
    }

    const created: OutboundEmail[] = [];
    const stamp = Date.now();
    for (let i = 0; i < allowedRecords.length; i++) {
      const row = allowedRecords[i];
      created.push({
        id: `em_${organizationId}_${stamp}_${i}`,
        organizationId,
        to: row.to?.trim() || defaultTo,
        subject: row.subject?.trim() || defaultSubject,
        status: row.status ?? 'delivered',
        sentAt: row.sentAt,
        apiKeyId: apiKey?.id ?? null,
        apiKeyLabel: apiKey?.name ?? 'Simulated',
      });
    }

    const next = [...created, ...this.getEmails(organizationId)];
    this.store.set(organizationId, next);
    this.persist();
    this.syncOrgMeter(organizationId);

    return portOk({
      created,
      totalSent: next.length,
      quotaLimit: monthlyLimit,
      requestedCount,
      capped: capped || allowedRecords.length < requestedCount,
    });
  }

  private buildInstantRecords(
    count: number,
    ctx: { defaultSubject: string; defaultTo: string },
  ): readonly SimulateOutboundEmailRecord[] {
    const now = Date.now();
    return Array.from({ length: count }, (_, i) => ({
      sentAt: new Date(now - i * 45_000).toISOString(),
      status: 'delivered' as const,
      subject: ctx.defaultSubject,
      to: ctx.defaultTo,
    }));
  }

  private capRecordsToQuota(
    records: readonly SimulateOutboundEmailRecord[],
    monthlyCount: number,
    todayCount: number,
    monthlyLimit: number | null,
    dailyLimit: number | null,
  ): {
    readonly allowedRecords: readonly SimulateOutboundEmailRecord[];
    readonly capped: boolean;
  } {
    const allowed: SimulateOutboundEmailRecord[] = [];
    let monthly = monthlyCount;
    let today = todayCount;

    for (const record of records) {
      const billable = record.status !== 'queued';
      if (
        billable &&
        monthlyLimit !== null &&
        monthly + 1 > monthlyLimit
      ) {
        break;
      }
      if (billable && dailyLimit !== null) {
        const isToday =
          record.sentAt.slice(0, 10) === new Date().toISOString().slice(0, 10);
        if (isToday && today + 1 > dailyLimit) {
          break;
        }
      }

      allowed.push(record);
      if (billable) {
        monthly += 1;
        const isToday =
          record.sentAt.slice(0, 10) === new Date().toISOString().slice(0, 10);
        if (isToday) {
          today += 1;
        }
      }
    }

    return {
      allowedRecords: allowed,
      capped: allowed.length < records.length,
    };
  }

  private quotaExceededErr(
    monthlyCount: number,
    todayCount: number,
    monthlyLimit: number | null,
    dailyLimit: number | null,
  ): PortResult<SimulateOutboundEmailsResult> {
    if (monthlyLimit !== null && monthlyCount >= monthlyLimit) {
      return mockErr('RATE_LIMITED', 'emailQuotaMonthly', {
        monthlyCount,
        monthlyLimit,
      });
    }
    if (dailyLimit !== null && todayCount >= dailyLimit) {
      return mockErr('RATE_LIMITED', 'emailQuotaDaily', {
        todayCount,
        dailyLimit,
      });
    }
    return mockErr('RATE_LIMITED', 'emailQuotaExceeded');
  }

  private getEmails(organizationId: OrganizationId): OutboundEmail[] {
    let emails = this.store.get(organizationId);
    if (!emails) {
      emails = mockOutboundEmailsForOrg(organizationId).map((email) => ({
        ...email,
      }));
      this.store.set(organizationId, emails);
    }
    return emails;
  }

  private persist(): void {
    const record: Record<string, readonly OutboundEmail[]> = {};
    for (const [orgId, emails] of this.store.entries()) {
      record[orgId] = emails;
    }
    writeSnapshot(record);
  }

  private syncOrgMeter(organizationId: OrganizationId): void {
    const emails = this.getEmails(organizationId);
    this.billingAdapter.syncMeterConsumed(
      organizationId,
      'emails_sent',
      billableOutboundCount(emails),
      countBillableEmailsToday(emails),
    );
  }

  private syncAllOrgMeters(): void {
    for (const orgId of this.store.keys()) {
      this.syncOrgMeter(orgId);
    }
  }
}
