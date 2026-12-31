export type OperationsKind = 'user' | 'organization' | 'subscription' | 'payment' | 'review';

export const operationReasons = {
  request_suspend: ['security_review', 'service_request'],
  request_restore: ['access_verified'],
  approve: ['verified'],
  reject: ['insufficient_evidence'],
  follow_up: ['manual_processing'],
  resolve: ['no_further_action'],
  acknowledge: ['external_check'],
} as const;

export type OperationsAction = keyof typeof operationReasons;
export type OperationsReason = (typeof operationReasons)[OperationsAction][number];

export interface OperationsQuery {
  kind?: OperationsKind | 'all';
  query?: string;
  org?: string;
  id?: string;
  feature?: string;
  status?: string;
  oldest?: boolean;
  offset?: number;
}

export interface OperationsRow {
  org: string;
  organization: string;
  kind: OperationsKind;
  id: string;
  label: string;
  status: string;
  happened_at: string;
  facts: Record<string, string | number | boolean>;
  revision: string;
  actions: OperationsAction[];
}

export interface OperationTrace {
  schema: 1;
  request: string;
  asOf: string;
  payment: 'applied' | 'unconfirmed';
  coverage: 'active' | 'unconfirmed' | 'membership' | 'scheduled' | 'ended';
  mail: 'unrecorded' | 'ready' | 'leased' | 'sending' | 'accepted' | 'failed' | 'unknown' | 'skipped' | 'dead';
  invoice: 'unrecorded' | 'ready' | 'done' | 'dead';
  invoiceDue?: string;
  mailDue?: string;
  next: 'verify_handoff' | 'review_case' | 'check_decision' | 'verify_payment' | 'verify_access'
    | 'verify_invoice' | 'verify_delivery' | 'mail_only' | 'verify_worker' | 'processing' | 'none';
  events: {
    at: string;
    source: 'order' | 'payment' | 'invoice' | 'mail' | 'review';
    action: string;
    attempt?: number;
    actor?: string;
  }[];
}

export interface OperationsHealth {
  asOf: string;
  oldestOpenAt: string | null;
  mail: number;
  invoice: number;
  review: number;
  ordersWithoutReceipt: number;
}

export interface OperationsResult {
  trace?: OperationTrace;
  schema: 1;
  as_of: string;
  total: number;
  counts: Partial<Record<OperationsKind, number>>;
  next_offset: number | null;
  items: OperationsRow[];
  personal_access?: {
    feature: string;
    source: string | null;
    source_id?: string;
    expires_at?: string;
    limit?: number;
  };
  history?: {
    event: string;
    at: string;
    actor: string;
    action: OperationsAction;
    reason: OperationsReason;
  }[];
}

export type OperationsCommand = Pick<OperationsRow, 'org' | 'id' | 'revision'> & {
  kind: 'review' | 'user';
  action: OperationsAction;
  reason: OperationsReason;
  request: string;
};

export type OperationsReceipt =
  | { result: 'recorded' | 'replayed'; request: string; action: OperationsAction; event: string }
  | { result: 'conflict'; request: string };

export interface OperationsPort {
  inspect?(org: string, kind: 'payment' | 'review', id: string): Promise<OperationsResult>;
  traceOrder?(org: string, order: string): Promise<OperationTrace>;
  health?(org: string): Promise<OperationsHealth>;
  read(query: OperationsQuery): Promise<OperationsResult>;
  command(input: OperationsCommand): Promise<OperationsReceipt>;
}
