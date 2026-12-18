// Done-when 3 and 8: credentials on /api/v1 and /mcp, 401 with WWW-Authenticate, Origin, /.well-known, check order.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expectUnauthorized, get, joinRequest, ok, post, rpc, setupRequest, useWorkspace } from './auth-helpers.ts';
import { expectError, MISSING_ID } from './harness.ts';

const { server, ws } = useWorkspace();
const FAKE_TOKEN = `wdd_${'A'.repeat(43)}`;
const FAKE_KEY = `wda_${'A'.repeat(43)}`;

const PATHS: [string, string][] = [
  ['GET', '/api/v1/briefing'],
  ['GET', '/api/v1/me'],
  ['GET', '/api/v1/contributor'],
  ['GET', `/api/v1/items/${MISSING_ID}`],
  ['GET', `/api/v1/items/${MISSING_ID}/challenge`],
  ['POST', `/api/v1/items/${MISSING_ID}/answer`],
  ['POST', '/api/v1/ideas'],
  ['GET', '/api/v1/people'],
  ['GET', '/api/v1/invitations'],
  ['POST', '/api/v1/invitations'],
  ['POST', '/api/v1/agent-keys'],
  ['GET', '/api/v1/no-such-route'],
];

function call(method: string, path: string, token?: string) {
  const options = token === undefined ? {} : { token };
  return method === 'GET' ? get(server(), path, options) : post(server(), path, {}, options);
}

for (const [method, path] of PATHS) {
  test(`${method} ${path} without a device token is 401 with WWW-Authenticate: Bearer`, async () => {
    expectUnauthorized(await call(method, path), `${method} ${path}`);
  });
}

test('an unknown device token is 401', async () => {
  expectUnauthorized(await call('GET', '/api/v1/briefing', FAKE_TOKEN));
  expectUnauthorized(await call('GET', '/api/v1/briefing', 'wdd_short'));
});

test('a scheme other than Bearer, or no scheme, is 401', async () => {
  const token = ws().owner.token;
  for (const authorization of [`Basic ${token}`, `Token ${token}`, token, 'Bearer', 'Bearer ']) {
    const res = await server().request('GET', '/api/v1/briefing', undefined, { authorization });
    expectUnauthorized(res, authorization);
  }
});

test('a valid device token reaches the API', async () => {
  await ok(server(), '/api/v1/briefing', ws().owner);
});

test('an agent key cannot call /api/v1', async () => {
  expectUnauthorized(await call('GET', '/api/v1/briefing', ws().key));
  expectUnauthorized(await call('POST', '/api/v1/ideas', ws().key));
});

test('/mcp without an agent key is 401 with WWW-Authenticate: Bearer and the REST error body', async () => {
  expectUnauthorized(await rpc(server(), undefined, 'initialize', { protocolVersion: '2025-06-18' }));
  expectUnauthorized(await rpc(server(), undefined, 'tools/list'));
  expectUnauthorized(await rpc(server(), FAKE_KEY, 'tools/list'));
});

test('a device token cannot call /mcp', async () => {
  expectUnauthorized(await rpc(server(), ws().owner.token, 'tools/list'));
  expectUnauthorized(await rpc(server(), ws().contributor.token, 'ping'));
});

test('a valid agent key reaches /mcp', async () => {
  const res = await rpc(server(), ws().key, 'tools/list');
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.result.tools.length, 6);
});

for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server/mcp']) {
  test(`${path} is 404 with or without credentials, while /mcp without a key is 401`, async () => {
    expectUnauthorized(await rpc(server(), undefined, 'ping'));
    await expectError(await get(server(), path), 404, 'not_found');
    await expectError(await get(server(), path, { token: ws().owner.token }), 404, 'not_found');
  });
}

test('a path outside /mcp and /api/v1 is 404 without credentials', async () => {
  expectUnauthorized(await call('GET', '/api/v1/briefing'));
  await expectError(await get(server(), '/'), 404, 'not_found');
  await expectError(await get(server(), '/api/v2/briefing'), 404, 'not_found');
});

for (const origin of ['http://localhost', 'http://localhost:5173', 'https://evil.example', 'null']) {
  test(`hosted: Origin ${origin} is 403 forbidden_origin, even with valid credentials`, async () => {
    const owner = ws().owner;
    await ok(server(), '/api/v1/briefing', owner);
    const headers = { origin };
    await expectError(
      await get(server(), '/api/v1/briefing', { token: owner.token, headers }),
      403,
      'forbidden_origin',
    );
    await expectError(await get(server(), '/api/v1/briefing', { headers }), 403, 'forbidden_origin');
    const mcp = await server().request('POST', '/mcp', '{"jsonrpc":"2.0","id":1,"method":"ping"}', {
      'content-type': 'application/json',
      authorization: `Bearer ${ws().key}`,
      origin,
    });
    await expectError(mcp, 403, 'forbidden_origin');
    await expectError((await setupRequest(server(), {}, { headers })).res, 403, 'forbidden_origin');
    await expectError((await joinRequest(server(), 'ABCDEFGH', {}, { headers })).res, 403, 'forbidden_origin');
  });
}

test('hosted: there is no Host check', async () => {
  const res = await get(server(), '/api/v1/briefing', {
    token: ws().owner.token,
    headers: { host: 'wardroom.example.workers.dev' },
  });
  assert.equal(res.status, 200, res.text);
});

test('the credential is checked before the route: an unknown path is 401 without a token, 404 with one', async () => {
  expectUnauthorized(await call('GET', '/api/v1/no-such-route'));
  await expectError(await call('GET', '/api/v1/no-such-route', ws().owner.token), 404, 'not_found');
});

test('the credential is checked before Content-Type', async () => {
  const body = '{"text":"An idea."}';
  const plain = { 'content-type': 'text/plain' };
  expectUnauthorized(await server().request('POST', '/api/v1/ideas', body, plain));
  const withToken = { ...plain, authorization: `Bearer ${ws().owner.token}` };
  await expectError(await server().request('POST', '/api/v1/ideas', body, withToken), 415, 'unsupported_media_type');
});

test('setup and join need no credential', async () => {
  await expectError((await joinRequest(server(), 'ZZZZZZZZ')).res, 403, 'invalid_code');
  await expectError((await setupRequest(server(), { code: 'wrong-setup-code-0123456789' })).res, 403, 'invalid_code');
});

test('setup and join check Content-Type', async () => {
  const res = await server().request('POST', '/api/v1/join', '{}', { 'content-type': 'text/plain' });
  await expectError(res, 415, 'unsupported_media_type');
});
