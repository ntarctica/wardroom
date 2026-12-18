import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base64url, fromBase64url, hex } from '../../src/encoding.ts';

test('base64url encodes without padding and with the URL alphabet', () => {
  assert.equal(base64url(new Uint8Array([])), '');
  assert.equal(base64url(new Uint8Array([0xfb])), '-w');
  assert.equal(base64url(new Uint8Array([0xff, 0xff])), '__8');
  assert.equal(base64url(new Uint8Array([1, 2, 3])), 'AQID');
  const random = crypto.getRandomValues(new Uint8Array(32));
  assert.equal(base64url(random), Buffer.from(random).toString('base64url'));
  assert.equal(base64url(random).length, 43);
});

test('fromBase64url decodes what base64url encodes', () => {
  for (const n of [0, 1, 2, 3, 4, 31, 32, 33, 64, 65]) {
    const bytes = crypto.getRandomValues(new Uint8Array(n));
    assert.deepEqual(fromBase64url(base64url(bytes)), bytes);
  }
});

test('fromBase64url refuses padding, the standard alphabet and impossible lengths', () => {
  assert.equal(fromBase64url('AQ=='), undefined);
  assert.equal(fromBase64url('+w'), undefined);
  assert.equal(fromBase64url('/w'), undefined);
  assert.equal(fromBase64url('A'), undefined);
  assert.equal(fromBase64url('AQID A'), undefined);
  assert.equal(fromBase64url('not-a-key!'), undefined);
});

test('hex is lowercase and two characters per byte', () => {
  assert.equal(hex(new Uint8Array([0, 15, 16, 255])), '000f10ff');
});
