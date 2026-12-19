import { describe, expect, it } from 'vitest';

import { MockWorkflowAdapter } from '@gorecore/adapters-mock/workflow';

const definition = {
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
  ],
} as const;

const actor = { id: 'user-1', kind: 'user' as const };

async function startAdapter() {
  const adapter = new MockWorkflowAdapter([definition], () => '2026-09-04T10:00:00.000Z');
  const result = await adapter.start({
    commandId: 'cmd-start-1',
    definition: {
      id: definition.id,
      version: definition.version,
      checksum: definition.checksum,
    },
    id: 'job-1',
    organizationId: 'org-1',
    subjectType: 'work_order',
    subjectId: 'order-1',
    actor,
  });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.message);
  return { adapter, instance: result.data.instance };
}

describe('MockWorkflowAdapter', () => {
  it('keeps execution opt-in and runs a complete guarded command flow', async () => {
    const { adapter, instance } = await startAdapter();

    const evidence = await adapter.recordEvidence({
      commandId: 'cmd-evidence-1',
      organizationId: 'org-1',
      instanceId: instance.id,
      evidenceId: 'doc-1',
      kind: 'document',
      actor,
    });
    expect(evidence.ok).toBe(true);

    const approval = await adapter.decideApproval({
      commandId: 'cmd-approval-1',
      organizationId: 'org-1',
      instanceId: instance.id,
      approvalId: 'approval-1',
      transitionId: 'approve',
      status: 'approved',
      actor,
    });
    expect(approval.ok).toBe(true);

    const transitioned = await adapter.transition({
      commandId: 'cmd-transition-1',
      organizationId: 'org-1',
      instanceId: instance.id,
      transitionId: 'approve',
      actor,
      evidenceIds: ['doc-1'],
      approvalId: 'approval-1',
      expectedRevision: 0,
    });
    expect(transitioned).toMatchObject({
      ok: true,
      data: { instance: { stateId: 'approved', revision: 1 } },
    });
  });

  it('deduplicates the same command and rejects payload reuse', async () => {
    const { adapter, instance } = await startAdapter();
    const command = {
      commandId: 'cmd-evidence-1',
      organizationId: 'org-1',
      instanceId: instance.id,
      evidenceId: 'doc-1',
      kind: 'document' as const,
      actor,
    };

    const first = await adapter.recordEvidence(command);
    const repeated = await adapter.recordEvidence(command);
    expect(repeated).toEqual(first);

    const changed = await adapter.recordEvidence({ ...command, kind: 'note' });
    expect(changed).toMatchObject({
      ok: false,
      error: { code: 'COMMAND_REPLAY_CONFLICT' },
    });
  });

  it('does not reveal instances across organizations', async () => {
    const { adapter, instance } = await startAdapter();

    const foreign = await adapter.get('org-foreign', instance.id);
    expect(foreign).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    const foreignEvidence = await adapter.recordEvidence({
      commandId: 'cmd-foreign-evidence',
      organizationId: 'org-foreign',
      instanceId: instance.id,
      evidenceId: 'doc-foreign',
      kind: 'document',
      actor: { id: 'foreign-user', kind: 'user' },
    });
    expect(foreignEvidence).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('keeps events append-only through the port surface', async () => {
    const { adapter, instance } = await startAdapter();
    const events = await adapter.listEvents('org-1', instance.id);

    expect(events.ok).toBe(true);
    if (!events.ok) return;
    expect(events.data).toHaveLength(1);
    expect(events.data[0]).toMatchObject({
      type: 'started',
      revision: 0,
      commandId: 'cmd-start-1',
    });
  });
});
