import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientGroup } from '../../src/address.ts';

test('an IPv4 address is its own group', () => {
  assert.equal(clientGroup('203.0.113.5'), '203.0.113.5');
  assert.notEqual(clientGroup('203.0.113.5'), clientGroup('203.0.113.6'));
});

test('IPv6 addresses in one /64 share a group, whatever their spelling', () => {
  const group = clientGroup('2001:db8:a:b::1');
  for (const ip of [
    '2001:db8:a:b::2',
    '2001:db8:a:b:ffff:ffff:ffff:ffff',
    '2001:0db8:000a:000b::5',
    '2001:DB8:A:B::10',
    '2001:db8:a:b:1:2:3:4',
    '2001:db8:a:b:0:0:1.2.3.4',
    '2001:db8:a:b::1%en0',
  ]) {
    assert.equal(clientGroup(ip), group, ip);
  }
});

test('IPv6 addresses in different /64s are different groups', () => {
  assert.notEqual(clientGroup('2001:db8:a:b::1'), clientGroup('2001:db8:a:c::1'));
  assert.notEqual(clientGroup('2001:db8::1'), clientGroup('2001:db9::1'));
});

test('compression at the start or in the prefix expands to zeros', () => {
  assert.equal(clientGroup('::1'), clientGroup('0:0:0:0:ffff::'));
  assert.equal(clientGroup('2001:db8::'), clientGroup('2001:db8:0:0:1::'));
  assert.notEqual(clientGroup('::1'), clientGroup('1::'));
});

test('an IPv4-mapped IPv6 address is grouped as its IPv4 address', () => {
  assert.equal(clientGroup('::ffff:203.0.113.5'), clientGroup('203.0.113.5'));
  assert.equal(clientGroup('::FFFF:cb00:7105'), clientGroup('203.0.113.5'));
});

test('a missing or malformed address still gets a group', () => {
  assert.equal(typeof clientGroup(null), 'string');
  assert.equal(clientGroup(''), clientGroup(null));
  assert.equal(clientGroup('1:2:3:4:5:6:7:8:9'), '1:2:3:4:5:6:7:8:9');
  assert.equal(clientGroup('1::2::3'), '1::2::3');
  assert.equal(clientGroup('Not An Address'), 'not an address');
});
