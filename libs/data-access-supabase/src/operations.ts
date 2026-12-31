import type { OperationsPort } from '@gorecore/ports';
import type { ModuleContext } from './core';

/** Uses the caller's session. No service credentials or second auth client. */
export function operations({ supabase }: ModuleContext): OperationsPort {
  const client = supabase.getClient();
  if (!client) throw new Error('Operations unavailable');
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await client.rpc(name, args);
    if (error) throw new Error(error.code === '42501' ? 'forbidden' : 'request_failed');
    if (!data) throw new Error('request_failed');
    return data;
  };
  return {
    inspect: (org, kind, id) => rpc('operations_inspect', { p_org: org, p_kind: kind, p_id: id }),
    traceOrder: (org, order) => rpc('operations_order_trace', { p_org: org, p_order: order }),
    health: (org) => rpc('operations_health', { p_org: org }),
    read: (q) =>
      rpc('operations_read', {
        p_org: q.org,
        p_id: q.id,
        p_kind: q.kind,
        p_query: q.query,
        p_status: q.status,
        p_offset: q.offset,
        p_oldest: q.oldest,
        p_feature: q.feature,
      }),
    command: (c) =>
      rpc('operations_command', {
        p_org: c.org,
        p_id: c.id,
        p_kind: c.kind,
        p_action: c.action,
        p_revision: c.revision,
        p_reason: c.reason,
        p_request: c.request,
      }),
  };
}
