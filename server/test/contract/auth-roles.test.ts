// Done-when 4: what contributors may do, and the order of credential, role and item checks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  expectUnauthorized,
  get,
  newPerson,
  ok,
  post,
  postAskWith,
  type Session,
  tool,
  useWorkspace,
} from './auth-helpers.ts';
import { expectError, type Json, MISSING_ID, project, proposeArgs, tellArgs, updateArgs } from './harness.ts';

const { server, ws } = useWorkspace();

function as(who: Session) {
  return {
    get: (path: string) => get(server(), path, { token: who.token }),
    post: (path: string, body: unknown) => post(server(), path, body, { token: who.token }),
  };
}

async function idea(who: Session, text: string): Promise<Json> {
  const res = await as(who).post('/api/v1/ideas', { text });
  assert.equal(res.status, 201, res.text);
  return res.body;
}

const OWNER_ONLY: [string, string, unknown][] = [
  ['GET', '/api/v1/briefing', undefined],
  ['GET', '/api/v1/invitations', undefined],
  ['GET', '/api/v1/people', undefined],
  ['POST', '/api/v1/invitations', { kind: 'person', role: 'contributor' }],
  ['POST', '/api/v1/agent-keys', { label: 'Mine' }],
  ['POST', '/api/v1/people/per_0000000000000000/revoke', {}],
  ['POST', '/api/v1/devices/dev_0000000000000000/revoke', {}],
  ['POST', '/api/v1/agent-keys/key_0000000000000000/revoke', {}],
  ['POST', '/api/v1/invitations/inv_0000000000000000/revoke', {}],
  ['POST', `/api/v1/items/${MISSING_ID}/reverse`, {}],
  ['POST', `/api/v1/items/${MISSING_ID}/review`, { action: 'approve', version: 1 }],
  ['POST', `/api/v1/items/${MISSING_ID}/feedback`, { mark: 'unclear' }],
];

for (const [method, path, body] of OWNER_ONLY) {
  test(`a contributor gets 403 forbidden_role for ${method} ${path}`, async () => {
    const c = as(ws().contributor);
    const res = method === 'GET' ? await c.get(path) : await c.post(path, body);
    await expectError(res, 403, 'forbidden_role');
  });
}

test('the route role is checked before a missing item; the owner gets the 404', async () => {
  for (const action of ['reverse', 'feedback']) {
    const path = `/api/v1/items/${MISSING_ID}/${action}`;
    const body = action === 'feedback' ? { mark: 'unclear' } : {};
    await expectError(await as(ws().contributor).post(path, body), 403, 'forbidden_role');
    await expectError(await as(ws().owner).post(path, body), 404, 'not_found');
    expectUnauthorized(await post(server(), path, body));
  }
});

test('a contributor reading a missing item gets 404, an item not addressed to contributors 403', async () => {
  const c = as(ws().contributor);
  await expectError(await c.get(`/api/v1/items/${MISSING_ID}`), 404, 'not_found');
  const ownerAsk = await postAskWith(server(), ws().key, { project: project() });
  const tell = (await tool(server(), ws().key, 'tell', tellArgs({ project: project() }))).id;
  const update = (await tool(server(), ws().key, 'update', updateArgs({ project: project() }))).id;
  const ownerIdea = await idea(ws().owner, 'An owner idea.');
  const proposal = (await tool(server(), ws().key, 'propose', proposeArgs([ownerIdea.id]))).id;
  for (const id of [ownerAsk, tell, update, proposal]) {
    await expectError(await c.get(`/api/v1/items/${id}`), 403, 'forbidden_role');
    assert.equal((await as(ws().owner).get(`/api/v1/items/${id}`)).status, 200);
  }
});

test('a contributor reads and answers asks to contributors', async () => {
  const id = await postAskWith(server(), ws().key, { project: project(), to: 'contributor' });
  const c = as(ws().contributor);
  const read = await c.get(`/api/v1/items/${id}`);
  assert.equal(read.status, 200, read.text);
  assert.equal(read.body.to, 'contributor');
  const answered = await c.post(`/api/v1/items/${id}/answer`, { choice: 'b' });
  assert.equal(answered.status, 200, answered.text);
  assert.equal(answered.body.answer.choice, 'b');
  await expectError(await c.post(`/api/v1/items/${id}/answer`, { choice: 'a' }), 409, 'not_open');
});

test('a contributor cannot answer an ask to owners; the item role comes before the 409 checks', async () => {
  const id = await postAskWith(server(), ws().key, { project: project() });
  const c = as(ws().contributor);
  await expectError(await c.post(`/api/v1/items/${id}/answer`, { choice: 'a' }), 403, 'forbidden_role');
  assert.equal((await as(ws().owner).post(`/api/v1/items/${id}/answer`, { choice: 'a' })).status, 200);
  await expectError(await c.post(`/api/v1/items/${id}/answer`, { choice: 'a' }), 403, 'forbidden_role');
  await expectError(await c.post(`/api/v1/items/${MISSING_ID}/answer`, { choice: 'a' }), 404, 'not_found');
});

test('an owner can do what a contributor can', async () => {
  const id = await postAskWith(server(), ws().key, { project: project(), to: 'contributor' });
  const o = as(ws().owner);
  assert.equal((await o.get(`/api/v1/items/${id}`)).status, 200);
  assert.equal((await o.post(`/api/v1/items/${id}/answer`, { text: 'Owner answer.' })).status, 200);
  await idea(ws().owner, 'An idea from an owner.');
  assert.equal((await o.get('/api/v1/contributor')).status, 200);
});

test('a contributor may add ideas and read /me', async () => {
  const created = await idea(ws().contributor, 'A contributor idea.');
  assert.equal(created.text, 'A contributor idea.');
  const me = await ok(server(), '/api/v1/me', ws().contributor);
  assert.equal(me.person.role, 'contributor');
});

test('a contributor sees only their own ideas; an owner sees every idea', async () => {
  const other = await newPerson(server(), ws().owner, 'contributor', 'Other');
  const mine = await idea(ws().contributor, 'Mine.');
  const theirs = await idea(other, 'Theirs.');
  const owners = await idea(ws().owner, 'Owners.');
  const ids = (list: Json[]) => list.map((i) => i.id);
  const seenByMe = ids((await ok(server(), '/api/v1/contributor', ws().contributor)).ideas);
  assert.ok(seenByMe.includes(mine.id));
  assert.equal(seenByMe.includes(theirs.id), false);
  assert.equal(seenByMe.includes(owners.id), false);
  assert.deepEqual(ids((await ok(server(), '/api/v1/contributor', other)).ideas), [theirs.id]);
  const seenByOwner = ids((await ok(server(), '/api/v1/contributor', ws().owner)).ideas);
  for (const i of [mine, theirs, owners]) assert.ok(seenByOwner.includes(i.id));
});

test('the contributor view lists asks to contributors and no others', async () => {
  const toContributor = await postAskWith(server(), ws().key, { project: project(), to: 'contributor' });
  const toOwner = await postAskWith(server(), ws().key, { project: project() });
  const questions = (await ok(server(), '/api/v1/contributor', ws().contributor)).questions.map((q: Json) => q.id);
  assert.ok(questions.includes(toContributor));
  assert.equal(questions.includes(toOwner), false);
});

test('a contributor body that is not a JSON object is 400 before the item is looked up', async () => {
  const res = await server().request('POST', `/api/v1/items/${MISSING_ID}/answer`, '[]', {
    'content-type': 'application/json',
    authorization: `Bearer ${ws().contributor.token}`,
  });
  await expectError(res, 400, 'invalid');
});
