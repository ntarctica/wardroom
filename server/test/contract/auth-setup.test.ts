// Done-when 1: the setup code makes the first owner, works once, and a new code recovers access.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEVICE_ID,
  expectUnauthorized,
  get,
  ok,
  PERSON_ID,
  SETUP_CODE,
  setup,
  setupRequest,
  withHosted,
} from './auth-helpers.ts';
import { expectError, TIME } from './harness.ts';

const NEW_CODE = 'second-setup-code-abcdefghijklmnop';

test('a fresh deployment has no users: every endpoint but setup and join is 401', async () => {
  await withHosted(async (s) => {
    expectUnauthorized(await get(s, '/api/v1/briefing'), 'briefing');
    expectUnauthorized(await get(s, '/api/v1/me'), 'me');
    expectUnauthorized(await get(s, '/api/v1/people'), 'people');
  });
});

test('setup with the setup code creates an owner with one device and a device token', async () => {
  await withHosted(async (s) => {
    const owner = await setup(s, { name: '  Sam  ', deviceLabel: 'Sam Mac' });
    assert.deepEqual(Object.keys(owner.person).sort(), ['createdAt', 'id', 'name', 'revokedAt', 'role']);
    assert.match(owner.person.id, PERSON_ID);
    assert.equal(owner.person.name, 'Sam');
    assert.equal(owner.person.role, 'owner');
    assert.match(owner.person.createdAt, TIME);
    assert.equal(owner.person.revokedAt, null);
    assert.deepEqual(Object.keys(owner.device).sort(), ['createdAt', 'id', 'label', 'lastSeenAt', 'revokedAt']);
    assert.match(owner.device.id, DEVICE_ID);
    assert.equal(owner.device.label, 'Sam Mac');
    assert.equal(owner.device.revokedAt, null);
    const me = await ok(s, '/api/v1/me', owner);
    assert.deepEqual(Object.keys(me).sort(), ['device', 'person']);
    assert.deepEqual(me.person, owner.person);
    assert.equal(me.device.id, owner.device.id);
    await ok(s, '/api/v1/briefing', owner);
  });
});

test('the result of setup has exactly token, person and device', async () => {
  await withHosted(async (s) => {
    const { res } = await setupRequest(s, {});
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(Object.keys(res.body).sort(), ['device', 'person', 'token']);
  });
});

test('a setup code works once', async () => {
  await withHosted(async (s) => {
    const first = await setup(s);
    const { res } = await setupRequest(s, { name: 'Someone else' });
    await expectError(res, 403, 'invalid_code');
    const people = await ok(s, '/api/v1/people', first);
    assert.deepEqual(
      people.people.map((p: { id: string }) => p.id),
      [first.person.id],
    );
  });
});

test('a wrong setup code is 403 invalid_code and the right one still works', async () => {
  await withHosted(async (s) => {
    await expectError((await setupRequest(s, { code: `${SETUP_CODE}x` })).res, 403, 'invalid_code');
    await expectError((await setupRequest(s, { code: SETUP_CODE.slice(0, -1) })).res, 403, 'invalid_code');
    await expectError((await setupRequest(s, { code: SETUP_CODE.toUpperCase() })).res, 403, 'invalid_code');
    await setup(s);
  });
});

test('a new setup code works after owners exist and creates a separate owner', async () => {
  await withHosted(async (s) => {
    const first = await setup(s, { name: 'Sam' });
    await s.restart({ setupCode: NEW_CODE });
    await expectError((await setupRequest(s, { code: SETUP_CODE })).res, 403, 'invalid_code');
    const second = await setup(s, { code: NEW_CODE, name: 'Sam' });
    assert.notEqual(second.person.id, first.person.id);
    assert.equal(second.person.role, 'owner');
    await ok(s, '/api/v1/briefing', first);
    await ok(s, '/api/v1/briefing', second);
    const people = (await ok(s, '/api/v1/people', second)).people;
    assert.deepEqual(
      people.map((p: { id: string; role: string }) => [p.id, p.role]),
      [
        [first.person.id, 'owner'],
        [second.person.id, 'owner'],
      ],
    );
    await expectError((await setupRequest(s, { code: NEW_CODE })).res, 403, 'invalid_code');
  });
});

test('a configured setup code shorter than 22 characters is refused', async () => {
  const short = 'abcdefghijklmnopqrstu';
  assert.equal(short.length, 21);
  await withHosted(
    async (s) => {
      await expectError((await setupRequest(s, { code: short })).res, 403, 'setup_unavailable');
      expectUnauthorized(await get(s, '/api/v1/briefing'));
    },
    { setupCode: short },
  );
});

test('a configured setup code of exactly 22 characters works', async () => {
  const code = 'abcdefghijklmnopqrstuv';
  await withHosted(
    async (s) => {
      await setup(s, { code });
    },
    { setupCode: code },
  );
});

test('without a configured setup code, setup is unavailable', async () => {
  await withHosted(
    async (s) => {
      await expectError((await setupRequest(s, { code: SETUP_CODE })).res, 403, 'setup_unavailable');
    },
    { setupCode: undefined },
  );
});

test('setup validates its fields before the code and does not use the code on a 400', async () => {
  await withHosted(async (s) => {
    await expectError((await setupRequest(s, { name: '' })).res, 400, 'invalid');
    await expectError((await setupRequest(s, { name: 'x'.repeat(61) })).res, 400, 'invalid');
    await expectError((await setupRequest(s, { deviceLabel: undefined })).res, 400, 'invalid');
    await expectError((await setupRequest(s, { signingKey: 'not-a-key' })).res, 400, 'invalid');
    await expectError((await setupRequest(s, { code: 42 })).res, 400, 'invalid');
    await setup(s);
  });
});
