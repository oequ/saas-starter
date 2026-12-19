import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function checkInstall(server, lock, required) {
  assert.equal(lock.format, 1);
  assert.equal(lock.version, server.version, 'Client and server versions differ');
  assert.equal(lock.manifest, server.manifest, 'Different server manifest');
  const selected = new Set(lock.modules);
  assert.ok(selected.size && selected.size === lock.modules.length);
  const migrations = [], functions = [];
  for (const name of selected) {
    assert.ok(server.modules.includes(name), 'Unknown module ' + name);
    const mod = server.definition.modules[name];
    for (const dep of mod.requires ?? []) assert.ok(selected.has(dep), 'Missing ' + dep);
    migrations.push(...mod.migrations ?? []);
    functions.push(...Object.keys(mod.functions ?? {}));
    for (const file of mod.templates ?? []) assert.ok(lock.hashes['templates/' + file]);
  }
  for (const name of required) assert.ok(selected.has(name), 'Missing ' + name);
  assert.deepEqual(migrations.sort((a,b) => parseInt(a,10)-parseInt(b,10)), lock.migrations);
  assert.deepEqual(functions,lock.functions);
  for (const file of migrations) assert.ok(lock.hashes['migrations/' + file]);
  for (const fn of functions) assert.ok(lock.hashes['functions/' + fn + '/index.ts']);
  for (const [file,hash] of Object.entries(lock.hashes)) {
    if (file !== 'core.config.toml') assert.equal(hash,server.hashes[file], 'Different file ' + file);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [path,...required] = process.argv.slice(2);
  assert.ok(path, 'Usage: node check-server.mjs core.lock.json [required modules]');
  const server = JSON.parse(readFileSync(new URL('./server.json',import.meta.url),'utf8'));
  const lock = JSON.parse(readFileSync(path,'utf8'));
  checkInstall(server,lock,required);
  console.log('Compatible:',lock.version,lock.modules.join(', '));
}
