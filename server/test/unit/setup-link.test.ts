import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setupLink } from '../../tools/setup-link.ts';

test('the link carries the server origin and the code as query parameters', () => {
  const link = setupLink('https://wardroom.example.workers.dev', 'Ab3d-_Ef');
  assert.equal(link, 'wardroom://setup?server=https%3A%2F%2Fwardroom.example.workers.dev&code=Ab3d-_Ef');
});

test('characters with meaning in a URL survive a round trip', () => {
  const code = 'a+b/c=d&e?f#g h%ü';
  const link = new URL(setupLink('https://w.example.dev/', code));
  assert.equal(link.protocol, 'wardroom:');
  assert.equal(link.host, 'setup');
  assert.equal(link.searchParams.get('code'), code);
  assert.equal(link.searchParams.get('server'), 'https://w.example.dev');
});

test('a space is written as %20, not +, so Foundation reads the code back unchanged', () => {
  const link = setupLink('https://w.example.dev', 'a b+c');
  assert.ok(link.endsWith('code=a%20b%2Bc'), link);
});

test('only an https origin, or http to this device, is accepted', () => {
  assert.throws(() => setupLink('http://w.example.dev', 'code'));
  assert.throws(() => setupLink('not a url', 'code'));
  assert.equal(new URL(setupLink('http://localhost:8787', 'c')).searchParams.get('server'), 'http://localhost:8787');
});

test('an empty code is refused', () => {
  assert.throws(() => setupLink('https://w.example.dev', ''));
});
