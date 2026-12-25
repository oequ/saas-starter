import { execFileSync } from 'node:child_process';

export const routineName = /^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/;
export const projectName = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

function docker(...args) {
  return execFileSync('docker', args, {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000,
  }).trim();
}

// Only inspect a running local Supabase CLI container. Never start, link or reset it.
export function localDatabase({ project, port, routines }) {
  if (process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT) return;
  if (!projectName.test(project) || !Number.isInteger(port)) return;
  const host = docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}');
  if (!host.startsWith('npipe:////./pipe/') && !host.startsWith('unix:///')) return;
  const name = 'supabase_db_' + project;
  const info = docker('inspect', '--type', 'container', '--format',
    '{{.Id}} {{index .Config.Labels "com.supabase.cli.project"}}', name);
  const [id, label] = info.split(' ');
  if (!/^[0-9a-f]{64}$/.test(id) || label !== project) return { mismatch: true };
  const bindings = docker('port', id, '5432/tcp').split(/\r?\n/);
  if (!bindings.every(line => line.endsWith(':' + port))) return { mismatch: true };

  const sql = snapshotSql(Object.keys(routines));
  return JSON.parse(docker('exec', id, 'psql', '-X', '-qAt', '-U', 'postgres',
    '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', sql));
}

export function snapshotSql(names) {
  if (!names.every(name => typeof name === 'string' && routineName.test(name))) {
    throw new Error('Invalid function name');
  }
  const list = names.map(name => "'" + name + "'").join(',') || 'NULL';
  return [
    'begin read only;',
    "set local statement_timeout = '4s';",
    'set local search_path = pg_catalog;',
    'select json_build_object(',
    "  'major', current_setting('server_version_num')::int / 10000,",
    "  'migrations', (select coalesce(json_agg(json_build_object('version', version, 'name', name)), '[]')",
    '    from supabase_migrations.schema_migrations),',
    "  'routines', (select coalesce(json_agg(json_build_object(",
    "    'name', n.nspname || '.' || p.proname,",
    "    'hash', encode(sha256(convert_to(replace(p.prosrc, chr(13), ''), 'UTF8')), 'hex'))), '[]')",
    '    from pg_proc p join pg_namespace n on n.oid = p.pronamespace',
    "    where p.prokind = 'f' and n.nspname || '.' || p.proname in (" + list + '))',
    '); commit;',
  ].join('\n');
}

export function migrationId(file) {
  return file.split('_')[0];
}

export function compareDatabase(db, expected, core, product) {
  const versions = new Map(db.migrations.map(row => [row.version, row.name]));
  const known = new Set([...core, ...product].map(migrationId));
  const unknown = [...versions.keys()].filter(v => !known.has(v)).sort();
  const group = files => {
    const applied = [], pending = [], conflicts = [];
    for (const file of files) {
      const id = migrationId(file);
      if (!versions.has(id)) pending.push(file);
      else if (file !== id + '_' + versions.get(id) + '.sql') conflicts.push(file);
      else applied.push(file);
    }
    return { applied, pending, conflicts };
  };
  const routines = {};
  for (const [name, hash] of Object.entries(expected.routines)) {
    const rows = db.routines.filter(row => row.name === name);
    if (!rows.length) routines[name] = 'missing';
    else if (rows.length > 1) routines[name] = 'ambiguous';
    else if (hash === null) routines[name] = 'present';
    else routines[name] = rows[0].hash === hash ? 'match' : 'different';
  }
  const migrations = { core: group(core), product: group(product), unknown };
  const recorded = [...versions.keys()].filter(value => /^\d+$/.test(value)).map(BigInt);
  migrations.late = [...migrations.core.pending, ...migrations.product.pending].filter(file =>
    recorded.some(value => value > BigInt(migrationId(file))));
  const clean = db.major === expected.major && !unknown.length &&
    versions.size === db.migrations.length &&
    [migrations.core, migrations.product].every(g => !g.pending.length && !g.conflicts.length) &&
    Object.values(routines).every(state => ['present', 'match'].includes(state));
  return { status: clean ? 'match' : 'drift', major: db.major, migrations, routines };
}
