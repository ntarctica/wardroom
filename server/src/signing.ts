// Device signing keys and signed answers: ECDSA P-256 with SHA-256, keys and signatures as unpadded base64url.
import { base64url, fromBase64url } from './encoding.ts';
import { Invalid } from './validate.ts';

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const POINT_LENGTH = 65;
const SIGNATURE_LENGTH = 64;

/** The five lines a device signs, joined by `\n` with no trailing newline. */
export function answerMessage(itemId: string, choice: string | null, text: string, nonce: string): string {
  return ['wardroom-answer', itemId, choice ?? '', text, nonce].join('\n');
}

function importKey(point: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', point, ECDSA, false, ['verify']);
}

/**
 * The `signingKey` field: a 65-byte uncompressed P-256 point. Importing it checks that the point is on the curve.
 * The length and prefix are checked first, since WebCrypto also accepts the 33-byte compressed form.
 */
export async function readSigningKey(value: unknown): Promise<string> {
  const bytes = typeof value === 'string' ? fromBase64url(value) : undefined;
  if (!bytes || bytes.length !== POINT_LENGTH || bytes[0] !== 4) {
    throw new Invalid('`signingKey` must be a P-256 public key: the 65-byte uncompressed point as base64url');
  }
  try {
    await importKey(bytes);
  } catch {
    throw new Invalid('`signingKey` is not a point on the P-256 curve');
  }
  return base64url(bytes);
}

/** Whether `signature` (64-byte r || s, base64url) signs `message` under `signingKey`. */
export async function verifyAnswer(signingKey: string, message: string, signature: string): Promise<boolean> {
  const point = fromBase64url(signingKey);
  const sig = fromBase64url(signature);
  if (!point || !sig || sig.length !== SIGNATURE_LENGTH) return false;
  try {
    const key = await importKey(point);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, new TextEncoder().encode(message));
  } catch {
    return false;
  }
}
