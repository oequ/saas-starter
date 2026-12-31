import { diagnosticFetch } from './request-diagnostics';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import {
  isSupabaseConfigured,
  type SupabaseConfig,
} from './supabase-config';

/** Browser-only client: pass platform id `'browser'` from the React composition root. */
function isBrowserPlatform(platformId: object | string): boolean {
  return platformId === 'browser';
}

/** Plain Supabase client holder. */
export class SupabaseClientService {
  private client: SupabaseClient | null | undefined;

  constructor(
    private readonly platformId: object | string,
    private readonly config?: SupabaseConfig | null,
  ) {}

  configured(): boolean {
    return isSupabaseConfigured(this.config);
  }

  /** A password check must not replace the browser's verified MFA session. */
  passwordVerifier(): SupabaseClient['auth'] | null {
    if (!isSupabaseConfigured(this.config)) return null;
    return createClient(this.config.url, this.config.anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: crypto.randomUUID(),
      },
    }).auth;
  }

  /** Browser-only client when URL + anon/publishable key are configured. */
  getClient(): SupabaseClient | null {
    if (!isBrowserPlatform(this.platformId)) {
      return null;
    }
    if (this.client !== undefined) {
      return this.client;
    }
    if (!isSupabaseConfigured(this.config)) {
      this.client = null;
      return null;
    }
    this.client = createClient(this.config.url, this.config.anonKey, {
      ...(this.config.onRequestFailure
        ? { global: { fetch: diagnosticFetch(this.config.onRequestFailure) } }
        : {}),
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
    return this.client;
  }

  requireClient(): SupabaseClient | null {
    return this.getClient();
  }

  static fromConfig(config: SupabaseConfig): SupabaseConfig {
    return config;
  }
}
