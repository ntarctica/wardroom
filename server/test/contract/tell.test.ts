// Done-when 3: a low-risk tell appears under Decided without you and can be reversed; a high-risk tell is refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertFlat,
  expectError,
  ID,
  MISSING_ID,
  postAsk,
  postTell,
  project,
  TIME,
  tellArgs,
  useServer,
  withServer,
  x,
} from './harness.ts';

const server = useServer();

test('tell returns a new item id in state active', async () => {
  const r = await server().tool('tell', tellArgs({ project: project() }));
  assert.match(r.id, ID);
  assert.deepEqual(r, { id: r.id, state: 'active' });
});

test('a tell item has the tell fields with defaults', async () => {
  const p = project();
  const id = await postTell(server(), { project: p });
  const item = await server().item(id);
  assertFlat(item, 'tell');
  assert.equal(item.project, p);
  assert.equal(item.risk, 'low');
  assert.equal(item.state, 'active');
  assert.equal(item.decision, 'Store times in UTC.');
  assert.deepEqual(item.rejected, []);
  assert.equal(item.reason, 'Avoids daylight saving bugs.');
  assert.equal(item.reversal, null);
  assert.deepEqual(item.feedback, []);
  assert.match(item.createdAt, TIME);
});

test('tell without risk defaults to low', async () => {
  const id = await postTell(server(), { project: project(), risk: undefined });
  assert.equal((await server().item(id)).risk, 'low');
});

test('tell stores rejected options', async () => {
  const id = await postTell(server(), { project: project(), rejected: ['Local time', 'Unix seconds'] });
  assert.deepEqual((await server().item(id)).rejected, ['Local time', 'Unix seconds']);
});

test('a low-risk tell appears under Decided without you', async () => {
  const id = await postTell(server(), { project: project() });
  const b = await server().briefing();
  assert.deepEqual(
    b.decidedWithoutYou.find((i: { id: string }) => i.id === id),
    await server().item(id),
  );
});

test('a high-risk tell is refused and stores nothing', async () => {
  const p = project();
  await server().refused('tell', tellArgs({ project: p, risk: 'high' }));
  assert.deepEqual(await server().itemsIn(p), []);
});

test('reversing a tell sets reversed with the text and keeps it under Decided without you', async () => {
  const id = await postTell(server(), { project: project() });
  const item = await server().act(id, 'reverse', { text: '  Use local time.  ' });
  assertFlat(item, 'tell');
  assert.equal(item.state, 'reversed');
  assert.equal(item.reversal.text, 'Use local time.');
  assert.match(item.reversal.at, TIME);
  const b = await server().briefing();
  assert.deepEqual(
    b.decidedWithoutYou.find((i: { id: string }) => i.id === id),
    item,
  );
});

test('reversing without text stores an empty text', async () => {
  const id = await postTell(server(), { project: project() });
  assert.equal((await server().act(id, 'reverse', {})).reversal.text, '');
});

test('reverse text of 2000 characters passes and 2001 is 400', async () => {
  const a = await postTell(server(), { project: project() });
  assert.equal((await server().act(a, 'reverse', { text: x(2000) })).reversal.text.length, 2000);
  const b = await postTell(server(), { project: project() });
  await expectError(await server().post(`/api/v1/items/${b}/reverse`, { text: x(2001) }), 400, 'invalid');
  assert.equal((await server().item(b)).state, 'active');
});

test('reversing a reversed tell is 409 not_active', async () => {
  const id = await postTell(server(), { project: project() });
  await server().act(id, 'reverse', {});
  await expectError(await server().post(`/api/v1/items/${id}/reverse`, {}), 409, 'not_active');
});

test('reversing an ask is 409 wrong_kind', async () => {
  const id = await postAsk(server(), { project: project() });
  await expectError(await server().post(`/api/v1/items/${id}/reverse`, {}), 409, 'wrong_kind');
});

test('reversing a missing item is 404 not_found', async () => {
  await postTell(server(), { project: project() });
  await expectError(await server().post(`/api/v1/items/${MISSING_ID}/reverse`, {}), 404, 'not_found');
});

test('rejected accepts 4 entries of 300 and refuses a fifth or a 301-character entry', async () => {
  await postTell(server(), { project: project(), rejected: Array(4).fill(x(300)) });
  const p = project();
  await server().refused('tell', tellArgs({ project: p, rejected: Array(5).fill('No.') }));
  await server().refused('tell', tellArgs({ project: p, rejected: [x(301)] }));
  assert.deepEqual(await server().itemsIn(p), []);
});

test('decision 300 passes and 301 is refused; reason 500 passes and 501 is refused', async () => {
  await postTell(server(), { project: project(), decision: x(300), reason: x(500) });
  const p = project();
  await server().refused('tell', tellArgs({ project: p, decision: x(301) }));
  await server().refused('tell', tellArgs({ project: p, reason: x(501) }));
  assert.deepEqual(await server().itemsIn(p), []);
});

test('Decided without you lists tells newest first, at most 50', async () => {
  // docs/api.md is ambiguous here: "newest" read as newest createdAt, so reversing a tell does not move it.
  await withServer(async (s) => {
    const ids: string[] = [];
    for (let n = 0; n < 51; n += 1) ids.push(await postTell(s, { project: `p${n % 3}`, decision: `Decision ${n}.` }));
    await s.act(ids[10] as string, 'reverse', {});
    const b = await s.briefing();
    assert.deepEqual(
      b.decidedWithoutYou.map((i: { id: string }) => i.id),
      ids.slice(1).reverse(),
    );
  });
});
