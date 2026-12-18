// Done-when 1: an MCP client can initialize, list six tools and call them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askArgs, ID, project, useServer, x } from './harness.ts';

const server = useServer();

for (const version of ['2025-03-26', '2025-06-18', '2025-11-25']) {
  test(`initialize echoes the supported protocol version ${version}`, async () => {
    const res = await server().rpc('initialize', {
      protocolVersion: version,
      capabilities: {},
      clientInfo: { name: 'contract', version: '1' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.protocolVersion, version);
  });
}

test('initialize answers 2025-06-18 to an unsupported protocol version', async () => {
  const res = await server().rpc('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'contract', version: '1' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.result.protocolVersion, '2025-06-18');
});

test('initialize returns tools capability, server info and instructions', async () => {
  const res = await server().rpcMessage({
    jsonrpc: '2.0',
    id: 7,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'contract', version: '1' } },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /application\/json/);
  assert.equal(res.body.jsonrpc, '2.0');
  assert.equal(res.body.id, 7);
  const r = res.body.result;
  assert.deepEqual(r.capabilities, { tools: {} });
  assert.equal(r.serverInfo.name, 'wardroom');
  assert.equal(typeof r.serverInfo.version, 'string');
  assert.equal(typeof r.instructions, 'string');
  assert.ok(r.instructions.length > 0);
});

test('a response carries the request id, string ids included', async () => {
  const res = await server().rpcMessage({ jsonrpc: '2.0', id: 'abc-1', method: 'ping' });
  assert.equal(res.status, 200);
  assert.equal(res.body.jsonrpc, '2.0');
  assert.equal(res.body.id, 'abc-1');
});

test('a notification is answered with 202 and no body', async () => {
  await server().rpc('ping');
  const res = await server().rpcMessage({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(res.status, 202);
  assert.equal(res.text, '');
});

test('ping returns an empty result', async () => {
  const res = await server().rpc('ping');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.result, {});
});

test('tools/list returns the six tools, each with an object input schema', async () => {
  const res = await server().rpc('tools/list', {});
  assert.equal(res.status, 200);
  const tools = res.body.result.tools;
  assert.deepEqual(tools.map((t: { name: string }) => t.name).sort(), [
    'ask',
    'ideas',
    'propose',
    'tell',
    'update',
    'wait',
  ]);
  for (const t of tools) {
    assert.equal(typeof t.inputSchema, 'object', t.name);
    assert.equal(t.inputSchema.type, 'object', t.name);
  }
});

test('tools/call returns structuredContent and the same JSON as text content', async () => {
  const r = await server().callTool('ask', askArgs({ project: project() }));
  assert.equal(r.isError, false);
  assert.match(r.data.id, ID);
  assert.equal(r.data.state, 'open');
  assert.equal(r.result.content.length, 1);
  assert.equal(r.result.content[0].type, 'text');
  assert.deepEqual(JSON.parse(r.text), r.data);
});

test('a refused tools/call is a result with isError and a text naming the problem', async () => {
  const res = await server().rpc('tools/call', { name: 'tell', arguments: { project: project() } });
  assert.equal(res.status, 200);
  assert.equal(res.body.error, undefined);
  const r = res.body.result;
  assert.equal(r.isError, true);
  assert.equal(r.content[0].type, 'text');
  assert.ok(r.content[0].text.length > 0);
});

test('an unknown method is error -32601 with HTTP 200', async () => {
  const res = await server().rpc('resources/list', {});
  assert.equal(res.status, 200);
  assert.equal(res.body.error.code, -32601);
  assert.equal(res.body.result, undefined);
});

test('an unknown tool name is error -32602', async () => {
  const res = await server().rpc('tools/call', { name: 'answer', arguments: {} });
  assert.equal(res.status, 200);
  assert.equal(res.body.error.code, -32602);
});

test('a tools/call without a name is error -32602', async () => {
  const res = await server().rpc('tools/call', { arguments: {} });
  assert.equal(res.body.error.code, -32602);
});

test('a tools/call whose params is not an object is error -32602', async () => {
  const res = await server().rpc('tools/call', ['update']);
  assert.equal(res.body.error.code, -32602);
});

test('a tools/call whose arguments are not an object is error -32602', async () => {
  const res = await server().rpc('tools/call', { name: 'update', arguments: 'summary' });
  assert.equal(res.body.error.code, -32602);
});

test('a tools/call without arguments is a tool result, not a protocol error', async () => {
  const res = await server().rpc('tools/call', { name: 'update' });
  assert.equal(res.status, 200);
  assert.equal(res.body.error, undefined);
  assert.equal(res.body.result.isError, true);
  assert.equal(res.body.result.structuredContent, undefined);
});

test('arguments with wrong contents are an isError result without structuredContent', async () => {
  const res = await server().rpc('tools/call', { name: 'update', arguments: { project: project(), summary: 42 } });
  assert.equal(res.status, 200);
  assert.equal(res.body.error, undefined);
  assert.equal(res.body.result.isError, true);
  assert.equal(res.body.result.structuredContent, undefined);
  assert.ok(res.body.result.content[0].text.length > 0);
});

test('a body that is not JSON is error -32700 with HTTP 400 and id null', async () => {
  const res = await server().request('POST', '/mcp', '{"jsonrpc": "2.0",', { 'content-type': 'application/json' });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, -32700);
  assert.equal(res.body.id, null);
});

test('a JSON array is error -32600 with id null', async () => {
  const res = await server().rpcMessage([{ jsonrpc: '2.0', id: 1, method: 'ping' }]);
  assert.equal(res.status, 200);
  assert.equal(res.body.error.code, -32600);
  assert.equal(res.body.id, null);
});

test('JSON that is not a JSON-RPC message is error -32600 with id null', async () => {
  const res = await server().rpcMessage({ hello: 'world' });
  assert.equal(res.status, 200);
  assert.equal(res.body.error.code, -32600);
  assert.equal(res.body.id, null);
});

test('a JSON-RPC response sent by the client is answered with 202 and no body', async () => {
  await server().rpc('ping');
  const res = await server().rpcMessage({ jsonrpc: '2.0', id: 3, result: {} });
  assert.equal(res.status, 202);
  assert.equal(res.text, '');
});

test('GET /mcp answers 405', async () => {
  await server().rpc('ping');
  assert.equal((await server().get('/mcp')).status, 405);
});

test('DELETE /mcp answers 405', async () => {
  await server().rpc('ping');
  assert.equal((await server().request('DELETE', '/mcp')).status, 405);
});

async function agentOf(query: string | undefined): Promise<string> {
  const r = await server().tool('update', { project: project(), summary: 'Done.' }, query);
  return (await server().item(r.id)).agent;
}

test('the agent query parameter becomes the posted item agent', async () => {
  assert.equal(await agentOf('agent=Claude%20Code'), 'Claude Code');
});

test('the agent label is trimmed', async () => {
  assert.equal(await agentOf('agent=%20%20Codex%20%20'), 'Codex');
});

test('an agent label of 60 characters is kept and 61 becomes "Agent"', async () => {
  assert.equal(await agentOf(`agent=${x(60)}`), x(60));
  assert.equal(await agentOf(`agent=${x(61)}`), 'Agent');
});

test('an empty agent label becomes "Agent"', async () => {
  assert.equal(await agentOf('agent=%20'), 'Agent');
});

test('an item posted without the agent parameter has agent "Agent"', async () => {
  assert.equal(await agentOf(undefined), 'Agent');
});
