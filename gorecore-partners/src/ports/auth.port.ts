/**
 * Snapshot of Core AuthPort with rxjs removed (DG-002). Not used at runtime.
 * Partners auth is a session switcher in the dogfood UI.
 */
export interface AuthUserSnapshot {
  readonly id: string;
}

export interface AuthPort {
  getVerifiedUser(): Promise<AuthUserSnapshot | null>;
}
