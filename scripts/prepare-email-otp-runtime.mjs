import { mkdir, readFile, writeFile, cp, access } from 'node:fs/promises';
import { resolve } from 'node:path';

// Creates a NEW disposable fixture only. Never edits/resets a running or existing stack.
const directory = resolve('tmp/email-otp-runtime');
let exists = false;
try { await access(directory); exists = true; } catch {}
if (exists) throw new Error('tmp/email-otp-runtime already exists. Inspect/reuse the fixture; preparation never overwrites it.');
let config = await readFile('supabase/config.toml', 'utf8');
config = config
  .replace('project_id = "gorecore"', 'project_id = "gorecore-email-otp-test"')
  .replaceAll('5432', '4612')
  .replaceAll('localhost:4300', '127.0.0.1:4360')
  .replace('max_frequency = "60s"', 'max_frequency = "2s"')
  .replace('otp_expiry = 3600', 'otp_expiry = 10')
  .replace('sql_paths = ["./seed.sql"]', 'sql_paths = []');
if (!config.includes('project_id = "gorecore-email-otp-test"') || !config.includes('port = 46121')) throw new Error('Unsupported source config.');
await mkdir(`${directory}/supabase/migrations`, { recursive: true });
await cp('supabase/templates', `${directory}/supabase/templates`, { recursive: true });
await cp('supabase/migrations', `${directory}/supabase/migrations`, { recursive: true });
await writeFile(`${directory}/supabase/config.toml`, config);
console.log('Prepared isolated gorecore-email-otp-test fixture: API46121, DB46122, mail46124. No containers started.');
