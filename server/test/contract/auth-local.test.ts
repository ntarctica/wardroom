// Done-when 8: local mode needs no credentials and keeps the Host and Origin checks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { get, post } from './auth-helpers.ts';
import { askArgs, expectError, MISSING_ID, project, useServer } from './harness.ts';

const server = useServer({ mode: 'local' });
const GARBAGE = { token: 'wdd_not-a-real-token' };

test('local mode needs no credentials, and ignores an Authorization header', async () => {
  assert.equal((await get(server(), '/api/v1/briefing')).status, 200);
  assert.equal((await get(server(), '/api/v1/briefing', GARBAGE)).status, 200);
  const r = await server().tool('update', { project: project(), summary: 'Done.' }, 'agent=Local%20Agent');
  assert.equal((await server().item(r.id)).agent, 'Local Agent');
});

test('local mode with a non-local Host is still 403 forbidden_host, with or without a token', async () => {
  const headers = { host: 'wardroom.example.workers.dev' };
  await expectError(await get(server(), '/api/v1/briefing', { headers }), 403, 'forbidden_host');
  await expectError(await get(server(), '/api/v1/briefing', { ...GARBAGE, headers }), 403, 'forbidden_host');
});

test('local mode still refuses a non-local Origin', async () => {
  await expectError(
    await get(server(), '/api/v1/briefing', { headers: { origin: 'https://evil.example' } }),
    403,
    'forbidden_origin',
  );
});

test('local mode: the authentication endpoints are 404', async () => {
  for (const [method, path] of [
    ['POST', '/api/v1/setup'],
    ['POST', '/api/v1/join'],
    ['GET', '/api/v1/me'],
    ['GET', '/api/v1/people'],
    ['GET', '/api/v1/invitations'],
    ['POST', '/api/v1/invitations'],
    ['POST', '/api/v1/agent-keys'],
    ['GET', `/api/v1/items/${MISSING_ID}/challenge`],
  ] as const) {
    const res = method === 'GET' ? await get(server(), path) : await post(server(), path, {});
    await expectError(res, 404, 'not_found');
  }
});

test('local mode: a high-risk answer needs no signature', async () => {
  const id = await server().tool('ask', askArgs({ project: project(), risk: 'high' }));
  const answered = await server().act(id.id, 'answer', { choice: 'a' });
  assert.equal(answered.state, 'answered');
});
