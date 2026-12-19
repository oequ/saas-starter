import { createCore, type CoreConfig } from '@gorecore/core';
import { workspaces } from '@gorecore/core/workspaces';
import { billing } from '@gorecore/core/billing';
import { apiKeys, activation, communications } from '@gorecore/core/tools';
import type { AppPorts } from '@gorecore/core/ports';

export function compose(config: CoreConfig): AppPorts {
  const core = createCore(config);
  // @ts-expect-error capabilities require explicit registration
  void core.billing;
  return {
    auth: core.auth,
    ...core.use(workspaces),
    billing: core.use(billing),
    apiKeys: core.use(apiKeys),
    activation: core.use(activation),
    ...core.use(communications),
  };
}
