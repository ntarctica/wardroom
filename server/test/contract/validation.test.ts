// Done-when 8: invalid input is refused with a message and stores nothing; REST errors use the documented codes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askArgs, expectError, type Json, MISSING_ID, postAsk, project, useServer, x } from './harness.ts';

const server = useServer();
const JSON_TYPE = { 'content-type': 'application/json' };

/** Refuses an ask built from overrides and checks that nothing was stored for its project. */
async function refusedAsk(overrides: Json): Promise<void> {
  const p = project();
  const r = await server().callTool('ask', askArgs({ project: p, ...overrides }));
  assert.equal(r.isError, true, `not refused: ${JSON.stringify(overrides).slice(0, 80)}`);
  assert.equal(r.data, undefined);
  assert.ok(r.text.length > 0);
  assert.deepEqual(await server().itemsIn(p), []);
}

async function acceptedAsk(overrides: Json): Promise<Json> {
  const id = await postAsk(server(), { project: project(), ...overrides });
  return server().item(id);
}

const opt = (label: string, consequence = 'Something happens.') => ({ label, consequence });

test('text fields are trimmed and the limit applies after trimming', async () => {
  const p = project();
  const item = await acceptedAsk({ question: `   ${x(300)}   `, project: `  ${p}  ` });
  assert.equal(item.question, x(300));
  assert.equal(item.project, p);
});

test('project of 60 passes; 61 and blank are refused', async () => {
  assert.equal((await acceptedAsk({ project: x(60) })).project, x(60));
  const p = x(61);
  await server().refused('ask', askArgs({ project: p }));
  assert.deepEqual(await server().itemsIn(p), []);
  await server().refused('ask', askArgs({ project: '   ' }));
});

test('question 300 passes and 301 is refused', async () => {
  await acceptedAsk({ question: x(300) });
  await refusedAsk({ question: x(301) });
});

test('context 1000 passes and 1001 is refused', async () => {
  await acceptedAsk({ context: x(1000) });
  await refusedAsk({ context: x(1001) });
});

test('options need 2 to 4', async () => {
  await refusedAsk({ options: [opt('Only')] });
  await refusedAsk({ options: ['a', 'b', 'c', 'd', 'e'].map((l) => opt(l)) });
});

test('option label 120 and consequence 300 pass; 121 and 301 are refused', async () => {
  await acceptedAsk({ options: [opt(x(120), x(300)), opt('Other')] });
  await refusedAsk({ options: [opt(x(121)), opt('Other')] });
  await refusedAsk({ options: [opt('One', x(301)), opt('Other')] });
});

test('a recommendation naming an option that does not exist is refused', async () => {
  await refusedAsk({ recommendation: { option: 'c', reason: 'No such option.' } });
});

test('recommendation reason 500 passes and 501 is refused', async () => {
  await acceptedAsk({ recommendation: { option: 'b', reason: x(500) } });
  await refusedAsk({ recommendation: { option: 'b', reason: x(501) } });
});

test('evidence accepts 10 entries of 500; 11 entries or 501 characters are refused', async () => {
  assert.equal((await acceptedAsk({ evidence: Array(10).fill(x(500)) })).evidence.length, 10);
  await refusedAsk({ evidence: Array(11).fill('Seen.') });
  await refusedAsk({ evidence: [x(501)] });
});

test('unknowns 1000 passes and 1001 is refused', async () => {
  await acceptedAsk({ unknowns: x(1000) });
  await refusedAsk({ unknowns: x(1001) });
});

test('ifUnanswered is required; 500 passes and 501 is refused', async () => {
  await acceptedAsk({ ifUnanswered: x(500) });
  await refusedAsk({ ifUnanswered: undefined });
  await refusedAsk({ ifUnanswered: '  ' });
  await refusedAsk({ ifUnanswered: x(501) });
});

test('ask risk is required and must be low or high', async () => {
  await refusedAsk({ risk: undefined });
  await refusedAsk({ risk: 'medium' });
});

test('fields with no default are required', async () => {
  await refusedAsk({ question: undefined });
  await refusedAsk({ context: undefined });
  await refusedAsk({ options: undefined });
  await refusedAsk({ recommendation: undefined });
});

test('a field of the wrong type is refused', async () => {
  await refusedAsk({ question: 42 });
  await refusedAsk({ evidence: 'one string' });
});

test('unknown argument keys are ignored', async () => {
  const item = await acceptedAsk({ colour: 'blue' });
  assert.equal(item.colour, undefined);
});

test('unknown REST body keys are ignored', async () => {
  const id = await postAsk(server(), { project: project() });
  const item = await server().act(id, 'answer', { choice: 'a', colour: 'blue' });
  assert.equal(item.state, 'answered');
});

for (const body of ['not json', '[1, 2]', '"text"', 'null']) {
  test(`a REST body ${body} that is not a JSON object is 400 invalid`, async () => {
    const id = await postAsk(server(), { project: project() });
    await expectError(await server().request('POST', `/api/v1/items/${id}/answer`, body, JSON_TYPE), 400, 'invalid');
    await expectError(await server().request('POST', '/api/v1/ideas', body, JSON_TYPE), 400, 'invalid');
  });
}

test('a body that is not a JSON object is checked before a missing item', async () => {
  await postAsk(server(), { project: project() });
  const res = await server().request('POST', `/api/v1/items/${MISSING_ID}/answer`, '[]', JSON_TYPE);
  await expectError(res, 400, 'invalid');
});

test('an invalid field error message names the field', async () => {
  const id = await postAsk(server(), { project: project() });
  const res = await server().post(`/api/v1/items/${id}/feedback`, { mark: 'great' });
  await expectError(res, 400, 'invalid');
  assert.match(res.body.error.message, /mark/);
});

for (const [method, path] of [
  ['POST', '/api/v1/briefing'],
  ['DELETE', '/api/v1/briefing'],
  ['PUT', '/api/v1/ideas'],
  ['GET', '/api/v1/ideas'],
  ['POST', '/api/v1/contributor'],
] as const) {
  test(`${method} ${path} is 405 method_not_allowed`, async () => {
    await server().briefing();
    const res =
      method === 'POST' || method === 'PUT'
        ? await server().request(method, path, '{}', JSON_TYPE)
        : await server().request(method, path);
    await expectError(res, 405, 'method_not_allowed');
  });
}

for (const action of ['answer', 'reverse', 'review', 'feedback']) {
  test(`GET /api/v1/items/{id}/${action} is 405 method_not_allowed`, async () => {
    const id = await postAsk(server(), { project: project() });
    await expectError(await server().get(`/api/v1/items/${id}/${action}`), 405, 'method_not_allowed');
  });
}

test('DELETE of an item is 405 method_not_allowed', async () => {
  const id = await postAsk(server(), { project: project() });
  await expectError(await server().request('DELETE', `/api/v1/items/${id}`), 405, 'method_not_allowed');
  assert.equal((await server().item(id)).id, id);
});

test('an item id that is not well formed is 404 not_found', async () => {
  await postAsk(server(), { project: project() });
  await expectError(await server().get('/api/v1/items/not-an-id'), 404, 'not_found');
  await expectError(await server().get('/api/v1/items/itm_ABCDEF0123456789'), 404, 'not_found');
});

test('an idea id is not an item: 404 not_found', async () => {
  const idea = await server().idea('An idea.');
  await expectError(await server().get(`/api/v1/items/${idea.id}`), 404, 'not_found');
});
