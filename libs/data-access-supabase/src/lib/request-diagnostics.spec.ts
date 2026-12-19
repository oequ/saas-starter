import { expect, test, vi } from 'vitest';
import { diagnosticFetch } from './request-diagnostics';

const id = '019a689c-8df0-72a1-b736-5d4cb438b343';

test('reports sanitized metadata without reading the body or retrying', async () => {
  const sink = vi.fn();
  const response = new Response('private response', {status: 403, headers: {'sb-request-id': id}});
  const send = vi.fn(async () => response);
  const input = new Request('https://private.invalid/auth/v1/token?password=hidden');
  const init = {headers: {Authorization: 'secret'}};
  const result = await diagnosticFetch(sink, send)(input, init);
  expect(send).toHaveBeenCalledExactlyOnceWith(input, init);
  expect(result).toBe(response);
  expect(result.bodyUsed).toBe(false);
  expect(sink).toHaveBeenCalledExactlyOnceWith({
    service: 'auth', status: 403, requestId: id,
    at: expect.any(String), durationMs: expect.any(Number),
  });
});

test('missing or malformed gateway identifiers stay null, successes are silent', async () => {
  const sink = vi.fn();
  for (const status of [200, 400, 503]) {
    const response = new Response('', {status, headers: status === 400 ? {'sb-request-id': 'secret'} : {}});
    await diagnosticFetch(sink, async () => response)(new URL('https://example.org/rest/v1/private'));
  }
  expect(sink.mock.calls.map(([e]) => [e.service,e.status,e.requestId])).toEqual([
    ['rest',400,null], ['rest',503,null],
  ]);
});

test('preserves network rejection and tolerates broken reporters', async () => {
  const reason = new Error('private');
  const sink = vi.fn(() => { throw new Error('sink'); });
  const call = diagnosticFetch(sink, async () => { throw reason; });
  await expect(call('/functions/v1/test')).rejects.toBe(reason);
  expect(sink).toHaveBeenCalledWith(expect.objectContaining({service:'functions',status:null,requestId:null}));
  const failed = new Response('', {status: 500});
  expect(await diagnosticFetch(async () => { throw reason; }, async () => failed)('/')).toBe(failed);
});
