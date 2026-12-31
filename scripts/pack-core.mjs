import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { build } from 'vite';
import { verify, version } from './core-server.mjs';

const server = verify();

const root = resolve(import.meta.dirname, '..');
process.chdir(root);
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const temp = resolve('tmp');
mkdirSync(temp, { recursive: true });
const consumer = mkdtempSync(join(temp, 'package-'));
const out = join(consumer, 'node_modules/@gorecore/core');
const entries = {
  '.': 'data-access-supabase/src/core',
  './ports': 'ports/src/contracts',
  './workspaces': 'data-access-supabase/src/workspaces',
  './billing': 'data-access-supabase/src/billing',
  './operations': 'data-access-supabase/src/operations',
  './tools': 'data-access-supabase/src/tools',
};
const deps = ['rxjs', '@supabase/supabase-js'];
const options = {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true,
  rootDir: resolve('libs'), outDir: out, declaration: true,
  skipLibCheck: true, noEmitOnError: true, types: [],
  paths: { '@gorecore/ports': [resolve('libs/ports/src/contracts.ts')] },
};
function check(program) {
  const diagnostics = ts.getPreEmitDiagnostics(program);
  if (diagnostics.length) throw Error(ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: f => f, getCurrentDirectory: () => root, getNewLine: () => '\n',
  }));
}
const program = ts.createProgram(Object.values(entries).map(f => resolve('libs', f+'.ts')), options);
check(program);

// Resolve the monorepo alias and emit native ESM paths in both JS and declarations.
const result = program.emit(undefined, (file, content) => {
  const name = relative(out, file).replaceAll('\\', '/');
  assert.match(name, /^(ports|data-access-supabase)\/src\//);
  assert.doesNotMatch(name, /demo-auth|workflow|execution\.model|\.spec\./);
  for (const ref of ts.preProcessFile(content).importedFiles.sort((a,b) => b.pos-a.pos)) {
    const id = ref.fileName;
    if (deps.includes(id)) continue;
    const target = id === '@gorecore/ports'
      ? join(out, entries['./ports']) : resolve(dirname(file), id);
    assert.ok(id === '@gorecore/ports' || id.startsWith('.'), 'Unexpected dependency: ' + id);
    let rel = relative(dirname(file), target).replaceAll('\\', '/');
    if (!rel.startsWith('.')) rel = './' + rel;
    assert.equal(content.slice(ref.pos+1, ref.end+1), id);
    content = content.slice(0, ref.pos+1) + rel + '.js' + content.slice(ref.end+1);
  }
  mkdirSync(dirname(file), {recursive:true});
  writeFileSync(file, content);
});
assert.equal(result.emitSkipped, false);
const pkg = {
  name: '@gorecore/core', version, license: manifest.license,
  private: true, type: 'module', sideEffects: false,
  exports: Object.fromEntries(Object.entries(entries).map(([key,path]) => [key, {
    types: './'+path+'.d.ts', import: './'+path+'.js',
  }])),
  dependencies: Object.fromEntries(deps.map(name => [name, manifest.dependencies[name]])),
};
pkg.exports['./server.json'] = './server.json';
// The worker is an explicit Node import, never a browser capability.
pkg.exports['./worker'] = { node: {
  types: './background-worker.d.mts', import: './background-worker.mjs',
} };
for (const file of ['background-worker.mjs', 'background-worker.d.mts', 'notice-delivery.mjs']) {
  writeFileSync(join(out,file), readFileSync(join('scripts',file),'utf8').replace(/\r\n/g,'\n'));
}
writeFileSync(join(out,'server.json'), JSON.stringify(server,null,2));
// Preserve the published archive's line endings regardless of Git checkout settings.
writeFileSync(join(out,'check-server.mjs'),readFileSync('scripts/check-core-install.mjs','utf8').replace(/\r\n/g,'\n'));
writeFileSync(join(out,'LICENSE'),readFileSync('LICENSE','utf8').replace(/\r?\n/g,'\r\n'));
writeFileSync(join(out,'package.json'), JSON.stringify(pkg,null,2));
const probe = join(consumer, 'consumer.mts');
copyFileSync('scripts/fixtures/core-consumer.mts', probe);
check(ts.createProgram([probe], {
  strict: true, noEmit: true, target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
  types: ['node'], skipLibCheck: false,
}));
const smoke = join(consumer, 'smoke.mjs');
copyFileSync('scripts/fixtures/core-consumer.mjs',smoke);
await import(pathToFileURL(smoke).href);
// A consumer importing just authentication must not ship the other providers.
const entry = join(consumer, 'auth-only.js');
writeFileSync(entry, "export { createCore } from '@gorecore/core';");
const bundle = await build({
  configFile: false, root: consumer, logLevel: 'error',
  build: {
    write: false, minify: false,
    lib: { entry, formats: ['es'], fileName: 'auth' },
    rolldownOptions: { external: deps },
  },
});
const chunks = [bundle].flat().flatMap(result => result.output).filter(item => item.type === 'chunk');
assert.ok(chunks.length);
for (const chunk of chunks) {
  for (const id of Object.keys(chunk.modules)) {
    assert.doesNotMatch(id, /background-worker|notice-delivery|adapters-mock|web-billing|supabase-org|supabase-api-keys|web-metrics|billing-plans|workflow-engine/);
  }
  assert.doesNotMatch(chunk.code, /MockBillingAdapter|yookassa-checkout|DEMO_AUTH_PASSWORD/);
}
// A browser import of the worker must fail resolution, even if an app has Node shims.
const webWorker = join(consumer, 'browser-worker.js');
writeFileSync(webWorker, "export { createWorker } from '@gorecore/core/worker';");
await assert.rejects(build({
  configFile: false, root: consumer, logLevel: 'silent',
  build: { write: false, lib: { entry: webWorker, formats: ['es'] } },
}), /worker/i);
const destination = resolve('dist/packages');
mkdirSync(destination, {recursive:true});
const tar = execFileSync(process.execPath,[process.env.npm_execpath,'pack','--ignore-scripts','--silent',
  '--pack-destination',destination], {cwd:out, encoding:'utf8'}).trim();
console.log('Verified ESM + declarations:',join(destination,tar));
