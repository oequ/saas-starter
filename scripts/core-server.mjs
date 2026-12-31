import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { checkInstall } from './check-core-install.mjs';

const root = resolve(import.meta.dirname, '..');
const source = join(root, 'supabase');
const read = path => readFileSync(join(source, path), 'utf8').replaceAll('\r\n', '\n');
const config = read('config.toml');
const spec = JSON.parse(read('modules.json'));
export const { version, modules } = spec;
assert.match(version, /^\d+\.\d+\.\d+(?:-rc\.\d+)?$/);
const locks = join(source, 'releases');
const json = value => JSON.stringify(value, null, 2) + '\n';
const digest = value => createHash('sha256').update(value).digest('hex');
const ordered = keys => [...keys].sort();
function section(key) {
  const block = config.split('[' + key + ']\n');
  assert.equal(block.length, 2, key);
  return '[' + key + ']\n' + block[1].split(/^\s*(?:#|\[)/m)[0].trim() + '\n';
}

export function select(names) {
  const selected = new Set(), pending = new Set();
  function add(name) {
    assert.ok(Object.hasOwn(modules, name), 'Unknown module ' + name);
    if (selected.has(name)) return;
    assert.ok(!pending.has(name), 'Dependency cycle ' + name);
    pending.add(name);
    for (const dep of modules[name].requires ?? []) add(dep);
    pending.delete(name);
    selected.add(name);
  }
  assert.ok(names.length, 'Select at least one module');
  ordered(names).forEach(add);
  // A saved lock lists the entire dependency closure. Traverse that same set
  // on the first installation so reassembly preserves section order and hashes.
  const closure = ordered(selected);
  selected.clear();
  closure.forEach(add);
  return [...selected];
}

function sharedImports(path, text) {
  const paths = [];
  for (const {fileName} of ts.preProcessFile(text, true, true).importedFiles) {
    if (/^npm:.*@\d+\.\d+\.\d+$/.test(fileName)) continue;
    const dep = posix.join(posix.dirname(path), fileName);
    assert.match(dep, /^functions\/_shared\/[\w-]+\.ts$/, path + ': ' + fileName);
    paths.push(dep);
  }
  return paths;
}

export function assemble(names) {
  const selected = select(names);
  const files = new Map(), sections = [];
  function include(path) {
    if (files.has(path)) return;
    const text = read(path);
    files.set(path, text);
    if (!path.endsWith('.ts')) return;
    for (const dep of sharedImports(path, text)) include(dep);
  }
  const migrations = [], functions = [];
  for (const name of selected) {
    const mod = modules[name];
    for (const file of mod.migrations ?? []) {
      assert.match(file, /^\d{4,}_[a-z0-9_]+\.sql$/);
      include('migrations/' + file);
      migrations.push(file);
    }
    for (const file of mod.templates ?? []) include('templates/' + file);
    for (const [fn, jwt] of Object.entries(mod.functions ?? {})) {
      assert.match(fn, /^[a-z0-9-]+$/);
      assert.ok(!spec.developmentOnly.includes(fn));
      const block = section('functions.' + fn);
      assert.equal(block.trim(), '[functions.' + fn + ']\nverify_jwt = ' + jwt);
      sections.push(block);
      include('functions/' + fn + '/index.ts');
      functions.push(fn);
    }
  }
  migrations.sort((a,b) => parseInt(a,10) - parseInt(b,10));
  if (selected.includes('auth')) {
    sections.push(section('auth.email.template.magic_link'), section('auth.email.template.confirmation'));
    sections.push(selected.includes('workspaces') ? section('auth.hook.custom_access_token')
      : '[auth.hook.custom_access_token]\nenabled = false\n');
  }
  if (selected.includes('account-security')) {
    sections.push('[auth.mfa.totp]\nenroll_enabled = true\nverify_enabled = true\n');
  }
  files.set('core.config.toml', sections.join('\n'));
  const hashes = Object.fromEntries(ordered(files.keys()).map(path => [path, digest(files.get(path))]));
  return { files, lock: { format: 1, version, manifest: digest(json(spec)), modules: selected, migrations, functions, hashes } };
}

export function upgrade(old, next) {
  assert.equal(old.format, 1);
  const numbers = tag => {
    assert.match(tag, /^\d+\.\d+\.\d+(?:-rc\.\d+)?$/);
    const [base,rc] = tag.split('-rc.');
    return [...base.split('.').map(Number), Number(rc ?? Infinity)];
  };
  const before = numbers(old.version), after = numbers(next.version);
  const diff = before.findIndex((v,i) => v !== after[i]);
  assert.ok(diff === -1 || after[diff] > before[diff], 'Downgrade requires review');
  assert.equal(before[0], after[0], 'Major version change requires review');
  if (diff === -1) assert.equal(old.manifest, next.manifest, 'Different manifest for same version');
  assert.ok(old.modules.every(name => next.modules.includes(name)), 'Module removal requires review');
  for (const file of old.migrations) {
    const key = 'migrations/' + file;
    assert.ok(next.migrations.includes(file) && old.hashes[key] && old.hashes[key] === next.hashes[key], 'Changed migration ' + file);
  }
  const apply = next.migrations.filter(file => !old.migrations.includes(file));
  const late = apply.filter(file => old.migrations.some(previous =>
    BigInt(previous.split('_')[0]) >= BigInt(file.split('_')[0])));
  if (late.length) {
    // The installation is valid but a module introduces older SQL.
    // Keep diagnostics available without returning an executable plan.
    throw Object.assign(new Error('Out-of-order migration ' + late[0]), {
      code: 'LATE_CORE_MIGRATION', late,
    });
  }
  return apply;
}

export function plan(old, next) {
  assert.match(old.version, /^\d+\.\d+\.\d+(?:-rc\.\d+)?$/);
  const known = JSON.parse(readFileSync(join(locks, old.version + '.json'), 'utf8'));
  checkInstall(known,old,[]);
  assert.ok(old.modules.length && old.modules.every(name => known.modules.includes(name)));
  if (old.version === version) assert.deepEqual(old, assemble(old.modules).lock);
  const expected = old.modules.flatMap(name => known.definition.modules[name].migrations ?? []);
  assert.deepEqual(ordered(old.migrations), ordered(expected));
  for (const file of expected) {
    const key = 'migrations/' + file;
    assert.equal(old.hashes[key],known.hashes[key]);
  }
  return upgrade(old,next);
}

// Compare recorded files only. No output directory, database or product code is needed.
export function preview(old, names) {
  const { files, lock } = assemble(names ?? old.modules);
  const apply = plan(old, lock);
  const added = [], changed = [], removed = [];
  for (const [file, hash] of Object.entries(lock.hashes)) {
    if (!Object.hasOwn(old.hashes, file)) added.push(file);
    else if (old.hashes[file] !== hash) changed.push(file);
  }
  for (const file of Object.keys(old.hashes)) {
    if (!Object.hasOwn(lock.hashes, file)) removed.push(file);
  }
  const touched = new Set([...added, ...changed]);
  function affected(file, seen) {
    if (touched.has(file)) return true;
    if (seen.has(file)) return false;
    seen.add(file);
    return sharedImports(file, files.get(file)).some(dep => affected(dep, seen));
  }
  const functions = lock.functions.filter(fn => affected('functions/' + fn + '/index.ts', new Set()));
  return { from: old.version, to: lock.version, modules: lock.modules, apply,
    added, changed, removed, functions, configuration: touched.has('core.config.toml') };
}

function release() {
  const {lock} = assemble(Object.keys(modules));
  return {...lock, definition: spec};
}

export function verify() {
  const lock = release();
  assert.deepEqual(ordered(lock.migrations), ordered(readdirSync(join(source, 'migrations')).filter(f => f.endsWith('.sql'))));
  assert.equal(new Set(lock.migrations.map(f => parseInt(f,10))).size, lock.migrations.length);
  assert.deepEqual(ordered([...lock.functions, ...spec.developmentOnly]),
    ordered(readdirSync(join(source, 'functions'), {withFileTypes:true}).filter(f => f.isDirectory() && f.name !== '_shared').map(f => f.name)));
  const path = join(locks, version + '.json');
  assert.deepEqual(lock, JSON.parse(readFileSync(path, 'utf8')), 'Server release drift: bump version and lock');
  for (const file of readdirSync(locks).filter(f => f.endsWith('.json'))) {
    upgrade(JSON.parse(readFileSync(join(locks, file), 'utf8')), lock);
  }
  return lock;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === '--lock') {
    mkdirSync(locks, {recursive:true});
    const lock = release();
    const path = join(locks, version + '.json');
    assert.ok(!existsSync(path), 'Version already locked');
    for (const file of readdirSync(locks).filter(f => f.endsWith('.json'))) {
      upgrade(JSON.parse(readFileSync(join(locks, file), 'utf8')), lock);
    }
    writeFileSync(path, json(lock), {flag:'wx'});
  }
  verify();
  if (args[0] === '--lock') console.log('Locked', version);
  else if (args[0] === '--preview') {
    assert.ok(args[1], 'Usage: --preview core.lock.json [modules]');
    const old = JSON.parse(readFileSync(args[1], 'utf8'));
    console.log(json(preview(old, args.length > 2 ? args.slice(2) : undefined)));
  } else {
    if (args.includes('--from')) assert.ok(args[0] === '--from' && args[1], 'Usage: --from core.lock.json [modules]');
    const from = args[0] === '--from' ? args.splice(0,2)[1] : null;
    const old = from ? JSON.parse(readFileSync(from, 'utf8')) : null;
    const names = args.length ? args : from ? old.modules : Object.keys(modules);
    const {files, lock} = assemble(names);
    const apply = from ? plan(old, lock) : lock.migrations;
    const target = join(root, 'dist/server');
    mkdirSync(target, {recursive:true});
    const out = mkdtempSync(join(target,version + '-'));
    for (const [name,text] of files) {
      if (name.startsWith('migrations/') && !apply.includes(posix.basename(name))) continue;
      const path = join(out,'supabase',name);
      mkdirSync(dirname(path), {recursive:true});
      writeFileSync(path,text);
    }
    writeFileSync(join(out,'core.lock.json'), json(lock));
    console.log(json({out, modules: lock.modules, apply, functions: lock.functions}));
  }
}
