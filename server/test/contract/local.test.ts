// Local-only checks: Host, Origin and Content-Type, on /mcp and /api/v1/* alike, before anything else.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expectError, MISSING_ID, type Res, useServer } from './harness.ts';

const server = useServer();
const JSON_TYPE = { 'content-type': 'application/json' };
const PING = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });

function briefingWith(headers: Record<string, string>): Promise<Res> {
  return server().request('GET', '/api/v1/briefing', undefined, headers);
}

function mcpWith(headers: Record<string, string>): Promise<Res> {
  return server().request('POST', '/mcp', PING, { ...JSON_TYPE, ...headers });
}

for (const host of ['localhost', 'localhost:8787', '127.0.0.1', '127.0.0.1:9000', '[::1]', '[::1]:8787']) {
  test(`Host ${host} is accepted`, async () => {
    assert.equal((await briefingWith({ host })).status, 200);
    assert.equal((await mcpWith({ host })).status, 200);
  });
}

for (const host of ['example.com', 'wardroom.local:8787', '192.168.1.10', 'localhost.example.com']) {
  test(`Host ${host} is 403 forbidden_host on REST and MCP`, async () => {
    assert.equal((await briefingWith({})).status, 200);
    await expectError(await briefingWith({ host }), 403, 'forbidden_host');
    await expectError(await mcpWith({ host }), 403, 'forbidden_host');
  });
}

for (const origin of ['http://localhost', 'http://localhost:5173', 'http://127.0.0.1:3000', 'http://[::1]:8080']) {
  test(`Origin ${origin} is accepted`, async () => {
    assert.equal((await briefingWith({ origin })).status, 200);
    assert.equal((await mcpWith({ origin })).status, 200);
  });
}

for (const origin of ['https://evil.example', 'http://evil.example', 'https://localhost', 'null']) {
  test(`Origin ${origin} is 403 forbidden_origin on REST and MCP`, async () => {
    assert.equal((await briefingWith({})).status, 200);
    await expectError(await briefingWith({ origin }), 403, 'forbidden_origin');
    await expectError(await mcpWith({ origin }), 403, 'forbidden_origin');
  });
}

test('a POST without Content-Type is 415 unsupported_media_type on REST and MCP', async () => {
  assert.equal((await briefingWith({})).status, 200);
  await expectError(
    await server().request('POST', '/api/v1/ideas', '{"text":"An idea."}'),
    415,
    'unsupported_media_type',
  );
  await expectError(await server().request('POST', '/mcp', PING), 415, 'unsupported_media_type');
});

test('a POST with Content-Type text/plain is 415 unsupported_media_type', async () => {
  assert.equal((await briefingWith({})).status, 200);
  const plain = { 'content-type': 'text/plain' };
  await expectError(
    await server().request('POST', '/api/v1/ideas', '{"text":"An idea."}', plain),
    415,
    'unsupported_media_type',
  );
  await expectError(await server().request('POST', '/mcp', PING, plain), 415, 'unsupported_media_type');
});

test('a POST with Content-Type application/json and a charset is accepted', async () => {
  const type = { 'content-type': 'application/json; charset=utf-8' };
  const res = await server().request('POST', '/api/v1/ideas', '{"text":"An idea."}', type);
  assert.equal(res.status, 201);
  assert.equal((await server().request('POST', '/mcp', PING, type)).status, 200);
});

test('a forbidden Host is refused before a missing item is looked up', async () => {
  assert.equal((await briefingWith({})).status, 200);
  const res = await server().request('GET', `/api/v1/items/${MISSING_ID}`, undefined, { host: 'example.com' });
  await expectError(res, 403, 'forbidden_host');
});

test('a wrong Content-Type is refused before the body is parsed', async () => {
  assert.equal((await briefingWith({})).status, 200);
  const res = await server().request('POST', `/api/v1/items/${MISSING_ID}/answer`, 'not json', {
    'content-type': 'text/plain',
  });
  await expectError(res, 415, 'unsupported_media_type');
});

test('a forbidden Host is refused before a forbidden Origin', async () => {
  assert.equal((await briefingWith({})).status, 200);
  await expectError(await briefingWith({ host: 'example.com', origin: 'http://evil.example' }), 403, 'forbidden_host');
});
