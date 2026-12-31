import {
  type AccountActivity, type AccountLogin, type AccountSecurityPort, type AuthenticatorSetup,
  type AuthFactor, type AuthSessionDevice, type PortResult, portOk,
} from '@gorecore/ports';
import type { AuthError, SupabaseClient } from '@supabase/supabase-js';
import type { SupabaseClientService } from './supabase-client.service';
import { supabaseErr } from './supabase-port-error';

function failure<T>(error?: AuthError): PortResult<T> {
  if (error?.status === 429) return supabaseErr('RATE_LIMITED', 'rateLimited');
  if (error?.code === 'mfa_verification_failed' || error?.code === 'mfa_challenge_expired') {
    return supabaseErr('VALIDATION', 'authenticatorCodeInvalid');
  }
  if (error?.code === 'mfa_factor_name_conflict') {
    return supabaseErr('CONFLICT', 'authenticatorNameTaken');
  }
  return supabaseErr('UNAVAILABLE', 'accountSecurityUnavailable');
}

const methods = ['email', 'phone', 'google', 'github', 'apple', 'other'] as const;
const isTime = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));

function snapshot(data: unknown): AccountActivity | null {
  if (!data || typeof data !== 'object' || !('sessions' in data) || !Array.isArray(data.sessions)
    || !('enforced' in data) || typeof data.enforced !== 'boolean') return null;
  const sessions: AuthSessionDevice[] = [];
  const ids = new Set<string>();
  for (const row of data.sessions) {
    if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id)
      || typeof row.device !== 'string'
      || typeof row.browser !== 'string' || typeof row.current !== 'boolean'
      || !isTime(row.lastActiveAt) || !isTime(row.createdAt)) return null;
    ids.add(row.id);
    sessions.push({
      id: row.id, deviceLabel: row.device, browser: row.browser, current: row.current,
      createdAt: row.createdAt, lastActiveAt: row.lastActiveAt, location: '',
    });
  }
  if (sessions.filter(s => s.current).length !== 1) return null;
  return { sessions, enforced: data.enforced };
}

function loginHistory(data: unknown): readonly AccountLogin[] | null {
  if (!Array.isArray(data) || data.length > 10) return null;
  const history: AccountLogin[] = [];
  for (const event of data) {
    if (!event || !isTime(event.at) || !methods.includes(event.method)) return null;
    history.push({ at: event.at, method: event.method });
  }
  return history;
}

export class SupabaseAccountSecurity implements AccountSecurityPort {
  constructor(private readonly service: SupabaseClientService) {}

  private async request<T>(
    run: (client: SupabaseClient) => Promise<PortResult<T>>,
  ): Promise<PortResult<T>> {
    const client = this.service.getClient();
    if (!client) return failure();
    try {
      return await run(client);
    } catch {
      // Do not surface an upstream response containing a factor or setup secret.
      return failure();
    }
  }

  private async read<T>(rpc: string, project: (data: unknown) => T | null): Promise<PortResult<T>> {
    return this.request<T>(async client => {
      const { data, error } = await client.rpc(rpc);
      if (error?.code === 'PGRST202' || error?.code === '42883') {
        return supabaseErr('UNAVAILABLE', 'accountSecurityNotInstalled');
      }
      if (error?.code === 'PT401') return supabaseErr('UNAUTHENTICATED', 'notSignedIn');
      if (error?.code === 'PT403') return supabaseErr('FORBIDDEN', 'secondFactorRequired');
      const value = error ? null : project(data);
      return value === null ? failure() : portOk(value);
    });
  }

  activity(): Promise<PortResult<AccountActivity>> {
    return this.read('account_security_snapshot', snapshot);
  }

  loginHistory(): Promise<PortResult<readonly AccountLogin[]>> {
    return this.read('account_login_history', loginHistory);
  }

  factors(): Promise<PortResult<readonly AuthFactor[]>> {
    return this.request<readonly AuthFactor[]>(async client => {
      const { data, error } = await client.auth.mfa.listFactors();
      if (error) return failure(error);
      return portOk(data.totp.map(factor => ({ id: factor.id, name: factor.friendly_name ?? '' })));
    });
  }

  beginEnrollment(name: string): Promise<PortResult<AuthenticatorSetup>> {
    return this.request<AuthenticatorSetup>(async client => {
      const friendlyName = name.trim();
      if (!friendlyName || friendlyName.length > 48) return supabaseErr('VALIDATION', 'authenticatorNameInvalid');
      const check = await this.activity();
      if (!check.ok) return check;
      if (!check.data.enforced) return supabaseErr('UNAVAILABLE', 'accountSecurityNotInstalled');
      const { data, error } = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName });
      if (error) return failure(error);
      return portOk({ id: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
    });
  }

  verify(factorId: string, code: string): Promise<PortResult<void>> {
    return this.request<void>(async client => {
      if (!/^\d{6}$/.test(code)) return supabaseErr('VALIDATION', 'authenticatorCodeInvalid');
      const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code });
      if (error) return failure(error);
      const level = await client.auth.mfa.getAuthenticatorAssuranceLevel();
      return level.data?.currentLevel === 'aal2' ? portOk(undefined) : failure();
    });
  }

  discardEnrollment(factorId: string): Promise<PortResult<void>> {
    return this.request<void>(async client => {
      const current = await client.auth.mfa.listFactors();
      if (current.error) return failure(current.error);
      // A verification may have succeeded even if its response was lost.
      if (!current.data.all.some(f => f.id === factorId && f.status === 'unverified' && f.factor_type === 'totp')) {
        return portOk(undefined);
      }
      const { error } = await client.auth.mfa.unenroll({ factorId });
      return error ? failure(error) : portOk(undefined);
    });
  }

  remove(factorId: string): Promise<PortResult<void>> {
    return this.request<void>(async client => {
      const { error } = await client.auth.mfa.unenroll({ factorId });
      if (error) return failure(error);
      const refreshed = await client.auth.refreshSession();
      if (refreshed.error) return failure(refreshed.error);
      const list = await this.factors();
      return list.ok && !list.data.some(f => f.id === factorId) ? portOk(undefined) : failure();
    });
  }
}
