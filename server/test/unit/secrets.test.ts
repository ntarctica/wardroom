import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findSecrets, scanIndex } from '../../tools/secret-scan.ts';

// Samples are assembled at run time, so this file itself never matches the scan.
const token = (prefix: string, body: string) => `${prefix}_${body}`;
const real = 'q7Lm2Vb9Rt4Kw8Zn3Hy6Fd1Sg5Jc0Ae2Ub7Oi9Qe4Xa';

test('a real-looking device token or agent key is found, with the rule and not the value', () => {
  const found = findSecrets('apple/Example.swift', `let t = "${token('wdd', real)}"`);
  assert.deepEqual(found, [{ path: 'apple/Example.swift', rule: 'Wardroom device token or agent key' }]);
  assert.equal(findSecrets('a.ts', token('wda', real)).length, 1);
  assert.ok(!JSON.stringify(found).includes(real));
});

test('test placeholders made of one repeated letter are allowed', () => {
  assert.deepEqual(findSecrets('Tests/AuthExamples.swift', token('wdd', 'A'.repeat(43))), []);
  assert.deepEqual(findSecrets('Tests/PeopleTests.swift', token('wda', 'B'.repeat(43))), []);
});

test('private keys, Cloudflare tokens and Anthropic keys are found', () => {
  assert.equal(findSecrets('k.txt', `-----${'BEGIN'} EC PRIVATE KEY-----`).length, 1);
  assert.equal(findSecrets('k.txt', `-----${'BEGIN'} PRIVATE KEY-----`).length, 1);
  assert.equal(findSecrets('c.txt', token('cfat', real)).length, 1);
  assert.equal(findSecrets('c.txt', `${'sk'}-ant-api03-${real}`).length, 1);
});

test('files that hold secrets by convention are found by name', () => {
  for (const path of ['.env', 'server/.env.production', '.dev.vars', 'certs/push.p8', 'a/key.pem', 'b.p12']) {
    assert.deepEqual(findSecrets(path, ''), [{ path, rule: 'file type that holds secrets' }], path);
  }
  assert.deepEqual(findSecrets('.env.example', ''), []);
  assert.deepEqual(findSecrets('server/src/env.d.ts', ''), []);
});

test('ordinary source is clean', () => {
  assert.deepEqual(findSecrets('server/src/credentials.ts', "const prefix = 'wdd_';"), []);
  assert.deepEqual(findSecrets('README.md', 'Bearer wda_...'), []);
});

test('a token glued to other text, or followed by a dash, is still found', () => {
  for (const sample of [
    `Bearer%20${token('wdd', real)}`,
    `TOKEN_${token('wdd', real)}`,
    `x${token('wda', real)}`,
    `${token('wdd', real)}-`,
  ]) {
    assert.equal(findSecrets('a.ts', sample).length, 1, sample);
  }
});

test('PGP private keys and .envrc files are found; Keynote files are not', () => {
  assert.equal(findSecrets('k.asc', `-----${'BEGIN'} PGP PRIVATE KEY BLOCK-----`).length, 1);
  assert.deepEqual(findSecrets('.envrc', ''), [{ path: '.envrc', rule: 'file type that holds secrets' }]);
  assert.deepEqual(findSecrets('docs/Pitch.key', ''), []);
});

test('the scan reads what is staged, not the working copy, and skips no file for its size', () => {
  const dir = mkdtempSync(join(tmpdir(), 'secret-scan-'));
  try {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
    git('init', '-q');
    writeFileSync(join(dir, 'leak.ts'), `const t = "${token('wdd', real)}";\n`);
    writeFileSync(join(dir, 'big.json'), `"${token('wda', real)}"${' '.repeat(2_100_000)}`);
    git('add', 'leak.ts', 'big.json');
    writeFileSync(join(dir, 'leak.ts'), 'const t = "";\n');
    assert.deepEqual(scanIndex(dir), [
      { path: 'big.json', rule: 'Wardroom device token or agent key' },
      { path: 'leak.ts', rule: 'Wardroom device token or agent key' },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
