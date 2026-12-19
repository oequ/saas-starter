import type {
  ApprovalReference,
  EvidenceReference,
  WorkflowDefinition,
  WorkflowEngineErrorCode,
  WorkflowEngineResult,
  WorkflowEvent,
  WorkflowInstance,
  WorkflowPort,
  WorkflowStartResult,
  WorkflowTransitionResult,
  StartWorkflowCommand,
  RecordWorkflowEvidenceCommand,
  DecideWorkflowApprovalCommand,
  TransitionWorkflowCommand,
  WorkflowDefinitionRef,
} from '@gorecore/ports/workflow';
import {
  startWorkflow,
  transitionWorkflow,
  validateWorkflowDefinition,
} from '@gorecore/ports/workflow';

type StoredResult = {
  readonly fingerprint: string;
  readonly result: WorkflowEngineResult<unknown>;
};

function fail<T>(
  code: WorkflowEngineErrorCode,
  message: string,
): WorkflowEngineResult<T> {
  return { ok: false, error: { code, message } };
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function definitionKey(definition: WorkflowDefinitionRef): string {
  return `${definition.id}:${definition.version}:${definition.checksum}`;
}

/**
 * In-memory implementation of the optional WorkflowPort.
 * It deliberately is not wired into AppPorts or the web factories.
 */
export class MockWorkflowAdapter implements WorkflowPort {
  private readonly definitions = new Map<string, WorkflowDefinition>();
  private readonly instances = new Map<string, WorkflowInstance>();
  private readonly events = new Map<string, WorkflowEvent[]>();
  private readonly evidence = new Map<string, EvidenceReference>();
  private readonly approvals = new Map<string, ApprovalReference>();
  private readonly receipts = new Map<string, StoredResult>();

  constructor(
    definitions: readonly WorkflowDefinition[],
    private readonly clock: () => string = () => new Date().toISOString(),
  ) {
    for (const definition of definitions) {
      const validation = validateWorkflowDefinition(definition);
      if (!validation.ok) {
        throw new Error(validation.error.message);
      }
      const key = definitionKey(definition);
      if (this.definitions.has(key)) {
        throw new Error(`Duplicate workflow definition: ${key}`);
      }
      this.definitions.set(key, definition);
    }
  }

  resetMockState(): void {
    this.instances.clear();
    this.events.clear();
    this.evidence.clear();
    this.approvals.clear();
    this.receipts.clear();
  }

  private withReceipt<T>(
    commandId: string,
    payload: unknown,
    operation: () => WorkflowEngineResult<T>,
  ): WorkflowEngineResult<T> {
    if (commandId.trim() === '') {
      return fail('INVALID_COMMAND', 'Workflow command id is required.');
    }

    const fingerprint = JSON.stringify(payload);
    const previous = this.receipts.get(commandId);
    if (previous) {
      if (previous.fingerprint !== fingerprint) {
        return fail(
          'COMMAND_REPLAY_CONFLICT',
          'Command id was already used with a different payload.',
        );
      }
      return clone(previous.result) as WorkflowEngineResult<T>;
    }

    const result = operation();
    if (result.ok) {
      this.receipts.set(commandId, { fingerprint, result: clone(result) });
    }
    return result;
  }

  private definition(
    reference: WorkflowDefinitionRef,
  ): WorkflowEngineResult<WorkflowDefinition> {
    const definition = this.definitions.get(definitionKey(reference));
    return definition
      ? { ok: true, data: definition }
      : fail('NOT_FOUND', 'Workflow definition was not found.');
  }

  private instanceFor(
    organizationId: string,
    instanceId: string,
  ): WorkflowEngineResult<WorkflowInstance> {
    const instance = this.instances.get(instanceId);
    if (!instance || instance.organizationId !== organizationId) {
      return fail('NOT_FOUND', 'Workflow instance was not found.');
    }
    return { ok: true, data: instance };
  }

  async start(
    command: StartWorkflowCommand,
  ): Promise<WorkflowEngineResult<WorkflowStartResult>> {
    return this.withReceipt(command.commandId, command, () => {
      const definition = this.definition(command.definition);
      if (!definition.ok) return definition;

      const result = startWorkflow(definition.data, {
        commandId: command.commandId,
        id: command.id,
        organizationId: command.organizationId,
        subjectType: command.subjectType,
        subjectId: command.subjectId,
        createdBy: command.actor,
        now: this.clock(),
      });
      if (!result.ok) return result;

      this.instances.set(result.data.instance.id, result.data.instance);
      this.events.set(result.data.instance.id, [result.data.event]);
      return result;
    });
  }

  async get(
    organizationId: string,
    instanceId: string,
  ): Promise<WorkflowEngineResult<WorkflowInstance>> {
    return this.instanceFor(organizationId, instanceId);
  }

  async listEvents(
    organizationId: string,
    instanceId: string,
  ): Promise<WorkflowEngineResult<readonly WorkflowEvent[]>> {
    const instance = this.instanceFor(organizationId, instanceId);
    if (!instance.ok) return instance;
    return { ok: true, data: clone(this.events.get(instanceId) ?? []) };
  }

  async recordEvidence(
    command: RecordWorkflowEvidenceCommand,
  ): Promise<WorkflowEngineResult<EvidenceReference>> {
    return this.withReceipt(command.commandId, command, () => {
      const instance = this.instanceFor(command.organizationId, command.instanceId);
      if (!instance.ok) return instance;
      if (command.evidenceId.trim() === '') {
        return fail('INVALID_COMMAND', 'Evidence id is required.');
      }

      const existing = this.evidence.get(command.evidenceId);
      if (existing) {
        return existing.organizationId === command.organizationId &&
          existing.instanceId === command.instanceId &&
          existing.kind === command.kind
          ? { ok: true, data: clone(existing) }
          : fail('EVIDENCE_INVALID', 'Evidence id is already bound elsewhere.');
      }

      const value: EvidenceReference = {
        id: command.evidenceId,
        organizationId: command.organizationId,
        instanceId: instance.data.id,
        kind: command.kind,
      };
      this.evidence.set(value.id, value);
      return { ok: true, data: clone(value) };
    });
  }

  async decideApproval(
    command: DecideWorkflowApprovalCommand,
  ): Promise<WorkflowEngineResult<ApprovalReference>> {
    return this.withReceipt(command.commandId, command, () => {
      const instance = this.instanceFor(command.organizationId, command.instanceId);
      if (!instance.ok) return instance;
      if (command.approvalId.trim() === '' || command.transitionId.trim() === '') {
        return fail('INVALID_COMMAND', 'Approval identity is required.');
      }

      const existing = this.approvals.get(command.approvalId);
      if (existing) {
        return existing.organizationId === command.organizationId &&
          existing.instanceId === command.instanceId &&
          existing.transitionId === command.transitionId
          ? { ok: true, data: clone(existing) }
          : fail('APPROVAL_INVALID', 'Approval id is already bound elsewhere.');
      }

      const value: ApprovalReference = {
        id: command.approvalId,
        organizationId: command.organizationId,
        instanceId: instance.data.id,
        transitionId: command.transitionId,
        status: command.status,
        decidedBy: command.actor,
      };
      this.approvals.set(value.id, value);
      return { ok: true, data: clone(value) };
    });
  }

  async transition(
    command: TransitionWorkflowCommand,
  ): Promise<WorkflowEngineResult<WorkflowTransitionResult>> {
    return this.withReceipt(command.commandId, command, () => {
      const current = this.instanceFor(command.organizationId, command.instanceId);
      if (!current.ok) return current;

      const definition = this.definitions.get(
        `${current.data.definitionId}:${current.data.definitionVersion}:${current.data.definitionChecksum}`,
      );
      if (!definition) {
        return fail('NOT_FOUND', 'Workflow definition was not found.');
      }

      const evidenceIds = command.evidenceIds ?? [];
      const evidence: EvidenceReference[] = [];
      for (const id of evidenceIds) {
        const item = this.evidence.get(id);
        if (!item || item.organizationId !== command.organizationId || item.instanceId !== command.instanceId) {
          return fail('EVIDENCE_INVALID', 'Evidence is not bound to this workflow instance.');
        }
        evidence.push(item);
      }

      const approval = command.approvalId
        ? this.approvals.get(command.approvalId)
        : undefined;
      if (command.approvalId && !approval) {
        return fail('APPROVAL_INVALID', 'Approval was not found.');
      }

      const result = transitionWorkflow(definition, current.data, command.transitionId, {
        commandId: command.commandId,
        actor: command.actor,
        evidence,
        approval,
        expectedRevision: command.expectedRevision,
        comment: command.comment,
        now: this.clock(),
      });
      if (!result.ok) return result;

      this.instances.set(result.data.instance.id, result.data.instance);
      const history = this.events.get(result.data.instance.id) ?? [];
      this.events.set(result.data.instance.id, [...history, result.data.event]);
      return result;
    });
  }
}
