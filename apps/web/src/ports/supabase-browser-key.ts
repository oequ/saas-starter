/** Shared by Vite and the browser composition root. Never include a key in errors. */
export function resolveSupabaseBrowserKey(
  publishable?: string,
  legacyAnon?: string,
): string {
  const preferred = publishable?.trim() ?? '';
  const fallback = legacyAnon?.trim() ?? '';
  if ([preferred, fallback].some((value) => value.startsWith('sb_secret_'))) {
    throw new Error('Supabase secret keys cannot be used in the browser.');
  }
  if (preferred && !/^sb_publishable_\S+$/.test(preferred)) {
    throw new Error('VITE_SUPABASE_PUBLISHABLE_KEY must be a Supabase publishable key.');
  }
  return preferred || fallback;
}
