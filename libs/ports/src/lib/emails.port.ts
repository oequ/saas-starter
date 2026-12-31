import type {
  EmailListQuery,
  OutboundEmail,
  SimulateOutboundEmailsInput,
  SimulateOutboundEmailsResult,
} from './models/email.model';
import type { PortResult } from './models/common.model';
import type { OrganizationId } from './models/org.model';

export type InboxFilter = 'all' | 'action' | 'unread';
export interface InboxItem {
  readonly id: string;
  readonly kind: 'payment_confirmed' | 'renewal_failed';
  readonly createdAt: string;
  readonly read: boolean;
  readonly actionRequired: boolean;
}
export interface InboxPage {
  readonly items: readonly InboxItem[];
  readonly actions: number;
  readonly emailEnabled: boolean;
  readonly more: boolean;
}
export interface InboxPort {
  list(org: OrganizationId, filter: InboxFilter, before?: string): Promise<PortResult<InboxPage>>;
  mark(org: OrganizationId, id: string | null, read: boolean): Promise<PortResult<void>>;
  email(org: OrganizationId, enabled: boolean): Promise<PortResult<void>>;
}

export interface EmailsPort {
  readonly inbox?: InboxPort;
  listOutbound(
    organizationId: OrganizationId,
    query?: EmailListQuery,
    abortSignal?: AbortSignal,
  ): Promise<PortResult<readonly OutboundEmail[]>>;

  /** Demo: append outbound messages and sync billing `emails_sent` usage. */
  simulateOutbound(
    organizationId: OrganizationId,
    input?: SimulateOutboundEmailsInput,
  ): Promise<PortResult<SimulateOutboundEmailsResult>>;
}

