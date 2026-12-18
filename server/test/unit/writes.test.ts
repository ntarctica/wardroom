// Writes on behalf of a caller go through writeAs, which re-checks the caller inside the transaction. Only
// authentication itself and setup and join, which have no caller, may open a transaction directly.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

const SRC = path.resolve(import.meta.dirname, '../../src');
const DIRECT = new Set(['auth.ts', 'redeem.ts']);

test('only auth.ts and redeem.ts open a transaction without the caller re-check', async () => {
  const offenders: string[] = [];
  for (const name of await readdir(SRC)) {
    if (!name.endsWith('.ts') || DIRECT.has(name)) continue;
    const source = await readFile(path.join(SRC, name), 'utf8');
    if (/\.transaction\(/.test(source)) offenders.push(name);
  }
  assert.deepEqual(offenders, [], 'use write(ctx, fn) or writeAs(db, caller, fn) for writes');
});
