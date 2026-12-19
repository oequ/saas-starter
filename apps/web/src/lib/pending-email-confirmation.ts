import type { PendingEmailConfirmation } from '@gorecore/ports';

const STORAGE_KEY = 'gorecore-pending-email-confirmation';

export function storePendingEmailConfirmation(
  pending: PendingEmailConfirmation,
): void {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(pending));
}

export function readPendingEmailConfirmation(
  email?: string,
): PendingEmailConfirmation | null {
  const raw = sessionStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const pending = JSON.parse(raw) as PendingEmailConfirmation;
    if (!pending.userId || !pending.email) return null;
    if (email && pending.email.toLowerCase() !== email.trim().toLowerCase()) {
      return null;
    }
    return pending;
  } catch {
    return null;
  }
}

export function clearPendingEmailConfirmation(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}
