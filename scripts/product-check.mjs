import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verify } from './core-server.mjs';
import { compareDatabase, localDatabase } from './product-database.mjs';
import { inspectFiles, preview, validate } from './product-files.mjs';

const usage = 'node scripts/product-check.mjs [--json] [--local-db] --root DIR [--manifest FILE] [--results FILE] [--root DIR ...]';
const json = file => JSON.parse(readFileSync(file, 'utf8'));

function acceptance(profile, fingerprint, results) {
  const checks = Object.fromEntries(profile.checks.map(key => [key, 'unverified']));
  if (!results) return { status: 'unverified', checks };
  if (results.id !== profile.id || results.fingerprint !== fingerprint) return { status: 'stale', checks };
  for (const key of profile.checks) {
    const value = results.checks?.[key];
    if (value === 'pass' || value === 'fail') checks[key] = value;
  }
  const states = Object.values(checks);
  const status = states.includes('fail') ? 'fail' : states.includes('unverified') ? 'unverified' : 'pass';
  return { status, checks };
}

function checkProduct({ root, profile, results }, conflicts, probe) {
  const { id, database: db } = profile;
  const issues = [...conflicts];
  const { core, migrations, fingerprint } = inspectFiles(root, profile, issues);
  const tests = acceptance(profile, fingerprint, results);
  if (tests.status === 'fail') issues.push('acceptance');
  const safe = !conflicts.length && !issues.includes('identity') && !issues.includes('invalid-config');
  let database = {
    status: 'unverified',
    reason: !safe ? 'unsafe-route' : !probe ? 'offline' : !db.port ? 'no-port' : 'unavailable',
  };
  if (safe && probe && db.port) {
    let snapshot;
    try { snapshot = probe(db); } catch { /* Missing container, permissions or history. */ }
    if (snapshot?.mismatch) {
      issues.push('database-identity');
      database.reason = 'identity';
    } else if (snapshot) {
      database = compareDatabase(snapshot, db, migrations.baseline, db.migrations);
      if (database.status !== 'match') issues.push('database');
      if (database.migrations.late.length && !issues.includes('late-migration')) issues.push('late-migration');
    }
  }
  const verified = database.status === 'match' && tests.status === 'pass';
  const changes = !issues.length && verified && core ? preview(core) : null;
  const update = changes && (changes.from !== changes.to || changes.changed.length || changes.retired.length);
  const status = issues.length ? 'blocked' : !verified ? 'unverified' : update ? 'update' : 'current';
  return {
    id, status, issues, fingerprint,
    core: core && {
      installed: core.lock?.version ?? null, target: core.target.version, modules: core.target.modules,
      files: core.files, client: core.client, settingsDrift: core.settings ?? null, occupied: core.occupied ?? null,
    },
    migrations, database, acceptance: tests, preview: update ? changes : null,
  };
}

// Validate the entire batch before connecting to any of its databases.
export function inspect(entries, probe) {
  assert.ok(entries.length);
  verify();
  const ids = new Set(), projects = new Set(), ports = new Set();
  const sharedProjects = new Set(), sharedPorts = new Set();
  for (const { profile } of entries) {
    validate(profile);
    assert.ok(!ids.has(profile.id));
    ids.add(profile.id);
    const { project, port } = profile.database;
    if (projects.has(project)) sharedProjects.add(project);
    if (port && ports.has(port)) sharedPorts.add(port);
    projects.add(project);
    ports.add(port);
  }
  return entries.map(entry => {
    const { project, port } = entry.profile.database;
    const conflicts = [];
    if (sharedProjects.has(project)) conflicts.push('shared-project');
    if (sharedPorts.has(port)) conflicts.push('shared-port');
    return checkProduct(entry, conflicts, probe);
  });
}

function parseArgs(args) {
  const entries = [];
  let current, local = false, machine = false;
  while (args.length) {
    const option = args.shift();
    if (option === '--json') machine = true;
    else if (option === '--local-db') local = true;
    else {
      const file = args.shift();
      assert.ok(file && !file.startsWith('--'));
      if (option === '--root') {
        current = { root: resolve(file) };
        entries.push(current);
      } else if (option === '--manifest' && !current.profile) current.profile = json(file);
      else if (option === '--results' && !current.results) current.results = json(file);
      else throw new Error('Invalid arguments');
    }
  }
  for (const item of entries) item.profile ??= json(resolve(item.root, 'product.gorecore.json'));
  return { entries, machine, local };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--help')) console.log(usage);
  else try {
    const { entries, machine, local } = parseArgs([...args]);
    const products = inspect(entries, local ? localDatabase : undefined);
    if (machine) console.log(JSON.stringify({ format: 1, products }, null, 2));
    else for (const row of products) {
      console.log(row.id, row.status, ...row.issues);
      console.log('  core', row.core?.files.status ?? 'n/a', 'client', row.core?.client.status ?? 'n/a',
        'database', row.database.reason ?? row.database.status, 'acceptance', row.acceptance.status);
      if (row.database.migrations) {
        for (const name of ['core', 'product']) {
          const { pending, conflicts } = row.database.migrations[name];
          if (pending.length) console.log('  pending', name, ...pending);
          if (conflicts.length) console.log('  conflicts', name, ...conflicts);
        }
        if (row.database.migrations.late.length) console.log('  out of order', ...row.database.migrations.late);
        for (const [name, state] of Object.entries(row.database.routines)) {
          if (!['match', 'present'].includes(state)) console.log('  function', name, state);
        }
      }
      if (row.preview) console.log('  preview', JSON.stringify(row.preview));
    }
    if (products.some(row => row.status !== 'current')) process.exitCode = 2;
  } catch {
    if (args.includes('--json')) console.log(JSON.stringify({ format: 1, error: 'invalid-input-or-release' }));
    else console.error('Cannot verify input or server release.\n' + usage);
    process.exitCode = 1;
  }
}
