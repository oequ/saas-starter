import { type InboxPort, type InboxPage, type EmailListQuery, type EmailsPort, type OutboundEmail, type OrganizationId, portOk, type PortResult, type SimulateOutboundEmailsInput, type SimulateOutboundEmailsResult } from '@gorecore/ports';

import { SupabaseClientService } from './supabase-client.service';
import { supabaseErr } from './supabase-port-error';
import { supabaseErrFromRpc } from './supabase-rpc-error';

interface DbOutboundEmailRow {
  id: string;
  organization_id?: string;
  organizationId?: string;
  to: string;
  subject: string;
  status: OutboundEmail['status'];
  sent_at?: string;
  sentAt?: string;
  api_key_id?: string | null;
  apiKeyId?: string | null;
  api_key_label?: string | null;
  apiKeyLabel?: string | null;
}

interface SimulateOutboundRpcResult {
  created: OutboundEmail[];
  totalSent: number;
  quotaLimit: number | null;
  requestedCount?: number;
  capped?: boolean;
}

function mapOutboundEmail(row: DbOutboundEmailRow): OutboundEmail {
  return {
    id: row.id,
    organizationId: row.organizationId ?? row.organization_id ?? '',
    to: row.to,
    subject: row.subject,
    status: row.status,
    sentAt: row.sentAt ?? row.sent_at ?? '',
    apiKeyId: row.apiKeyId ?? row.api_key_id ?? null,
    apiKeyLabel: row.apiKeyLabel ?? row.api_key_label ?? null,
  };
}

function queryToJson(query?: EmailListQuery): Record<string, string | undefined> {
  if (!query) {
    return {};
  }
  return {
    search: query.search,
    status: query.status,
    period: query.period,
    api_key_id: query.apiKeyId,
  };
}

export class SupabaseEmailsAdapter implements EmailsPort {
  constructor(private readonly supabase: SupabaseClientService) {}

  readonly inbox: InboxPort = {
    list: async (org, filter, before) => {
      const client = this.supabase.getClient();
      if (!client) return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
      const { data, error } = await client.rpc('get_inbox', {
        p_org: org, p_filter: filter, p_before: before ?? null,
      });
      if (error) return supabaseErrFromRpc(error);
      if (!Array.isArray(data?.items) || typeof data.more !== 'boolean'
        || typeof data.emailEnabled !== 'boolean' || !Number.isSafeInteger(data.actions)
        || data.items.some((row: InboxPage['items'][number]) =>
          !row || !['payment_confirmed', 'renewal_failed'].includes(row.kind)
          || typeof row.id !== 'string' || !Number.isFinite(Date.parse(row.createdAt))
          || typeof row.read !== 'boolean' || typeof row.actionRequired !== 'boolean')) {
        return supabaseErr('UNAVAILABLE', 'supabaseQueryFailed');
      }
      return portOk(data as InboxPage);
    },
    mark: (org, id, read) => this.writeInbox('mark_inbox_read', { p_org: org, p_id: id, p_read: read }),
    email: (org, enabled) => this.writeInbox('set_inbox_email', { p_org: org, p_enabled: enabled }),
  };

  private async writeInbox(fn: string, args: Record<string, unknown>): Promise<PortResult<void>> {
    const client = this.supabase.getClient();
    if (!client) return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    const { error } = await client.rpc(fn, args);
    return error ? supabaseErrFromRpc(error) : portOk(undefined);
  }

  async listOutbound(
    organizationId: OrganizationId,
    query?: EmailListQuery,
    abortSignal?: AbortSignal,
  ): Promise<PortResult<readonly OutboundEmail[]>> {
    if (abortSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    const { data, error } = await client.rpc('list_outbound_emails', {
      p_organization_id: organizationId,
      p_query: queryToJson(query),
    });

    if (error) {
      return supabaseErrFromRpc(error);
    }

    const rows = (data ?? []) as DbOutboundEmailRow[];
    return portOk(rows.map(mapOutboundEmail));
  }

  async simulateOutbound(
    organizationId: OrganizationId,
    input?: SimulateOutboundEmailsInput,
  ): Promise<PortResult<SimulateOutboundEmailsResult>> {
    const client = this.supabase.getClient();
    if (!client) {
      return supabaseErr('UNAVAILABLE', 'supabaseNotConfigured');
    }

    const { data, error } = await client.rpc('simulate_outbound_emails', {
      p_organization_id: organizationId,
      p_input: {
        count: input?.count,
        subject: input?.subject,
        to: input?.to,
        records: input?.records,
      },
    });

    if (error) {
      return supabaseErrFromRpc(error);
    }

    const result = data as SimulateOutboundRpcResult;
    return portOk({
      created: (result.created ?? []).map(mapOutboundEmail),
      totalSent: result.totalSent,
      quotaLimit: result.quotaLimit,
      requestedCount: result.requestedCount,
      capped: result.capped,
    });
  }
}
