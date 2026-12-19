export type PortsMode = 'mock' | 'supabase';

export function resolvePortsMode(
  raw: string | undefined = import.meta.env.VITE_GORECORE_PORTS,
  viteMode: string = import.meta.env.MODE,
): PortsMode {
  if (viteMode === 'demo') {
    return 'mock';
  }

  const normalized = raw?.trim().toLowerCase();
  if (normalized === 'supabase') {
    return 'supabase';
  }
  if (normalized === 'mock') {
    throw new Error(
      'Mock-адаптеры разрешены только в явном demo-профиле. Используйте npm run dev:demo.',
    );
  }
  if (!normalized) {
    throw new Error(
      'VITE_GORECORE_PORTS не задан. Настройте Supabase для продукта или используйте npm run dev:demo для демонстрации.',
    );
  }
  throw new Error(
    `Неизвестный VITE_GORECORE_PORTS=${raw}. Поддерживается только supabase; mock запускается через demo-профиль.`,
  );
}
