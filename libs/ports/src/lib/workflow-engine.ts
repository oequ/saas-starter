import type {
  StartWorkflowInput,
  WorkflowDefinition,
  WorkflowEvent,
  WorkflowInstance,
  WorkflowStartResult,
  WorkflowTransitionContext,
  WorkflowTransitionDefinition,
  WorkflowTransitionResult,
} from './models/execution.model';

export type WorkflowEngineErrorCode =
  | 'INVALID_COMMAND'
  | 'COMMAND_REPLAY_CONFLICT'
  | 'INVALID_DEFINITION'
  | 'NOT_FOUND'
  | 'INSTANCE_DEFINITION_MISMATCH'
  | 'STATE_NOT_FOUND'
  | 'TRANSITION_NOT_FOUND'
  | 'TRANSITION_NOT_ALLOWED'
  | 'EVIDENCE_REQUIRED'
  | 'EVIDENCE_INVALID'
  | 'APPROVAL_REQUIRED'
  | 'APPROVAL_INVALID'
  | 'REVISION_CONFLICT';

export interface WorkflowEngineError {
  readonly code: WorkflowEngineErrorCode;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export type WorkflowEngineResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: WorkflowEngineError };

const ok = <T>(data: T): WorkflowEngineResult<T> => ({ ok: true, data });

const fail = <T>(
  code: WorkflowEngineErrorCode,
  message: string,
  details?: Readonly<Record<string, unknown>>,
): WorkflowEngineResult<T> => ({
  ok: false,
  error: { code, message, details },
});

function asStateIds(
  from: WorkflowTransitionDefinition['from'],
): readonly string[] {
  return typeof from === 'string' ? [from] : from;
}

function hasState(definition: WorkflowDefinition, stateId: string): boolean {
  return definition.states.some((state) => state.id === stateId);
}

function findTransition(
  definition: WorkflowDefinition,
  transitionId: string,
): WorkflowTransitionDefinition | undefined {
  return definition.transitions.find(
    (transition) => transition.id === transitionId,
  );
}

function makeEventId(instanceId: string, revision: number): string {
  return `${instanceId}:event:${revision}`;
}

function makeTransitionEvent(
  instance: WorkflowInstance,
  transition: WorkflowTransitionDefinition,
  context: WorkflowTransitionContext,
  revision: number,
): WorkflowEvent {
  return {
    id: makeEventId(instance.id, revision),
    instanceId: instance.id,
    organizationId: instance.organizationId,
    commandId: context.commandId,
    type: 'transitioned',
    transitionId: transition.id,
    fromStateId: instance.stateId,
    toStateId: transition.to,
    revision,
    actorId: context.actor.id,
    actorKind: context.actor.kind,
    evidenceIds: (context.evidence ?? []).map((evidence) => evidence.id),
    approvalId: context.approval?.id ?? null,
    comment: context.comment ?? null,
    occurredAt: context.now ?? new Date().toISOString(),
  };
}

export function validateWorkflowDefinition(
  definition: WorkflowDefinition,
): WorkflowEngineResult<void> {
  if (
    definition.id.trim() === '' ||
    definition.version < 1 ||
    definition.checksum.trim() === '' ||
    definition.states.length === 0
  ) {
    return fail('INVALID_DEFINITION', 'Workflow definition has invalid metadata.');
  }

  const stateIds = new Set<string>();
  for (const state of definition.states) {
    if (state.id.trim() === '' || state.label.trim() === '' || stateIds.has(state.id)) {
      return fail('INVALID_DEFINITION', 'Workflow states must have unique ids and labels.');
    }
    stateIds.add(state.id);
  }

  if (!stateIds.has(definition.initialStateId)) {
    return fail(
      'STATE_NOT_FOUND',
      `Initial state "${definition.initialStateId}" does not exist.`,
    );
  }

  const transitionIds = new Set<string>();
  for (const transition of definition.transitions) {
    if (
      transition.id.trim() === '' ||
      transition.label.trim() === '' ||
      transitionIds.has(transition.id) ||
      !hasState(definition, transition.to) ||
      asStateIds(transition.from).some((stateId) => !hasState(definition, stateId))
    ) {
      return fail(
        'INVALID_DEFINITION',
        `Transition "${transition.id}" references invalid or duplicate data.`,
      );
    }
    transitionIds.add(transition.id);
  }

  return ok(undefined);
}

export function startWorkflow(
  definition: WorkflowDefinition,
  input: StartWorkflowInput,
): WorkflowEngineResult<WorkflowStartResult> {
  const definitionResult = validateWorkflowDefinition(definition);
  if (!definitionResult.ok) {
    return definitionResult;
  }

  if (
    input.commandId.trim() === '' ||
    input.id.trim() === '' ||
    input.organizationId.trim() === '' ||
    input.subjectId.trim() === '' ||
    input.createdBy.id.trim() === ''
  ) {
    return fail('INVALID_COMMAND', 'Workflow start command has invalid identity.');
  }

  const now = input.now ?? new Date().toISOString();
  const instance: WorkflowInstance = {
    id: input.id,
    organizationId: input.organizationId,
    definitionId: definition.id,
    definitionVersion: definition.version,
    definitionChecksum: definition.checksum,
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    stateId: definition.initialStateId,
    revision: 0,
    createdBy: input.createdBy.id,
    createdAt: now,
    updatedAt: now,
  };

  const event: WorkflowEvent = {
    id: makeEventId(instance.id, instance.revision),
    instanceId: instance.id,
    organizationId: instance.organizationId,
    commandId: input.commandId,
    type: 'started',
    transitionId: null,
    fromStateId: null,
    toStateId: instance.stateId,
    revision: instance.revision,
    actorId: input.createdBy.id,
    actorKind: input.createdBy.kind,
    evidenceIds: [],
    approvalId: null,
    comment: null,
    occurredAt: now,
  };

  return ok({ instance, event });
}

export function transitionWorkflow(
  definition: WorkflowDefinition,
  instance: WorkflowInstance,
  transitionId: string,
  context: WorkflowTransitionContext,
): WorkflowEngineResult<WorkflowTransitionResult> {
  const definitionResult = validateWorkflowDefinition(definition);
  if (!definitionResult.ok) {
    return definitionResult;
  }

  if (
    instance.definitionId !== definition.id ||
    instance.definitionVersion !== definition.version
  ) {
    return fail(
      'INSTANCE_DEFINITION_MISMATCH',
      'Workflow instance does not belong to the supplied definition version.',
      {
        instanceDefinitionId: instance.definitionId,
        instanceDefinitionVersion: instance.definitionVersion,
        definitionId: definition.id,
        definitionVersion: definition.version,
      },
    );
  }

  if (instance.definitionChecksum !== definition.checksum) {
    return fail(
      'INSTANCE_DEFINITION_MISMATCH',
      'Workflow instance does not belong to the supplied definition contents.',
    );
  }

  if (
    context.commandId.trim() === '' ||
    context.actor.id.trim() === ''
  ) {
    return fail('INVALID_COMMAND', 'Workflow transition command has invalid identity.');
  }

  if (context.expectedRevision !== undefined && context.expectedRevision !== instance.revision) {
    return fail('REVISION_CONFLICT', 'Workflow instance revision is stale.', {
      expectedRevision: context.expectedRevision,
      actualRevision: instance.revision,
    });
  }

  const transition = findTransition(definition, transitionId);
  if (!transition) {
    return fail('TRANSITION_NOT_FOUND', `Transition "${transitionId}" does not exist.`);
  }

  if (!asStateIds(transition.from).includes(instance.stateId)) {
    return fail(
      'TRANSITION_NOT_ALLOWED',
      `Transition "${transitionId}" is not allowed from state "${instance.stateId}".`,
    );
  }

  const currentState = definition.states.find(
    (state) => state.id === instance.stateId,
  );
  if (currentState?.terminal) {
    return fail(
      'TRANSITION_NOT_ALLOWED',
      `Terminal state "${instance.stateId}" cannot transition further.`,
    );
  }

  const invalidEvidence = (context.evidence ?? []).filter(
    (evidence) =>
      evidence.organizationId !== instance.organizationId ||
      evidence.instanceId !== instance.id,
  );
  if (invalidEvidence.length > 0) {
    return fail('EVIDENCE_INVALID', 'Evidence is not bound to this workflow instance.');
  }

  const evidenceKinds = new Set(
    (context.evidence ?? []).map((evidence) => evidence.kind),
  );
  const missingEvidence = (transition.requiredEvidenceKinds ?? []).filter(
    (kind) => !evidenceKinds.has(kind),
  );
  if (missingEvidence.length > 0) {
    return fail('EVIDENCE_REQUIRED', 'Required evidence is missing.', {
      missingEvidence,
    });
  }

  if (transition.requiresApproval) {
    if (context.approval?.status !== 'approved') {
      return fail('APPROVAL_REQUIRED', 'An approved workflow decision is required.');
    }
    if (
      context.approval.organizationId !== instance.organizationId ||
      context.approval.instanceId !== instance.id ||
      context.approval.transitionId !== transition.id
    ) {
      return fail('APPROVAL_INVALID', 'Approval is not bound to this transition.');
    }
  }

  const revision = instance.revision + 1;
  const now = context.now ?? new Date().toISOString();
  const nextInstance: WorkflowInstance = {
    ...instance,
    stateId: transition.to,
    revision,
    updatedAt: now,
  };

  return ok({
    instance: nextInstance,
    event: makeTransitionEvent(instance, transition, context, revision),
  });
}
