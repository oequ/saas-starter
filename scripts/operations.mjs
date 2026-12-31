import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const choices = {
  request_suspend: ['service_request', 'security_review'],
  request_restore: ['access_verified'],
  follow_up: ['manual_processing'],
};
const kinds = ['user', 'organization', 'subscription', 'payment', 'review'];
const fields = ['kind', 'org', 'id', 'status', 'offset', 'oldest', 'query', 'feature'];
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const isId = (value) => typeof value === 'string' && uuid.test(value);

function validate(ok) {
  if (!ok) throw Error('invalid_input');
}

export async function execute(mode, input, rpc) {
  if (mode === 'describe')
    return {
      schema: 1,
      modes: ['trace', 'health', 'read', 'plan', 'apply', 'verify'],
      kinds,
      fields,
      page_size: 25,
      commands: choices,
      required: ['org', 'kind', 'id', 'revision', 'action', 'reason', 'request'],
      verify: ['org', 'kind', 'id', 'event', 'action'],
      trace: { required: ['org', 'kind', 'id'], kinds: ['order', 'payment', 'review'] },
      health: ['org'],
      read_only: ['describe', 'trace', 'health', 'read', 'plan', 'verify'],
      exits: { ok: 0, error: 1, conflict: 3, unverified: 4 },
      approval: 'separate_staff_session',
    };
  validate(input && input.constructor === Object);
  const target = isId(input.org) && isId(input.id) && kinds.includes(input.kind);
  if (mode === 'health') {
    validate(isId(input.org) && Object.keys(input).length === 1);
    return rpc('operations_health', { org: input.org });
  }
  if (mode === 'trace') {
    const { org, id, kind } = input;
    validate(isId(org) && isId(id) && ['order', 'payment', 'review'].includes(kind)
      && Object.keys(input).every(k => ['org','kind','id'].includes(k)));
    if (kind === 'order') return rpc('operations_order_trace', { org, order: id });
    const data = await rpc('operations_inspect', { org, kind, id });
    if (!data.trace) throw Error('forbidden');
    return data.trace;
  }
  if (mode === 'read') {
    validate(
      Object.keys(input).every((k) => fields.includes(k)) &&
        (input.kind === undefined || input.kind === 'all' || kinds.includes(input.kind)) &&
        (input.id === undefined || target) &&
        (input.org === undefined || isId(input.org)) &&
        (input.offset === undefined || (Number.isSafeInteger(input.offset) && input.offset >= 0)) &&
        (input.oldest === undefined || typeof input.oldest === 'boolean') &&
        (input.query === undefined ||
          (typeof input.query === 'string' && input.query.length <= 200)) &&
        (input.status === undefined || typeof input.status === 'string') &&
        (input.feature === undefined ||
          (target &&
            input.kind === 'user' &&
            typeof input.feature === 'string' &&
            /^[a-z][a-z0-9_-]{0,63}$/.test(input.feature))),
    );
    return rpc('operations_read', input);
  }
  const { org, kind, id } = input;
  const allowed =
    typeof input.action === 'string' &&
    Object.hasOwn(choices, input.action) &&
    kind === (input.action === 'follow_up' ? 'review' : 'user');
  if (mode === 'verify') {
    validate(
      target &&
        allowed &&
        isId(input.event) &&
        Object.keys(input).every((k) => ['org', 'kind', 'id', 'event', 'action'].includes(k)),
    );
    const data = await rpc('operations_read', { org, kind, id });
    const event = data.history?.find((h) => h.event === input.event && h.action === input.action);
    if (!event || !data.items.length) return { result: 'unverified' };
    // Recorded evidence and the current state may differ after another decision.
    return {
      result: 'verified',
      event: event.event,
      action: event.action,
      at: event.at,
      latest: data.history[0].event === event.event,
      status: data.items[0].status,
      as_of: data.as_of,
    };
  }
  validate(
    (mode === 'plan' || mode === 'apply') &&
      target &&
      Object.keys(input).every((k) =>
        ['kind', 'org', 'id', 'action', 'reason', 'request', 'revision'].includes(k),
      ) &&
      isId(input.request) &&
      typeof input.revision === 'string' &&
      input.revision &&
      allowed &&
      choices[input.action].includes(input.reason),
  );
  if (mode === 'apply') {
    // Let the server replay the original receipt even after the object has changed.
    return rpc('operations_command', input);
  }
  const { items } = await rpc('operations_read', { org, kind, id });
  if (!items.length) throw Error('forbidden');
  if (items[0].revision !== input.revision) return { result: 'conflict', request: input.request };
  if (!items[0].actions.includes(input.action)) throw Error('forbidden');
  return {
    result: 'planned',
    command: input,
    effect:
      input.action === 'follow_up' ? 'record_manual_follow_up' : 'request_independent_approval',
  };
}

export function endpoint(env, send = fetch) {
  const { GORECORE_URL: base, GORECORE_PUBLIC_KEY: key, GORECORE_SESSION: session } = env;
  if (!base || !key || !session) throw Error('configuration');
  const url = new URL(base);
  if (
    url.origin !== base ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  ) {
    throw Error('configuration');
  }
  return async (name, input) => {
    const response = await send(url.origin + '/rest/v1/rpc/' + name, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        apikey: key,
        Authorization: 'Bearer ' + session,
      },
      body: JSON.stringify(
        Object.fromEntries(Object.entries(input).map(([k, v]) => ['p_' + k, v])),
      ),
    });
    if ([401, 403].includes(response.status)) throw Error('forbidden');
    if (!response.ok) throw Error('request_failed');
    return response.json();
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const mode = process.argv[2] ?? 'describe';
  try {
    const data = mode === 'describe' ? {} : JSON.parse(readFileSync(0, 'utf8'));
    const output = await execute(mode, data, mode === 'describe' ? null : endpoint(process.env));
    console.log(JSON.stringify(output));
    if (output.result === 'conflict') process.exitCode = 3;
    if (output.result === 'unverified') process.exitCode = 4;
  } catch (e) {
    const error = ['configuration', 'invalid_input', 'forbidden'].includes(e.message)
      ? e.message
      : e instanceof SyntaxError && !mode.includes('apply')
        ? 'invalid_input'
        : 'request_failed';
    console.log(JSON.stringify({ error }));
    process.exitCode = 1;
  }
}
