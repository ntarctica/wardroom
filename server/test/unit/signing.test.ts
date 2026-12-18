import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base64url } from '../../src/encoding.ts';
import { answerMessage, verifyAnswer } from '../../src/signing.ts';

test('the signed message is five lines joined by a newline, with no trailing newline', () => {
  assert.equal(
    answerMessage('itm_0123456789abcdef', 'b', 'Because.', 'NONCE'),
    'wardroom-answer\nitm_0123456789abcdef\nb\nBecause.\nNONCE',
  );
});

test('no choice is an empty line and no text an empty line', () => {
  assert.equal(answerMessage('itm_1', null, 'Text only.', 'n'), 'wardroom-answer\nitm_1\n\nText only.\nn');
  assert.equal(answerMessage('itm_1', 'a', '', 'n'), 'wardroom-answer\nitm_1\na\n\nn');
});

async function keyPair() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { signingKey: base64url(raw), privateKey: pair.privateKey };
}

async function sign(privateKey: CryptoKey, message: string): Promise<string> {
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(message),
  );
  return base64url(new Uint8Array(sig));
}

test('verifyAnswer accepts the signature of the device key over the message', async () => {
  const key = await keyPair();
  const message = answerMessage('itm_1', 'a', '', 'n');
  assert.equal(await verifyAnswer(key.signingKey, message, await sign(key.privateKey, message)), true);
});

test('verifyAnswer refuses another message, another key and malformed signatures', async () => {
  const key = await keyPair();
  const other = await keyPair();
  const message = answerMessage('itm_1', 'a', '', 'n');
  const signature = await sign(key.privateKey, message);
  assert.equal(await verifyAnswer(key.signingKey, answerMessage('itm_1', 'b', '', 'n'), signature), false);
  assert.equal(await verifyAnswer(other.signingKey, message, signature), false);
  assert.equal(await verifyAnswer(key.signingKey, message, 'AAAA'), false);
  assert.equal(await verifyAnswer(key.signingKey, message, 'not base64url!'), false);
  assert.equal(await verifyAnswer(key.signingKey, message, `${signature}AA`), false);
});
