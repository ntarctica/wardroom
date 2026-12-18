import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitPath } from '../../src/paths.ts';

test('splitPath decodes each segment', () => {
  assert.deepEqual(splitPath('items/itm_1%20a/answer'), ['items', 'itm_1 a', 'answer']);
});

test('splitPath returns null for a malformed percent-escape', () => {
  assert.equal(splitPath('items/%zz'), null);
  assert.equal(splitPath('items/%E0%A4%A/answer'), null);
});
