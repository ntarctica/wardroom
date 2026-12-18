// Done-when 6: listing and revoking people, devices, agent keys; cascade; the last-owner rule.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  agentKey,
  expectUnauthorized,
  get,
  invite,
  joinRequest,
  newDevice,
  newPerson,
  ok,
  post,
  rpc,
  type Session,
  setup,
  withHosted,
  workspace,
} from './auth-helpers.ts';
import { expectError, type Json, type Server, TIME } from './harness.ts';

function revoke(s: Server, by: Session, kind: string, id: string) {
  return post(s, `/api/v1/${kind}/${id}/revoke`, {}, { token: by.token });
}

async function revoked(s: Server, by: Session, kind: string, id: string): Promise<Json> {
  const res = await revoke(s, by, kind, id);
  assert.equal(res.status, 200, `revoke ${kind} ${id}: HTTP ${res.status} ${res.text}`);
  assert.equal(res.body.id, id);
  assert.match(res.body.revokedAt, TIME);
  return res.body;
}

async function people(s: Server, by: Session): Promise<Json[]> {
  return (await ok(s, '/api/v1/people', by)).people;
}

test('GET /api/v1/people lists people oldest first with their devices and agent keys', async () => {
  await withHosted(async (s) => {
    const { owner, contributor } = await workspace(s);
    const ipad = await newDevice(s, owner, 'iPad');
    const list = await people(s, owner);
    assert.deepEqual(
      list.map((p) => p.id),
      [owner.person.id, contributor.person.id],
    );
    for (const p of list) {
      assert.deepEqual(Object.keys(p).sort(), ['agentKeys', 'createdAt', 'devices', 'id', 'name', 'revokedAt', 'role']);
      for (const d of p.devices) {
        assert.deepEqual(Object.keys(d).sort(), ['createdAt', 'id', 'label', 'lastSeenAt', 'revokedAt']);
      }
    }
    const [first, second] = list;
    assert.deepEqual(
      first.devices.map((d: Json) => d.id),
      [owner.device.id, ipad.device.id],
    );
    assert.equal(first.agentKeys.length, 1);
    assert.deepEqual(
      second.devices.map((d: Json) => d.id),
      [contributor.device.id],
    );
    assert.deepEqual(second.agentKeys, []);
  });
});

test('revoking a device makes its token 401 and leaves the person signed in elsewhere', async () => {
  await withHosted(async (s) => {
    const { owner, contributor } = await workspace(s);
    const laptop = await newDevice(s, contributor, 'Laptop');
    const body = await revoked(s, owner, 'devices', contributor.device.id);
    assert.deepEqual(Object.keys(body).sort(), ['createdAt', 'id', 'label', 'lastSeenAt', 'revokedAt']);
    expectUnauthorized(await get(s, '/api/v1/me', { token: contributor.token }));
    await ok(s, '/api/v1/me', laptop);
    const again = await revoke(s, owner, 'devices', contributor.device.id);
    assert.equal(again.status, 200, again.text);
    assert.equal(again.body.revokedAt, body.revokedAt);
  });
});

test('revoking an agent key makes it 401 on /mcp', async () => {
  await withHosted(async (s) => {
    const { owner, key } = await workspace(s);
    const listed = (await people(s, owner))[0].agentKeys[0];
    assert.equal((await rpc(s, key, 'ping')).status, 200);
    const body = await revoked(s, owner, 'agent-keys', listed.id);
    assert.deepEqual(Object.keys(body).sort(), [
      'createdAt',
      'createdByDevice',
      'id',
      'label',
      'lastUsedAt',
      'revokedAt',
    ]);
    expectUnauthorized(await rpc(s, key, 'ping'));
  });
});

test('revoking a person revokes their devices and agent keys and voids their invitations', async () => {
  await withHosted(async (s) => {
    const { owner } = await workspace(s);
    const second = await newPerson(s, owner, 'owner', 'Second owner');
    const phone = await newDevice(s, second, 'Phone');
    const key = (await agentKey(s, second, 'Second agent')).key;
    const byThem = await invite(s, second, { kind: 'person', role: 'contributor' });
    const forThem = await invite(s, owner, { kind: 'device', personId: second.person.id });
    const body = await revoked(s, owner, 'people', second.person.id);
    assert.deepEqual(Object.keys(body).sort(), ['createdAt', 'id', 'name', 'revokedAt', 'role']);
    expectUnauthorized(await get(s, '/api/v1/me', { token: second.token }));
    expectUnauthorized(await get(s, '/api/v1/me', { token: phone.token }));
    expectUnauthorized(await rpc(s, key, 'ping'));
    await expectError((await joinRequest(s, byThem.code)).res, 403, 'invalid_code');
    await expectError((await joinRequest(s, forThem.code)).res, 403, 'invalid_code');
    const pending = (await ok(s, '/api/v1/invitations', owner)).invitations.map((i: Json) => i.id);
    assert.equal(pending.includes(byThem.id), false);
    assert.equal(pending.includes(forThem.id), false);
    const listed = (await people(s, owner)).find((p) => p.id === second.person.id);
    assert.match(listed.revokedAt, TIME);
    for (const d of listed.devices) assert.match(d.revokedAt, TIME);
    for (const k of listed.agentKeys) assert.match(k.revokedAt, TIME);
  });
});

test('an owner cannot revoke the last active device of the last active owner', async () => {
  await withHosted(async (s) => {
    const owner = await setup(s);
    await expectError(await revoke(s, owner, 'devices', owner.device.id), 409, 'last_owner');
    await expectError(await revoke(s, owner, 'people', owner.person.id), 409, 'last_owner');
    await ok(s, '/api/v1/me', owner);
    const ipad = await newDevice(s, owner, 'iPad');
    await revoked(s, ipad, 'devices', owner.device.id);
    expectUnauthorized(await get(s, '/api/v1/me', { token: owner.token }));
    await expectError(await revoke(s, ipad, 'people', owner.person.id), 409, 'last_owner');
    await expectError(await revoke(s, ipad, 'devices', ipad.device.id), 409, 'last_owner');
  });
});

test('an owner can revoke another owner while one active owner device remains', async () => {
  await withHosted(async (s) => {
    const a = await setup(s, { name: 'A' });
    const b = await newPerson(s, a, 'owner', 'B');
    await revoked(s, b, 'people', a.person.id);
    expectUnauthorized(await get(s, '/api/v1/me', { token: a.token }));
    await expectError(await revoke(s, b, 'devices', b.device.id), 409, 'last_owner');
  });
});

test('an owner with no active device does not count as remaining', async () => {
  await withHosted(async (s) => {
    const a = await setup(s, { name: 'A' });
    const b = await newPerson(s, a, 'owner', 'B');
    await revoked(s, a, 'devices', b.device.id);
    await expectError(await revoke(s, a, 'devices', a.device.id), 409, 'last_owner');
    const c = await newPerson(s, a, 'contributor', 'C');
    await expectError(await revoke(s, a, 'people', a.person.id), 409, 'last_owner');
    await revoked(s, a, 'devices', c.device.id);
  });
});

test('revoking an unknown id is 404', async () => {
  await withHosted(async (s) => {
    const owner = await setup(s);
    for (const [kind, id] of [
      ['people', 'per_0000000000000000'],
      ['devices', 'dev_0000000000000000'],
      ['agent-keys', 'key_0000000000000000'],
    ]) {
      await expectError(await revoke(s, owner, kind as string, id as string), 404, 'not_found');
    }
  });
});
