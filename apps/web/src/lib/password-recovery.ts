/** The email request form redirects authenticated visitors to their workspace. */
export function passwordRecoveryDestination(signedIn: boolean) {
  return signedIn ? '/account/security' : '/auth/forgot-password';
}
