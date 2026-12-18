// Revoking a device voids the invitations created on it and revokes the agent keys created on it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  agentKey,
  expectUnauthorized,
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

async function pendingIds(s: Server, by: Session): Promise<string[]> {
  return (await ok(s, '/api/v1/invitations', by)).invitations.map((i: Json) => i.id);
}

async function listedKey(s: Server, by: Session, id: string): Promise<Json> {
  const people = (await ok(s, '/api/v1/people', by)).people as Json[];
  return people.flatMap((p) => p.agentKeys).find((k: Json) => k.id === id);
}

test('invitations and agent keys name the device that created them', async () => {
  await withHosted(async (s) => {
    const owner = await setup(s);
    const ipad = await newDevice(s, owner, 'iPad');
    const inv = await invite(s, ipad, { kind: 'person', role: 'contributor' });
    assert.equal(inv.createdByDevice, ipad.device.id);
    const listed = (await ok(s, '/api/v1/invitations', owner)).invitations.find((i: Json) => i.id === inv.id);
    assert.equal(listed.createdByDevice, ipad.device.id);
    const key = await agentKey(s, ipad);
    assert.equal(key.createdByDevice, ipad.device.id);
    assert.equal((await listedKey(s, owner, key.id)).createdByDevice, ipad.device.id);
  });
});

test('revoking a device voids its pending invitations and revokes its agent keys', async () => {
  await withHosted(async (s) => {
    const owner = await setup(s, { name: 'Owner' });
    const stolen = await newDevice(s, owner, 'Stolen');
    const personInv = await invite(s, stolen, { kind: 'person', role: 'owner' });
    const deviceInv = await invite(s, stolen, { kind: 'device' });
    const stolenKey = await agentKey(s, stolen, 'From the stolen device');
    const keptInv = await invite(s, owner, { kind: 'person', role: 'contributor' });
    const keptKey = await agentKey(s, owner, 'From the Mac');
    assert.equal((await rpc(s, stolenKey.key, 'ping')).status, 200);

    const res = await revoke(s, owner, 'devices', stolen.device.id);
    assert.equal(res.status, 200, res.text);

    await expectError((await joinRequest(s, personInv.code, { name: 'Intruder' })).res, 403, 'invalid_code');
    await expectError((await joinRequest(s, deviceInv.code)).res, 403, 'invalid_code');
    expectUnauthorized(await rpc(s, stolenKey.key, 'ping'), 'key from revoked device');
    const pending = await pendingIds(s, owner);
    assert.equal(pending.includes(personInv.id), false);
    assert.equal(pending.includes(deviceInv.id), false);
    assert.equal(pending.includes(keptInv.id), true);
    assert.match((await listedKey(s, owner, stolenKey.id)).revokedAt, TIME);
    assert.equal((await listedKey(s, owner, keptKey.id)).revokedAt, null);
    assert.equal((await rpc(s, keptKey.key, 'ping')).status, 200);
  });
});

test('people who already joined through a revoked device stay active', async () => {
  await withHosted(async (s) => {
    const { owner } = await workspace(s);
    const ipad = await newDevice(s, owner, 'iPad');
    const inv = await invite(s, ipad, { kind: 'person', role: 'contributor' });
    const joined = await joinRequest(s, inv.code, { name: 'Joined' });
    assert.equal(joined.res.status, 200, joined.res.text);
    const res = await revoke(s, owner, 'devices', ipad.device.id);
    assert.equal(res.status, 200, res.text);
    await ok(s, '/api/v1/me', { ...owner, token: joined.res.body.token });
  });
});

test('a device revocation refused as last_owner voids and revokes nothing', async () => {
  await withHosted(async (s) => {
    const owner = await setup(s);
    const contributor = await newPerson(s, owner, 'contributor', 'Contributor');
    const inv = await invite(s, owner, { kind: 'person', role: 'contributor' });
    const key = await agentKey(s, owner);
    await expectError(await revoke(s, owner, 'devices', owner.device.id), 409, 'last_owner');
    assert.equal((await pendingIds(s, owner)).includes(inv.id), true);
    assert.equal((await rpc(s, key.key, 'ping')).status, 200);
    await ok(s, '/api/v1/me', contributor);
  });
});
