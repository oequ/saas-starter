import { Subscription } from 'rxjs';
import type { AuthPort } from '@gorecore/ports';
import { SupabaseClientService } from './lib/supabase-client.service';
import { SupabaseAuthAdapter } from './lib/supabase-auth.adapter';
import { isSupabaseConfigured, type SupabaseConfig } from './lib/supabase-config';

export type { RequestFailure } from './lib/request-diagnostics';
export type CoreConfig = Omit<SupabaseConfig, 'billingProvider'>;
export interface ModuleContext {
  readonly supabase: SupabaseClientService;
  readonly auth: SupabaseAuthAdapter;
  readonly config: CoreConfig;
  readonly lifetime: Subscription;
}

export interface Core {
  readonly auth: AuthPort;
  use<T>(factory: (context: ModuleContext) => T): T;
  dispose(): void;
}

/** One client and one auth session per browser app. Modules are lazy singletons. */
export function createCore(input: CoreConfig): Core {
  const { url, anonKey, requireEmailConfirmation, onRequestFailure } = input;
  const config = Object.freeze({ url, anonKey, requireEmailConfirmation, onRequestFailure });
  if (!isSupabaseConfigured(config)) throw new Error('Supabase URL and public key required');
  const supabase = new SupabaseClientService('browser', config);
  const auth = new SupabaseAuthAdapter(supabase, config);
  const lifetime = new Subscription();
  const context = { supabase, auth, config, lifetime };
  const instances = new Map<unknown, unknown>();
  return {
    auth,
    use<T>(factory: (context: ModuleContext) => T): T {
      if (lifetime.closed) throw new Error('Core disposed');
      if (!instances.has(factory)) instances.set(factory, factory(context));
      return instances.get(factory) as T;
    },
    dispose() {
      if (lifetime.closed) return;
      lifetime.unsubscribe();
      instances.clear();
      auth.dispose();
    },
  };
}
