// Done-when 2: person and device invitations, single use, 7-day expiry, no matching by name.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DAY,
  get,
  INVITATION_ID,
  invite,
  join,
  joinRequest,
  MINUTE,
  newPerson,
  ok,
  post,
  useWorkspace,
} from './auth-helpers.ts';
import { expectError, type Json, TIME } from './harness.ts';

const { server, ws } = useWorkspace();
const LISTED = ['createdAt', 'createdBy', 'createdByDevice', 'expiresAt', 'id', 'kind', 'personId', 'role'];

async function pending(): Promise<Json[]> {
  return (await ok(server(), '/api/v1/invitations', ws().owner)).invitations;
}

test('a person invitation has an id, a code, a link and a 7-day expiry', async () => {
  const inv = await invite(server(), ws().owner, { kind: 'person', role: 'contributor' });
  assert.deepEqual(Object.keys(inv).sort(), [...LISTED, 'code', 'link'].sort());
  assert.match(inv.id, INVITATION_ID);
  assert.equal(inv.kind, 'person');
  assert.equal(inv.role, 'contributor');
  assert.equal(inv.personId, null);
  assert.equal(inv.createdBy, ws().owner.person.id);
  assert.match(inv.createdAt, TIME);
  assert.match(inv.expiresAt, TIME);
  assert.equal(Date.parse(inv.expiresAt) - Date.parse(inv.createdAt), 7 * DAY);
  const link = new URL(inv.link);
  assert.equal(link.protocol, 'wardroom:');
  assert.equal(link.host, 'join');
  assert.equal(link.searchParams.get('server'), server().url.origin);
  assert.equal(link.searchParams.get('code'), inv.code);
});

test('redeeming a person invitation creates a new person with the typed name and the role', async () => {
  for (const role of ['owner', 'contributor']) {
    const inv = await invite(server(), ws().owner, { kind: 'person', role });
    const s = await join(server(), inv.code, { name: ` New ${role} `, deviceLabel: 'Phone' });
    assert.equal(s.person.name, `New ${role}`);
    assert.equal(s.person.role, role);
    assert.equal(s.device.label, 'Phone');
    assert.notEqual(s.person.id, ws().owner.person.id);
    const me = await ok(server(), '/api/v1/me', s);
    assert.deepEqual(me.person, s.person);
    assert.equal(me.device.id, s.device.id);
  }
});

test("redeeming with an existing owner's name creates a separate contributor", async () => {
  const name = ws().owner.person.name;
  const s = await newPerson(server(), ws().owner, 'contributor', name);
  assert.notEqual(s.person.id, ws().owner.person.id);
  assert.equal(s.person.role, 'contributor');
  assert.equal((await ok(server(), '/api/v1/me', s)).person.role, 'contributor');
  assert.equal((await ok(server(), '/api/v1/me', ws().owner)).person.role, 'owner');
  const people = (await ok(server(), '/api/v1/people', ws().owner)).people.filter((p: Json) => p.name === name);
  assert.deepEqual(people.map((p: Json) => p.role).sort(), ['contributor', 'owner']);
});

test('a person invitation needs a name at redemption, and stays pending without one', async () => {
  const inv = await invite(server(), ws().owner, { kind: 'person', role: 'contributor' });
  await expectError((await joinRequest(server(), inv.code, { name: undefined })).res, 400, 'invalid');
  await expectError((await joinRequest(server(), inv.code, { name: '   ' })).res, 400, 'invalid');
  assert.ok((await pending()).some((i) => i.id === inv.id));
  await join(server(), inv.code, { name: 'Named' });
});

test('a code is case-insensitive and surrounding whitespace is ignored', async () => {
  const inv = await invite(server(), ws().owner, { kind: 'person', role: 'contributor' });
  await join(server(), ` ${inv.code.toLowerCase()} `);
});

test('a code works once', async () => {
  const inv = await invite(server(), ws().owner, { kind: 'person', role: 'contributor' });
  await join(server(), inv.code);
  await expectError((await joinRequest(server(), inv.code)).res, 403, 'invalid_code');
});

test('an unknown code is 403 invalid_code', async () => {
  await expectError((await joinRequest(server(), 'ZZZZZZZZ')).res, 403, 'invalid_code');
  await expectError((await joinRequest(server(), 'not a code')).res, 403, 'invalid_code');
});

test('join validates code, deviceLabel and signingKey with 400, and the code stays usable', async () => {
  const inv = await invite(server(), ws().owner, { kind: 'person', role: 'contributor' });
  const offCurve = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString('base64url');
  const short = Buffer.alloc(33, 2).toString('base64url');
  for (const body of [
    { deviceLabel: '' },
    { deviceLabel: 'x'.repeat(61) },
    { signingKey: offCurve },
    { signingKey: short },
  ]) {
    await expectError((await joinRequest(server(), inv.code, body)).res, 400, 'invalid');
  }
  await expectError((await joinRequest(server(), inv.code, { code: undefined })).res, 400, 'invalid');
  await join(server(), inv.code);
});

test('a device invitation for yourself adds a device to your person; the typed name is ignored', async () => {
  const owner = ws().owner;
  const inv = await invite(server(), owner, { kind: 'device' });
  assert.equal(inv.kind, 'device');
  assert.equal(inv.role, null);
  assert.equal(inv.personId, owner.person.id);
  const s = await join(server(), inv.code, { name: 'Someone Else', deviceLabel: 'iPad' });
  assert.equal(s.person.id, owner.person.id);
  assert.equal(s.person.name, owner.person.name);
  assert.equal(s.person.role, 'owner');
  assert.notEqual(s.device.id, owner.device.id);
  assert.equal(s.device.label, 'iPad');
  await ok(server(), '/api/v1/briefing', s);
});

test('a contributor can invite a device for themselves and keeps the contributor role', async () => {
  const c = ws().contributor;
  const inv = await invite(server(), c, { kind: 'device' });
  const s = await join(server(), inv.code, { deviceLabel: 'Laptop' });
  assert.equal(s.person.id, c.person.id);
  assert.equal(s.person.role, 'contributor');
  await expectError(await get(server(), '/api/v1/briefing', { token: s.token }), 403, 'forbidden_role');
});

test('an owner can invite a device for another person, whose stored role applies', async () => {
  const c = ws().contributor;
  const inv = await invite(server(), ws().owner, { kind: 'device', personId: c.person.id });
  assert.equal(inv.personId, c.person.id);
  const s = await join(server(), inv.code, { name: 'Owner?' });
  assert.equal(s.person.id, c.person.id);
  assert.equal(s.person.role, 'contributor');
});

test('a device invitation with personId needs an owner and an active person', async () => {
  const c = ws().contributor;
  for (const personId of [c.person.id, ws().owner.person.id]) {
    const res = await post(server(), '/api/v1/invitations', { kind: 'device', personId }, { token: c.token });
    await expectError(res, 403, 'forbidden_role');
  }
  const unknown = { kind: 'device', personId: 'per_0000000000000000' };
  await expectError(await post(server(), '/api/v1/invitations', unknown, { token: ws().owner.token }), 400, 'invalid');
});

test('invitation bodies are validated', async () => {
  const token = ws().owner.token;
  for (const body of [{}, { kind: 'person' }, { kind: 'person', role: 'admin' }, { kind: 'guest' }]) {
    await expectError(await post(server(), '/api/v1/invitations', body, { token }), 400, 'invalid');
  }
});

test('two simultaneous joins with one code give exactly one success', async () => {
  for (let round = 0; round < 5; round += 1) {
    const inv = await invite(server(), ws().owner, { kind: 'person', role: 'contributor' });
    const results = await Promise.all([joinRequest(server(), inv.code), joinRequest(server(), inv.code)]);
    const statuses = results.map((r) => r.res.status).sort();
    assert.deepEqual(statuses, [200, 403], `round ${round}`);
    const refused = results.find((r) => r.res.status === 403);
    assert.equal(refused?.res.body.error.code, 'invalid_code');
  }
});

test('an invitation expires after 7 days', async () => {
  const inv = await invite(server(), ws().owner, { kind: 'person', role: 'contributor' });
  const late = await joinRequest(server(), inv.code, {}, { offsetMs: 7 * DAY + MINUTE });
  await expectError(late.res, 403, 'invalid_code');
  await join(server(), inv.code, {}, { offsetMs: 7 * DAY - MINUTE });
});

test('GET /api/v1/invitations lists pending invitations newest first, without codes', async () => {
  const a = await invite(server(), ws().owner, { kind: 'person', role: 'contributor' });
  const b = await invite(server(), ws().owner, { kind: 'device' });
  const list = await pending();
  const ours = list.filter((i) => i.id === a.id || i.id === b.id);
  assert.deepEqual(
    ours.map((i) => i.id),
    [b.id, a.id],
  );
  for (const i of list) assert.deepEqual(Object.keys(i).sort(), LISTED);
  const { code: _a, link: _l, ...listedA } = a;
  assert.deepEqual(
    ours.find((i) => i.id === a.id),
    listedA,
  );
  await join(server(), a.code);
  assert.equal(
    (await pending()).some((i) => i.id === a.id),
    false,
  );
  const later = await get(server(), '/api/v1/invitations', { token: ws().owner.token, offsetMs: 8 * DAY });
  assert.equal(later.status, 200, later.text);
  assert.equal(
    later.body.invitations.some((i: Json) => i.id === b.id),
    false,
  );
});

test('revoking an invitation voids it; only a pending one can be revoked', async () => {
  const token = ws().owner.token;
  const inv = await invite(server(), ws().owner, { kind: 'person', role: 'contributor' });
  const res = await post(server(), `/api/v1/invitations/${inv.id}/revoke`, {}, { token });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(Object.keys(res.body).sort(), LISTED);
  assert.equal(res.body.id, inv.id);
  assert.equal(
    (await pending()).some((i) => i.id === inv.id),
    false,
  );
  await expectError((await joinRequest(server(), inv.code)).res, 403, 'invalid_code');
  await expectError(await post(server(), `/api/v1/invitations/${inv.id}/revoke`, {}, { token }), 409, 'not_pending');
  const used = await invite(server(), ws().owner, { kind: 'person', role: 'contributor' });
  await join(server(), used.code);
  await expectError(await post(server(), `/api/v1/invitations/${used.id}/revoke`, {}, { token }), 409, 'not_pending');
  const missing = '/api/v1/invitations/inv_0000000000000000/revoke';
  await expectError(await post(server(), missing, {}, { token }), 404, 'not_found');
});
