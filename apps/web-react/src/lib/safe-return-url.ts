export function safeReturnUrl(raw: string | null): string {
  if (!raw?.startsWith('/') || raw.startsWith('//')) {
    return '/workspace';
  }
  return raw;
}
