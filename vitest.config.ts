import path from 'node:path';
import { defineConfig } from 'vitest/config';

const repoRoot = path.resolve(import.meta.dirname);

export default defineConfig({
  resolve: {
    alias: [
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
        replacement: path.join(repoRoot, 'libs/adapters-mock/src/workflow.ts'),
      },
      {
        find: '@gorecore/adapters-mock',
        replacement: path.join(
          repoRoot,
          'libs/adapters-mock/src/index.ts',
        ),
      },
    ],
  },
  test: {
    globals: true,
    include: ['libs/**/*.spec.ts', 'apps/web/src/**/*.spec.ts'],
  },
});
