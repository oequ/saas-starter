import { describe, expect, it } from 'vitest';

import {
  startWorkflow,
  transitionWorkflow,
  validateWorkflowDefinition,
} from './workflow-engine';
import type { WorkflowDefinition } from './models/execution.model';

const definition: WorkflowDefinition = {
  id: 'service-job',
  version: 1,
  checksum: 'sha256:service-job-v1',
  name: 'Service job',
  initialStateId: 'requested',
  states: [
    { id: 'requested', label: 'Requested' },
    { id: 'approved', label: 'Approved' },
    { id: 'done', label: 'Done', terminal: true },
  ],
  transitions: [
    {
      id: 'approve',
      label: 'Approve work',
      from: 'requested',
      to: 'approved',
      requiresApproval: true,
      requiredEvidenceKinds: ['document'],
    },
    {
      id: 'complete',
      label: 'Complete work',
      from: 'approved',
      to: 'done',
      requiredEvidenceKinds: ['photo', 'signature'],
    },
  ],
};

const owner = { id: 'user-1', kind: 'user' as const };

function evidence(
  id: string,
  kind: 'document' | 'photo' | 'signature',
  instanceId = 'job-1',
  organizationId = 'org-1',
) {
  return { id, kind, instanceId, organizationId };
}

describe('workflow engine', () => {
  it('validates a versioned definition', () => {
    expect(validateWorkflowDefinition(definition)).toEqual({ ok: true, data: undefined });
  });

  it('starts an instance and emits a command-bound event', () => {
    const started = startWorkflow(definition, {
      commandId: 'cmd-start-1',
      id: 'job-1',
      organizationId: 'org-1',
      subjectType: 'work_order',
      subjectId: 'order-1',
      createdBy: owner,
      now: '2026-09-04T10:00:00.000Z',
    });

    expect(started.ok).toBe(true);
    if (!started.ok) return;

    expect(started.data.instance.definitionChecksum).toBe(definition.checksum);
    expect(started.data.event.commandId).toBe('cmd-start-1');
    expect(started.data.event.actorKind).toBe('user');
  });

  it('rejects commands with missing identity', () => {
    const result = startWorkflow(definition, {
      commandId: '',
      id: 'job-1',
      organizationId: 'org-1',
      subjectType: 'work_order',
      subjectId: 'order-1',
      createdBy: owner,
    });

    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_COMMAND' } });
  });

  it('requires evidence and approval before a guarded transition', () => {
    const started = startWorkflow(definition, {
      commandId: 'cmd-start-1',
      id: 'job-1',
      organizationId: 'org-1',
      subjectType: 'work_order',
      subjectId: 'order-1',
      createdBy: owner,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const missingEvidence = transitionWorkflow(
      definition,
      started.data.instance,
      'approve',
      {
        commandId: 'cmd-approve-1',
        actor: owner,
        approval: {
          id: 'approval-1',
          organizationId: 'org-1',
          instanceId: 'job-1',
          transitionId: 'approve',
          status: 'approved',
        },
      },
    );
    expect(missingEvidence).toMatchObject({ ok: false, error: { code: 'EVIDENCE_REQUIRED' } });
  });

  it('rejects evidence from another tenant or instance', () => {
    const started = startWorkflow(definition, {
      commandId: 'cmd-start-1',
      id: 'job-1',
      organizationId: 'org-1',
      subjectType: 'work_order',
      subjectId: 'order-1',
      createdBy: owner,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const result = transitionWorkflow(definition, started.data.instance, 'approve', {
      commandId: 'cmd-approve-1',
      actor: owner,
      evidence: [evidence('doc-foreign', 'document', 'job-foreign', 'org-foreign')],
      approval: {
        id: 'approval-1',
        organizationId: 'org-1',
        instanceId: 'job-1',
        transitionId: 'approve',
        status: 'approved',
      },
    });

    expect(result).toMatchObject({ ok: false, error: { code: 'EVIDENCE_INVALID' } });
  });

  it('rejects an approval bound to another transition', () => {
    const started = startWorkflow(definition, {
      commandId: 'cmd-start-1',
      id: 'job-1',
      organizationId: 'org-1',
      subjectType: 'work_order',
      subjectId: 'order-1',
      createdBy: owner,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const result = transitionWorkflow(definition, started.data.instance, 'approve', {
      commandId: 'cmd-approve-1',
      actor: owner,
      evidence: [evidence('doc-1', 'document')],
      approval: {
        id: 'approval-1',
        organizationId: 'org-1',
        instanceId: 'job-1',
        transitionId: 'complete',
        status: 'approved',
      },
    });

    expect(result).toMatchObject({ ok: false, error: { code: 'APPROVAL_INVALID' } });
  });

  it('advances only with matching revision and bound approval/evidence', () => {
    const started = startWorkflow(definition, {
      commandId: 'cmd-start-1',
      id: 'job-1',
      organizationId: 'org-1',
      subjectType: 'work_order',
      subjectId: 'order-1',
      createdBy: owner,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const approved = transitionWorkflow(definition, started.data.instance, 'approve', {
      commandId: 'cmd-approve-1',
      actor: owner,
      approval: {
        id: 'approval-1',
        organizationId: 'org-1',
        instanceId: 'job-1',
        transitionId: 'approve',
        status: 'approved',
      },
      evidence: [evidence('doc-1', 'document')],
      expectedRevision: 0,
      now: '2026-09-04T10:01:00.000Z',
    });
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;

    const stale = transitionWorkflow(definition, approved.data.instance, 'complete', {
      commandId: 'cmd-complete-stale',
      actor: owner,
      expectedRevision: 0,
    });
    expect(stale).toMatchObject({ ok: false, error: { code: 'REVISION_CONFLICT' } });

    const completed = transitionWorkflow(definition, approved.data.instance, 'complete', {
      commandId: 'cmd-complete-1',
      actor: owner,
      evidence: [evidence('photo-1', 'photo'), evidence('signature-1', 'signature')],
      expectedRevision: 1,
      now: '2026-09-04T10:02:00.000Z',
    });
    expect(completed).toMatchObject({ ok: true, data: { instance: { stateId: 'done', revision: 2 } } });
  });

  it('keeps terminal states immutable and rejects definition checksum drift', () => {
    const started = startWorkflow(definition, {
      commandId: 'cmd-start-1',
      id: 'job-1',
      organizationId: 'org-1',
      subjectType: 'work_order',
      subjectId: 'order-1',
      createdBy: owner,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const completed = {
      ...started.data.instance,
      stateId: 'done',
      revision: 2,
    };
    const terminal = transitionWorkflow(definition, completed, 'complete', {
      commandId: 'cmd-after-terminal',
      actor: owner,
      evidence: [evidence('photo-2', 'photo'), evidence('signature-2', 'signature')],
    });
    expect(terminal).toMatchObject({ ok: false, error: { code: 'TRANSITION_NOT_ALLOWED' } });

    const drifted = transitionWorkflow(
      { ...definition, checksum: 'sha256:changed' },
      started.data.instance,
      'approve',
      { commandId: 'cmd-drift', actor: owner },
    );
    expect(drifted).toMatchObject({ ok: false, error: { code: 'INSTANCE_DEFINITION_MISMATCH' } });
  });
});
