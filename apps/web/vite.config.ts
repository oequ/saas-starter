import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolveSupabaseBrowserKey } from './src/ports/supabase-browser-key.ts';

const appRoot = import.meta.dirname;
const repoRoot = path.resolve(appRoot, '../..');

export default defineConfig(({ mode }) => {
  // Preview only serves an already-built bundle; it does not resolve ports.
  // Keep product/dev/build fail-closed while allowing preview of that bundle.
  if (mode !== 'demo' && mode !== 'preview') {
    const fileEnv = loadEnv(mode, repoRoot, '');
    const env = { ...fileEnv, ...process.env };
    const portsMode = String(env.VITE_GORECORE_PORTS ?? '')
      .trim()
      .toLowerCase();
    const key = resolveSupabaseBrowserKey(
      env.VITE_SUPABASE_PUBLISHABLE_KEY,
      env.VITE_SUPABASE_ANON_KEY,
    );

    if (portsMode !== 'supabase' || !env.VITE_SUPABASE_URL?.trim() || !key) {
      throw new Error(
        [
          'Gorecore product mode requires Supabase and never falls back to mock adapters.',
          'Set VITE_GORECORE_PORTS=supabase, VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (or VITE_SUPABASE_ANON_KEY).',
          'For an explicit non-production demonstration use npm run dev:demo or npm run build:demo.',
        ].join(' '),
      );
    }
  }

  return {
    root: appRoot,
    envDir: repoRoot,
    cacheDir: path.join(repoRoot, 'node_modules/.vite/web'),
    server: {
      port: 4300,
      host: 'localhost',
    },
    preview: {
      port: 4300,
      host: 'localhost',
    },
    resolve: {
      alias: [
        { find: '@', replacement: path.resolve(appRoot, 'src') },
        {
          find: '@gorecore/ports/workflow',
          replacement: path.join(repoRoot, 'libs/ports/src/workflow.ts'),
        },
        {
          find: '@gorecore/ports',
          replacement: path.join(repoRoot, 'libs/ports/src/index.ts'),
        },
        {
          find: '@gorecore/adapters-mock/workflow',
          replacement: path.join(
            repoRoot,
            'libs/adapters-mock/src/workflow.ts',
          ),
        },
        {
          find: '@gorecore/adapters-mock',
          replacement: path.join(repoRoot, 'libs/adapters-mock/src/index.ts'),
        },
        {
          find: '@gorecore/data-access-supabase',
          replacement: path.join(
            repoRoot,
            'libs/data-access-supabase/src/index.ts',
          ),
        },
      ],
    },
    plugins: [react(), tailwindcss()],
    build: {
      outDir: path.join(repoRoot, 'dist/web'),
      emptyOutDir: true,
    },
  };
});
