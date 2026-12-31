import {
  type AccountActivity, type AccountLogin, type AccountSecurityPort, type AuthFactor, type AuthSession,
  type AuthenticatorSetup, type AuthSessionDevice, type PortResult, portOk,
} from '@gorecore/ports';
import { demoTime } from './data/mock-data';
import { mockErr } from './mock-port-error';

const history: readonly AccountLogin[] = [1, 5, 28, 53, 121].map(hours => ({
  at: demoTime(hours), method: 'email',
}));

/** Explicit demo only. Never generates a QR code or creates a real credential. */
export class MockAccountSecurity implements AccountSecurityPort {
  private readonly enrolled = new Map<string, AuthFactor[]>();
  private readonly codes = new Map<string, string>();
  private setup?: { user: string; factor: AuthFactor; demoCode: string };

  constructor(
    private readonly userId: () => string | undefined,
    private readonly devices: () => readonly AuthSessionDevice[],
    private readonly completeSignIn: (factorId: string) => boolean,
  ) {}

  reset() {
    this.enrolled.clear();
    this.codes.clear();
    this.setup = undefined;
  }

  endSession() {
    this.setup = undefined;
  }

  challenge(session: AuthSession): AuthSession {
    const factors = this.enrolled.get(session.user.id);
    return factors?.length ? { ...session, pendingFactors: factors } : session;
  }

  async activity(): Promise<PortResult<AccountActivity>> {
    return this.userId()
      ? portOk({ sessions: this.devices(), enforced: false })
      : mockErr('UNAUTHENTICATED', 'notSignedIn');
  }

  async loginHistory(): Promise<PortResult<readonly AccountLogin[]>> {
    return this.userId() ? portOk(history) : mockErr('UNAUTHENTICATED', 'notSignedIn');
  }

  async factors(): Promise<PortResult<readonly AuthFactor[]>> {
    const user = this.userId();
    return user ? portOk(this.enrolled.get(user) ?? []) : mockErr('UNAUTHENTICATED', 'notSignedIn');
  }

  async beginEnrollment(name: string): Promise<PortResult<AuthenticatorSetup>> {
    const user = this.userId();
    if (!user) return mockErr('UNAUTHENTICATED', 'notSignedIn');
    name = name.trim();
    if (!name || name.length > 48) return mockErr('VALIDATION', 'authenticatorNameInvalid');
    if (this.enrolled.get(user)?.some(f => f.name === name)) return mockErr('CONFLICT', 'authenticatorNameTaken');
    const id = crypto.randomUUID();
    const demoCode = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
    this.setup = { user, factor: { id, name }, demoCode };
    return portOk({ id, demoCode });
  }

  async verify(id: string, code: string): Promise<PortResult<void>> {
    const user = this.userId();
    if (user && this.enrolled.get(user)?.some(f => f.id === id)
      && this.codes.get(id) === code && this.completeSignIn(id)) {
      return portOk(undefined);
    }
    if (!user || this.setup?.user !== user || this.setup.factor.id !== id || this.setup.demoCode !== code) {
      return mockErr('VALIDATION', 'authenticatorCodeInvalid');
    }
    this.codes.set(id, this.setup.demoCode);
    this.enrolled.set(user, [...(this.enrolled.get(user) ?? []), this.setup.factor]);
    this.setup = undefined;
    return portOk(undefined);
  }

  async discardEnrollment(id: string): Promise<PortResult<void>> {
    if (this.setup?.factor.id === id && this.setup.user === this.userId()) this.setup = undefined;
    return portOk(undefined);
  }

  async remove(id: string): Promise<PortResult<void>> {
    const user = this.userId();
    if (!user) return mockErr('UNAUTHENTICATED', 'notSignedIn');
    if (this.setup?.user === user && this.setup.factor.id === id) this.setup = undefined;
    if (this.enrolled.get(user)?.some(f => f.id === id)) this.codes.delete(id);
    this.enrolled.set(user, (this.enrolled.get(user) ?? []).filter(f => f.id !== id));
    return portOk(undefined);
  }
}
