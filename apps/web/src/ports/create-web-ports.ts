import type { AppPorts as Foundation, OperationsPort } from '@gorecore/ports';
import {
  createCore, workspaces, billing, activation, apiKeys, communications, operations,
  WebBillingAdapter, type Core, type SupabaseConfig,
} from '@gorecore/data-access-supabase';
import { MockBillingAdapter } from '@gorecore/adapters-mock';
import { createDemoPorts } from './create-demo-ports';
import { resolvePortsMode } from './ports-mode';
import { resolveSupabaseBrowserKey } from './supabase-browser-key';

function compose(core: Core, config: SupabaseConfig): AppPorts {
  return {
    auth: core.auth,
    ...core.use(workspaces),
    billing: config.billingProvider === 'mock'
      ? core.use(({ supabase }) => new WebBillingAdapter(new MockBillingAdapter(), supabase, config))
      : core.use(billing),
    ...core.use(communications),
    apiKeys: core.use(apiKeys),
    activation: core.use(activation),
    operations: import.meta.env.VITE_OPERATIONS_ENABLED === 'true' ? core.use(operations) : undefined,
  };
}

export function createWebPorts(config: SupabaseConfig): AppPorts {
  return compose(createCore(config), config);
}

export type AppPorts = Foundation & { operations?: OperationsPort };
let cachedCore: Core | null = null;
export { resolvePortsMode } from './ports-mode';
export type { PortsMode } from './ports-mode';

let cachedAppPorts: AppPorts | null = null;

export function createAppPorts(): AppPorts {
  if (cachedAppPorts) {
    return cachedAppPorts;
  }
  const mode = resolvePortsMode();
  if (mode === 'supabase') {
    const url = String(import.meta.env.VITE_SUPABASE_URL ?? '').trim();
    const anonKey = resolveSupabaseBrowserKey(
      import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      import.meta.env.VITE_SUPABASE_ANON_KEY,
    );
    const billingProviderRaw = String(
      import.meta.env.VITE_BILLING_PROVIDER ?? '',
    )
      .trim()
      .toLowerCase();
    const billingProvider =
      billingProviderRaw === 'mock' ? 'mock' : 'custom';
    cachedCore = createCore({ url, anonKey });
    cachedAppPorts = compose(cachedCore, { url, anonKey, billingProvider });
  } else {
    cachedAppPorts = createDemoPorts();
  }
  return cachedAppPorts;
}

export function resetAppPortsForTests(): void {
  cachedCore?.dispose();
  cachedCore = null;
  cachedAppPorts = null;
}
