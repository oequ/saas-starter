import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const protectedFiles = [
  'apps/web/src/ports/create-demo-ports.ts',
  'apps/web/src/ports/create-web-ports.ts',
  'apps/web/src/PortsContext.tsx',
  'libs/ports/src/index.ts',
  'libs/adapters-mock/src/index.ts',
];
const forbidden = /WorkflowPort|MockWorkflowAdapter|workflow-engine|execution\.model|workflow\.port/;

const violations = [];
for (const relativePath of protectedFiles) {
  const source = await readFile(resolve(root, relativePath), 'utf8');
  if (forbidden.test(source)) {
    violations.push(relativePath);
  }
}

const appPortsSource = await readFile(
  resolve(root, 'apps/web/src/ports/create-demo-ports.ts'),
  'utf8',
);
if (/\bworkflow\s*:/i.test(appPortsSource)) {
  violations.push('apps/web/src/ports/create-demo-ports.ts: AppPorts.workflow');
}

if (violations.length > 0) {
  console.error('check:capability-isolation: forbidden execution wiring detected');
  for (const violation of violations) console.error(`- ${violation}`);
  process.exit(1);
}

console.log('check:capability-isolation: optional execution boundary ok');
