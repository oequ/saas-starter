import { describe, expect, it } from 'vitest';

import { resolvePortsMode } from './ports-mode';

describe('ports runtime mode', () => {
  it('enables mock adapters only through the explicit demo profile', () => {
    expect(resolvePortsMode(undefined, 'demo')).toBe('mock');
    expect(resolvePortsMode('supabase', 'demo')).toBe('mock');
  });

  it('uses Supabase when product mode is configured explicitly', () => {
    expect(resolvePortsMode('supabase', 'development')).toBe('supabase');
    expect(resolvePortsMode(' SUPABASE ', 'production')).toBe('supabase');
  });

  it('fails closed instead of silently selecting mock adapters', () => {
    expect(() => resolvePortsMode(undefined, 'development')).toThrow(
      'VITE_GORECORE_PORTS не задан',
    );
    expect(() => resolvePortsMode('mock', 'production')).toThrow(
      'только в явном demo-профиле',
    );
    expect(() => resolvePortsMode('unknown', 'production')).toThrow(
      'Неизвестный VITE_GORECORE_PORTS',
    );
  });
});
