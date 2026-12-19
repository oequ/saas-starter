import type {
  InvoiceStatus,
  MemberStatus,
  OrgRole,
  SubscriptionStatus,
} from '@gorecore/ports';

import { copy } from '../copy';

export function formatOrgRole(role: OrgRole): string {
  switch (role) {
    case 'admin':
      return copy.members.roleAdmin;
    case 'owner':
      return copy.members.roleOwner;
    default:
      return copy.members.roleMember;
  }
}

export function formatMemberStatus(status: MemberStatus): string {
  switch (status) {
    case 'invited':
      return copy.members.statusInvited;
    case 'suspended':
      return copy.members.statusSuspended;
    default:
      return copy.members.statusActive;
  }
}

export function formatSubscriptionStatus(status: SubscriptionStatus): string {
  switch (status) {
    case 'past_due':
    case 'unpaid':
    case 'incomplete':
      return copy.billing.statusPastDue;
    case 'canceled':
      return copy.billing.statusCanceled;
    case 'paused':
      return copy.billing.statusPaused;
    case 'none':
      return copy.billing.statusInactive;
    default:
      return copy.billing.statusActive;
  }
}

export function formatInvoiceStatus(status: InvoiceStatus): string {
  switch (status) {
    case 'paid':
      return copy.billing.invoicePaid;
    case 'open':
    case 'draft':
      return copy.billing.invoiceOpen;
    case 'uncollectible':
      return copy.billing.invoiceUnpaid;
    case 'void':
      return copy.billing.invoiceVoid;
    default:
      return copy.billing.invoiceError;
  }
}

const METER_NAMES: Record<string, string> = {
  emails_sent: copy.usage.meterEmails,
  api_requests: copy.usage.meterApi,
  webhook_deliveries: copy.usage.meterWebhooks,
  storage_size: copy.usage.meterStorage,
};

export function formatUsageMeterName(metricId: string, fallback: string): string {
  return METER_NAMES[metricId] ?? fallback;
}
