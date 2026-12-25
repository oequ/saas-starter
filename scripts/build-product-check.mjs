import { spawnSync } from 'node:child_process';

const npmCli = process.env.npm_execpath;
if (!npmCli) {
  throw new Error('npm_execpath is unavailable; run this check through npm.');
}

const result = spawnSync(process.execPath, [npmCli, 'run', 'build'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_GORECORE_PORTS: 'supabase',
    VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example',
    VITE_SUPABASE_ANON_KEY: '',
  },
});

if (result.error) {
  throw result.error;
}

process.exit(result.status ?? 1);
