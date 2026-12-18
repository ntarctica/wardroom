// Done-when 7: wrong setup and join codes are rate-limited per address (IPv6 by /64) and in all. One worker per test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HOUR,
  invite,
  join,
  joinRequest,
  MINUTE,
  type Session,
  SETUP_CODE,
  setup,
  setupRequest,
  withHosted,
} from './auth-helpers.ts';
import { expectError, type Server } from './harness.ts';

const WRONG = 'ZZZZZZZZ';

async function failJoin(s: Server, ip: string, headers: Record<string, string> = {}): Promise<void> {
  await expectError((await joinRequest(s, WRONG, {}, { ip, headers })).res, 403, 'invalid_code');
}

async function failSetup(s: Server, ip: string): Promise<void> {
  await expectError((await setupRequest(s, { code: `${SETUP_CODE}-wrong` }, { ip })).res, 403, 'invalid_code');
}

async function code(s: Server, owner: Session): Promise<string> {
  return (await invite(s, owner, { kind: 'person', role: 'contributor' })).code;
}

test('after 10 failures from one address, setup and join answer 429 for it, not for others', async () => {
  await withHosted(async (s) => {
    const owner = await setup(s, {}, { ip: '192.0.2.1' });
    const ip = '203.0.113.5';
    for (let i = 0; i < 5; i += 1) await failSetup(s, ip);
    for (let i = 0; i < 5; i += 1) await failJoin(s, ip);
    const valid = await code(s, owner);
    await expectError((await joinRequest(s, valid, {}, { ip })).res, 429, 'rate_limited');
    await expectError((await setupRequest(s, {}, { ip })).res, 429, 'rate_limited');
    await expectError((await joinRequest(s, WRONG, {}, { ip })).res, 429, 'rate_limited');
    await join(s, valid, {}, { ip: '203.0.113.6' });
  });
});

test('validation errors and 429s are not failures', async () => {
  await withHosted(async (s) => {
    const owner = await setup(s, {}, { ip: '192.0.2.1' });
    const ip = '203.0.113.7';
    for (let i = 0; i < 9; i += 1) await failJoin(s, ip);
    for (let i = 0; i < 5; i += 1) {
      await expectError((await joinRequest(s, WRONG, { deviceLabel: '' }, { ip })).res, 400, 'invalid');
    }
    await failJoin(s, ip);
    await expectError((await joinRequest(s, WRONG, {}, { ip })).res, 429, 'rate_limited');
    const valid = await code(s, owner);
    await expectError((await joinRequest(s, valid, {}, { ip })).res, 429, 'rate_limited');
  });
});

test('the address is read only from CF-Connecting-IP', async () => {
  await withHosted(async (s) => {
    const owner = await setup(s, {}, { ip: '192.0.2.1' });
    const ip = '203.0.113.8';
    for (let i = 0; i < 10; i += 1) await failJoin(s, ip, { 'x-forwarded-for': `198.51.100.${i + 1}` });
    const valid = await code(s, owner);
    const res = await joinRequest(s, valid, {}, { ip, headers: { 'x-forwarded-for': '198.51.100.200' } });
    await expectError(res.res, 429, 'rate_limited');
  });
});

test('failures older than an hour no longer count', async () => {
  await withHosted(async (s) => {
    const owner = await setup(s, {}, { ip: '192.0.2.1' });
    const ip = '203.0.113.9';
    for (let i = 0; i < 10; i += 1) await failJoin(s, ip);
    const valid = await code(s, owner);
    await expectError((await joinRequest(s, valid, {}, { ip, offsetMs: 59 * MINUTE })).res, 429, 'rate_limited');
    await join(s, valid, {}, { ip, offsetMs: HOUR + MINUTE });
  });
});

test('IPv6 addresses are grouped by /64', async () => {
  await withHosted(async (s) => {
    const owner = await setup(s, {}, { ip: '192.0.2.1' });
    const same = [
      '2001:db8:a:b::1',
      '2001:db8:a:b::2',
      '2001:db8:a:b:ffff:ffff:ffff:ffff',
      '2001:db8:a:b:1:2:3:4',
      '2001:0db8:000a:000b::5',
      '2001:db8:a:b::6',
      '2001:db8:a:b::7',
      '2001:db8:a:b::8',
      '2001:db8:a:b::9',
      '2001:DB8:A:B::10',
    ];
    for (const ip of same) await failJoin(s, ip);
    const valid = await code(s, owner);
    await expectError((await joinRequest(s, valid, {}, { ip: '2001:db8:a:b::abcd' })).res, 429, 'rate_limited');
    await join(s, valid, {}, { ip: '2001:db8:a:c::1' });
  });
});

test('distinct IPv4 addresses are not grouped', async () => {
  await withHosted(async (s) => {
    const owner = await setup(s, {}, { ip: '192.0.2.1' });
    for (let i = 0; i < 10; i += 1) await failJoin(s, `198.51.100.${i + 1}`);
    await join(s, await code(s, owner), {}, { ip: '198.51.100.11' });
    await failJoin(s, '198.51.100.1');
  });
});

test('after 100 failures in an hour from all addresses, setup and join answer 429 for everyone', async () => {
  await withHosted(async (s) => {
    const owner = await setup(s, {}, { ip: '192.0.2.1' });
    const valid = await code(s, owner);
    for (let i = 0; i < 99; i += 1) await failJoin(s, `100.64.${Math.floor(i / 250)}.${(i % 250) + 1}`);
    await failSetup(s, '100.65.0.1');
    await expectError((await joinRequest(s, valid, {}, { ip: '192.0.2.200' })).res, 429, 'rate_limited');
    await expectError((await setupRequest(s, {}, { ip: '192.0.2.201' })).res, 429, 'rate_limited');
    const res = await joinRequest(s, valid, {}, { ip: '192.0.2.202', offsetMs: HOUR + MINUTE });
    assert.equal(res.res.status, 200, res.res.text);
  });
});
