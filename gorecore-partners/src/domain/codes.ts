const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const REFERRAL_CODE_PATTERN = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
export const COMMISSION_PUBLIC_ID_PATTERN = /^COM-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/;

export const CANONICAL_REF_ORIGIN = 'https://gorecore.ru/?ref=';

export function canonicalReferralUrl(code: string): string {
  return `${CANONICAL_REF_ORIGIN}${code}`;
}

function randomChars(length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) {
    out += ALPHABET[b % ALPHABET.length];
  }
  return out;
}

export function generateReferralCode(): string {
  return randomChars(6);
}

export function generateCommissionPublicId(): string {
  return `COM-${randomChars(5)}`;
}

export function assertReferralCode(code: string): void {
  if (!REFERRAL_CODE_PATTERN.test(code)) {
    throw new Error(`Referral code must match ABC7K2 pattern: ${code}`);
  }
}
