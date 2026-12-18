// Done-when 5: agent keys post and read over MCP, never call /api/v1, label items, and scope retry keys.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentKey, expectUnauthorized, get, KEY_ID, ok, post, rpc, tool, useWorkspace } from './auth-helpers.ts';
import { askArgs, expectError, type Json, project, proposeArgs, tellArgs, updateArgs } from './harness.ts';

const { server, ws } = useWorkspace();
const AGENT_KEY_FIELDS = ['createdAt', 'createdByDevice', 'id', 'label', 'lastUsedAt', 'revokedAt'];

test('an owner creates an agent key and sees the key once', async () => {
  const created = await agentKey(server(), ws().owner, "Claude Code on Sam's Mac");
  assert.deepEqual(Object.keys(created).sort(), [...AGENT_KEY_FIELDS, 'key'].sort());
  assert.match(created.id, KEY_ID);
  assert.equal(created.label, "Claude Code on Sam's Mac");
  assert.equal(created.lastUsedAt, null);
  assert.equal(created.revokedAt, null);
  const people = (await ok(server(), '/api/v1/people', ws().owner)).people;
  const mine = people.find((p: Json) => p.id === ws().owner.person.id);
  const listed = mine.agentKeys.find((k: Json) => k.id === created.id);
  assert.deepEqual(Object.keys(listed).sort(), AGENT_KEY_FIELDS);
  assert.equal(JSON.stringify(people).includes(created.key), false);
});

test('an agent key label is 1 to 60 characters', async () => {
  const token = ws().owner.token;
  for (const label of ['', '   ', 'x'.repeat(61)]) {
    await expectError(await post(server(), '/api/v1/agent-keys', { label }, { token }), 400, 'invalid');
  }
  await expectError(await post(server(), '/api/v1/agent-keys', {}, { token }), 400, 'invalid');
  await agentKey(server(), ws().owner, 'x'.repeat(60));
});

test('a contributor cannot create an agent key', async () => {
  const res = await post(server(), '/api/v1/agent-keys', { label: 'Mine' }, { token: ws().contributor.token });
  await expectError(res, 403, 'forbidden_role');
});

test('an agent key can call every MCP tool', async () => {
  const key = ws().key;
  const init = await rpc(server(), key, 'initialize', { protocolVersion: '2025-06-18' });
  assert.equal(init.status, 200, init.text);
  const p = project();
  const ask = await tool(server(), key, 'ask', askArgs({ project: p }));
  await tool(server(), key, 'tell', tellArgs({ project: p }));
  await tool(server(), key, 'update', updateArgs({ project: p }));
  const idea = await post(server(), '/api/v1/ideas', { text: 'An idea.' }, { token: ws().owner.token });
  assert.equal(idea.status, 201, idea.text);
  await tool(server(), key, 'propose', proposeArgs([idea.body.id]));
  const ideas = await tool(server(), key, 'ideas', {});
  assert.ok(ideas.ideas.some((i: Json) => i.id === idea.body.id));
  const waited = await tool(server(), key, 'wait', { id: ask.id, timeoutSeconds: 1 });
  assert.equal(waited.done, false);
});

test("the key's label becomes the item's agent; the agent query parameter is ignored", async () => {
  const created = await agentKey(server(), ws().owner, 'Codex on the build box');
  const plain = await tool(server(), created.key, 'ask', askArgs({ project: project() }));
  const queried = await tool(server(), created.key, 'ask', askArgs({ project: project() }), 'agent=Someone%20Else');
  for (const id of [plain.id, queried.id]) {
    assert.equal((await ok(server(), `/api/v1/items/${id}`, ws().owner)).agent, 'Codex on the build box');
  }
});

test('retry keys are scoped to the agent key', async () => {
  const other = (await agentKey(server(), ws().owner, 'Second agent')).key;
  const retryKey = `shared-${project()}`;
  const p = project();
  const first = await tool(server(), ws().key, 'update', { ...updateArgs({ project: p }), retryKey });
  const again = await tool(server(), ws().key, 'update', { ...updateArgs({ project: p }), retryKey });
  const second = await tool(server(), other, 'update', { ...updateArgs({ project: p }), retryKey });
  assert.deepEqual(again, first);
  assert.notEqual(second.id, first.id);
  const otherAgain = await tool(server(), other, 'update', { ...updateArgs({ project: p }), retryKey });
  assert.deepEqual(otherAgain, second);
});

test('an agent key cannot call /api/v1, a device token cannot call /mcp', async () => {
  expectUnauthorized(await get(server(), '/api/v1/briefing', { token: ws().key }));
  expectUnauthorized(await get(server(), '/api/v1/contributor', { token: ws().key }));
  expectUnauthorized(await post(server(), '/api/v1/ideas', { text: 'An idea.' }, { token: ws().key }));
  expectUnauthorized(await rpc(server(), ws().owner.token, 'tools/list'));
});

test('an agent key sees the same six tools, none of which answers', async () => {
  const list = await rpc(server(), ws().key, 'tools/list');
  assert.deepEqual(list.body.result.tools.map((t: Json) => t.name).sort(), [
    'ask',
    'ideas',
    'propose',
    'tell',
    'update',
    'wait',
  ]);
});
