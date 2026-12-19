import type {
  ApprovalId,
  ApprovalReference,
  EvidenceId,
  EvidenceKind,
  EvidenceReference,
  StartWorkflowInput,
  WorkflowActor,
  WorkflowDefinition,
  WorkflowEvent,
  WorkflowInstance,
  WorkflowStartResult,
  WorkflowTransitionResult,
} from './models/execution.model';
import type { WorkflowEngineResult } from './workflow-engine';

export interface WorkflowDefinitionRef {
  readonly id: string;
  readonly version: number;
  readonly checksum: string;
}

export interface StartWorkflowCommand
  extends Omit<StartWorkflowInput, 'commandId' | 'createdBy'> {
  readonly commandId: string;
  readonly definition: WorkflowDefinitionRef;
  readonly actor: WorkflowActor;
}

export interface RecordWorkflowEvidenceCommand {
  readonly commandId: string;
  readonly organizationId: string;
  readonly instanceId: string;
  readonly evidenceId: EvidenceId;
  readonly kind: EvidenceKind;
  readonly actor: WorkflowActor;
}

export interface DecideWorkflowApprovalCommand {
  readonly commandId: string;
  readonly organizationId: string;
  readonly instanceId: string;
  readonly approvalId: ApprovalId;
  readonly transitionId: string;
  readonly status: ApprovalReference['status'];
  readonly actor: WorkflowActor;
}

export interface TransitionWorkflowCommand {
  readonly commandId: string;
  readonly organizationId: string;
  readonly instanceId: string;
  readonly transitionId: string;
  readonly actor: WorkflowActor;
  readonly evidenceIds?: readonly EvidenceId[];
  readonly approvalId?: ApprovalId;
  readonly expectedRevision?: number;
  readonly comment?: string | null;
}

/** Optional execution capability. It is not part of the mandatory AppPorts aggregate. */
export interface WorkflowPort {
  start(
    command: StartWorkflowCommand,
  ): Promise<WorkflowEngineResult<WorkflowStartResult>>;

  get(
    organizationId: string,
    instanceId: string,
  ): Promise<WorkflowEngineResult<WorkflowInstance>>;

  listEvents(
    organizationId: string,
    instanceId: string,
  ): Promise<WorkflowEngineResult<readonly WorkflowEvent[]>>;

  recordEvidence(
    command: RecordWorkflowEvidenceCommand,
  ): Promise<WorkflowEngineResult<EvidenceReference>>;

  decideApproval(
    command: DecideWorkflowApprovalCommand,
  ): Promise<WorkflowEngineResult<ApprovalReference>>;

  transition(
    command: TransitionWorkflowCommand,
  ): Promise<WorkflowEngineResult<WorkflowTransitionResult>>;
}

export interface WorkflowDefinitionRegistry {
  get(
    definition: WorkflowDefinitionRef,
  ): WorkflowEngineResult<WorkflowDefinition>;
}
