// Done-when 11: answers to high-risk asks carry a signature from the device's registered key over a fresh nonce.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  challenge,
  deviceKey,
  expectUnauthorized,
  get,
  MINUTE,
  newDevice,
  ok,
  post,
  postAskWith,
  type Session,
  signAnswer,
  signedAnswer,
  tool,
  useWorkspace,
} from './auth-helpers.ts';
import { expectError, type Json, MISSING_ID, project, TIME, tellArgs } from './harness.ts';

const { server, ws } = useWorkspace();

function highAsk(overrides: Json = {}): Promise<string> {
  return postAskWith(server(), ws().key, { project: project(), risk: 'high', ...overrides });
}

function answer(id: string, who: Session, body: Json, offsetMs?: number) {
  return post(server(), `/api/v1/items/${id}/answer`, body, { token: who.token, offsetMs });
}

async function state(id: string): Promise<string> {
  return (await ok(server(), `/api/v1/items/${id}`, ws().owner)).state;
}

test('a challenge is a nonce valid for 5 minutes', async () => {
  const id = await highAsk();
  const before = Date.now();
  const res = await get(server(), `/api/v1/items/${id}/challenge`, { token: ws().owner.token });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(Object.keys(res.body).sort(), ['expiresAt', 'nonce']);
  assert.match(res.body.expiresAt, TIME);
  const ttl = Date.parse(res.body.expiresAt) - before;
  assert.ok(ttl > 4.5 * MINUTE && ttl <= 5 * MINUTE + 5000, `expiresAt ${res.body.expiresAt}`);
  assert.notEqual(await challenge(server(), id, ws().owner), res.body.nonce);
});

test('a high-risk answer with a valid signature is accepted', async () => {
  const id = await highAsk();
  const body = await signedAnswer(server(), id, ws().owner, { choice: 'b', text: '  Because.  ' });
  const res = await answer(id, ws().owner, body);
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.answer.choice, 'b');
  assert.equal(res.body.answer.text, 'Because.');
});

test('a signed answer with text only signs an empty choice line', async () => {
  const id = await highAsk();
  const res = await answer(id, ws().owner, await signedAnswer(server(), id, ws().owner, { text: 'Neither.' }));
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.answer.choice, null);
});

test('a high-risk answer without nonce or signature is 403 signature_required', async () => {
  const id = await highAsk();
  const nonce = await challenge(server(), id, ws().owner);
  await expectError(await answer(id, ws().owner, { choice: 'a' }), 403, 'signature_required');
  await expectError(await answer(id, ws().owner, { choice: 'a', nonce }), 403, 'signature_required');
  const signature = await signAnswer(ws().owner.key, id, 'a', '', nonce);
  await expectError(await answer(id, ws().owner, { choice: 'a', signature }), 403, 'signature_required');
  await expectError(await answer(id, ws().owner, { choice: 'a', nonce: 1, signature }), 403, 'signature_required');
  assert.equal(await state(id), 'open');
});

test('a signature by another key is 403 invalid_signature', async () => {
  const id = await highAsk();
  const nonce = await challenge(server(), id, ws().owner);
  const signature = await signAnswer(await deviceKey(), id, 'a', '', nonce);
  await expectError(await answer(id, ws().owner, { choice: 'a', nonce, signature }), 403, 'invalid_signature');
  assert.equal(await state(id), 'open');
});

test('a signature over another choice or text is 403 invalid_signature', async () => {
  const id = await highAsk();
  for (const [signedChoice, signedText] of [
    ['b', ''],
    ['a', 'other text'],
  ]) {
    const nonce = await challenge(server(), id, ws().owner);
    const signature = await signAnswer(ws().owner.key, id, signedChoice, signedText, nonce);
    await expectError(await answer(id, ws().owner, { choice: 'a', nonce, signature }), 403, 'invalid_signature');
  }
  assert.equal(await state(id), 'open');
});

test('a nonce and signature for another item are 403 invalid_signature', async () => {
  const a = await highAsk();
  const b = await highAsk();
  const forB = await signedAnswer(server(), b, ws().owner, { choice: 'a' });
  await expectError(await answer(a, ws().owner, forB), 403, 'invalid_signature');
  const nonceA = await challenge(server(), a, ws().owner);
  const signedForB = await signAnswer(ws().owner.key, b, 'a', '', nonceA);
  await expectError(
    await answer(a, ws().owner, { choice: 'a', nonce: nonceA, signature: signedForB }),
    403,
    'invalid_signature',
  );
  assert.equal(await state(a), 'open');
  assert.equal((await answer(b, ws().owner, forB)).status, 200);
});

test('a nonce issued to another device of the same person is 403 invalid_signature', async () => {
  const id = await highAsk();
  const ipad = await newDevice(server(), ws().owner, 'iPad');
  const nonce = await challenge(server(), id, ipad);
  const signature = await signAnswer(ws().owner.key, id, 'a', '', nonce);
  await expectError(await answer(id, ws().owner, { choice: 'a', nonce, signature }), 403, 'invalid_signature');
  const ipadSigned = await signAnswer(ipad.key, id, 'a', '', nonce);
  await expectError(
    await answer(id, ws().owner, { choice: 'a', nonce, signature: ipadSigned }),
    403,
    'invalid_signature',
  );
});

test('a nonce the server did not issue is 403 invalid_signature', async () => {
  const id = await highAsk();
  const nonce = Buffer.alloc(32, 7).toString('base64url');
  const signature = await signAnswer(ws().owner.key, id, 'a', '', nonce);
  await expectError(await answer(id, ws().owner, { choice: 'a', nonce, signature }), 403, 'invalid_signature');
});

test('a nonce is used up by its first answer attempt: reuse is 409 stale_challenge', async () => {
  const id = await highAsk();
  const nonce = await challenge(server(), id, ws().owner);
  const wrong = await signAnswer(await deviceKey(), id, 'a', '', nonce);
  await expectError(await answer(id, ws().owner, { choice: 'a', nonce, signature: wrong }), 403, 'invalid_signature');
  const right = await signAnswer(ws().owner.key, id, 'a', '', nonce);
  await expectError(await answer(id, ws().owner, { choice: 'a', nonce, signature: right }), 409, 'stale_challenge');
  assert.equal(
    (await answer(id, ws().owner, await signedAnswer(server(), id, ws().owner, { choice: 'a' }))).status,
    200,
  );
});

test('a nonce older than 5 minutes is 409 stale_challenge', async () => {
  const id = await highAsk();
  const nonce = await challenge(server(), id, ws().owner);
  const signature = await signAnswer(ws().owner.key, id, 'a', '', nonce);
  const late = await answer(id, ws().owner, { choice: 'a', nonce, signature }, 5 * MINUTE + 10_000);
  await expectError(late, 409, 'stale_challenge');
  assert.equal(await state(id), 'open');
});

test('field validation comes before the signature and does not use up the nonce', async () => {
  const id = await highAsk();
  const nonce = await challenge(server(), id, ws().owner);
  const bad = await signAnswer(ws().owner.key, id, 'z', '', nonce);
  await expectError(await answer(id, ws().owner, { choice: 'z', nonce, signature: bad }), 400, 'invalid');
  const good = await signAnswer(ws().owner.key, id, 'a', '', nonce);
  assert.equal((await answer(id, ws().owner, { choice: 'a', nonce, signature: good })).status, 200);
});

test('a low-risk answer needs no signature', async () => {
  const id = await postAskWith(server(), ws().key, { project: project(), risk: 'low' });
  const res = await answer(id, ws().owner, { choice: 'a' });
  assert.equal(res.status, 200, res.text);
});

test('a challenge needs an open high-risk ask', async () => {
  const path = (id: string) => `/api/v1/items/${id}/challenge`;
  const token = ws().owner.token;
  const low = await postAskWith(server(), ws().key, { project: project(), risk: 'low' });
  await expectError(await get(server(), path(low), { token }), 409, 'not_high_risk');
  const tell = (await tool(server(), ws().key, 'tell', tellArgs({ project: project() }))).id;
  await expectError(await get(server(), path(tell), { token }), 409, 'wrong_kind');
  const done = await highAsk();
  assert.equal(
    (await answer(done, ws().owner, await signedAnswer(server(), done, ws().owner, { choice: 'a' }))).status,
    200,
  );
  await expectError(await get(server(), path(done), { token }), 409, 'not_open');
  await expectError(await get(server(), path(MISSING_ID), { token }), 404, 'not_found');
  expectUnauthorized(await get(server(), path(done)));
});

test('a contributor gets challenges and signs answers only for asks to contributors', async () => {
  const c = ws().contributor;
  const toOwner = await highAsk();
  await expectError(
    await get(server(), `/api/v1/items/${toOwner}/challenge`, { token: c.token }),
    403,
    'forbidden_role',
  );
  const toContributor = await highAsk({ to: 'contributor' });
  await expectError(await answer(toContributor, c, { choice: 'a' }), 403, 'signature_required');
  const res = await answer(toContributor, c, await signedAnswer(server(), toContributor, c, { choice: 'a' }));
  assert.equal(res.status, 200, res.text);
});
