import { describe, expect, it } from 'vitest';

import { resolveSupabaseBrowserKey } from './supabase-browser-key';

describe('Supabase browser configuration', () => {
  it('prefers the publishable key during migration', () => {
    expect(resolveSupabaseBrowserKey(' sb_publishable_example ', 'legacy')).toBe('sb_publishable_example');
  });

  it('keeps existing installations working when the new setting is empty', () => {
    expect(resolveSupabaseBrowserKey(' ', ' legacy ')).toBe('legacy');
    expect(resolveSupabaseBrowserKey()).toBe('');
  });

  it('does not silently fall back when the publishable key is malformed', () => {
    expect(() => resolveSupabaseBrowserKey('invalid', 'legacy')).toThrow('VITE_SUPABASE_PUBLISHABLE_KEY');
  });

  it('rejects secret keys in either setting without echoing their value', () => {
    const message = 'Supabase secret keys cannot be used in the browser.';
    expect(() => resolveSupabaseBrowserKey('sb_secret_example')).toThrow(new Error(message));
    expect(() => resolveSupabaseBrowserKey(undefined, 'sb_secret_example')).toThrow(new Error(message));
  });
});
