export type WorkflowDefinitionId = string;
export type WorkflowInstanceId = string;
export type WorkflowStateId = string;
export type WorkflowTransitionId = string;
export type WorkflowEventId = string;
export type EvidenceId = string;
export type ApprovalId = string;

export type WorkflowActorKind = 'user' | 'system' | 'external';

export interface WorkflowActor {
  readonly id: string;
  readonly kind: WorkflowActorKind;
}

export type WorkflowSubjectType =
  | 'request'
  | 'work_order'
  | 'contract'
  | 'custom';

export type EvidenceKind =
  | 'photo'
  | 'document'
  | 'signature'
  | 'note'
  | 'measurement'
  | 'other';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface WorkflowStateDefinition {
  readonly id: WorkflowStateId;
  readonly label: string;
  readonly terminal?: boolean;
}

export interface WorkflowTransitionDefinition {
  readonly id: WorkflowTransitionId;
  readonly label: string;
  readonly from: WorkflowStateId | readonly WorkflowStateId[];
  readonly to: WorkflowStateId;
  readonly requiresApproval?: boolean;
  readonly requiredEvidenceKinds?: readonly EvidenceKind[];
}

export interface WorkflowDefinition {
  readonly id: WorkflowDefinitionId;
  readonly version: number;
  /** Server-published identity of the immutable definition contents. */
  readonly checksum: string;
  readonly name: string;
  readonly initialStateId: WorkflowStateId;
  readonly states: readonly WorkflowStateDefinition[];
  readonly transitions: readonly WorkflowTransitionDefinition[];
}

export interface WorkflowInstance {
  readonly id: WorkflowInstanceId;
  readonly organizationId: string;
  readonly definitionId: WorkflowDefinitionId;
  readonly definitionVersion: number;
  readonly definitionChecksum: string;
  readonly subjectType: WorkflowSubjectType;
  readonly subjectId: string;
  readonly stateId: WorkflowStateId;
  readonly revision: number;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface EvidenceReference {
  readonly id: EvidenceId;
  readonly organizationId: string;
  readonly instanceId: WorkflowInstanceId;
  readonly kind: EvidenceKind;
}

export interface ApprovalReference {
  readonly id: ApprovalId;
  readonly organizationId: string;
  readonly instanceId: WorkflowInstanceId;
  readonly transitionId: WorkflowTransitionId;
  readonly status: ApprovalStatus;
  readonly decidedBy?: WorkflowActor;
}

export interface WorkflowTransitionContext {
  readonly actor: WorkflowActor;
  readonly commandId: string;
  readonly evidence?: readonly EvidenceReference[];
  readonly approval?: ApprovalReference;
  readonly expectedRevision?: number;
  readonly comment?: string | null;
  readonly now?: string;
}

export interface StartWorkflowInput {
  readonly commandId: string;
  readonly id: WorkflowInstanceId;
  readonly organizationId: string;
  readonly subjectType: WorkflowSubjectType;
  readonly subjectId: string;
  readonly createdBy: WorkflowActor;
  readonly now?: string;
}

export interface WorkflowEvent {
  readonly id: WorkflowEventId;
  readonly instanceId: WorkflowInstanceId;
  readonly organizationId: string;
  readonly commandId: string;
  readonly type: 'started' | 'transitioned';
  readonly transitionId: WorkflowTransitionId | null;
  readonly fromStateId: WorkflowStateId | null;
  readonly toStateId: WorkflowStateId;
  readonly revision: number;
  readonly actorId: string;
  readonly actorKind: WorkflowActorKind;
  readonly evidenceIds: readonly EvidenceId[];
  readonly approvalId: ApprovalId | null;
  readonly comment: string | null;
  readonly occurredAt: string;
}

export interface WorkflowStartResult {
  readonly instance: WorkflowInstance;
  readonly event: WorkflowEvent;
}

export interface WorkflowTransitionResult {
  readonly instance: WorkflowInstance;
  readonly event: WorkflowEvent;
}
