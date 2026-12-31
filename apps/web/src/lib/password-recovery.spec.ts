import { describe, expect, it } from 'vitest';
import { passwordRecoveryDestination } from './password-recovery';

describe('expired recovery link', () => {
  it('keeps signed-in users out of the guest-only form', () => {
    expect(passwordRecoveryDestination(true)).toBe('/account/security');
    expect(passwordRecoveryDestination(false)).toBe('/auth/forgot-password');
  });
});
