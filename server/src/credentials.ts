// Making and reading secrets: device tokens, agent keys, invitation codes, nonces and their SHA-256 hashes.
import { base64url, hex } from './encoding.ts';

export const DEVICE_TOKEN_PREFIX = 'wdd_';
export const AGENT_KEY_PREFIX = 'wda_';

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_LENGTH = 8;
const CODE = /^[2-9A-HJ-NP-Z]{8}$/;

export async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

export async function sha256Hex(text: string): Promise<string> {
  return hex(await sha256(text));
}

export function randomBase64url(byteLength: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export interface Secret {
  /** Shown once, to the caller that created it. */
  value: string;
  /** What is stored. */
  hash: string;
}

/** A device token or agent key: the prefix and 32 random bytes as base64url. */
export async function newSecret(prefix: typeof DEVICE_TOKEN_PREFIX | typeof AGENT_KEY_PREFIX): Promise<Secret> {
  const value = prefix + randomBase64url(32);
  return { value, hash: await sha256Hex(value) };
}

/** 8 characters from a 32-letter alphabet; 256 is a multiple of 32, so `& 31` is unbiased. */
export function newInviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (b) => CODE_ALPHABET[b & 31]).join('');
}

/** An invitation code as typed: trimmed and uppercased; undefined when it cannot be a code. */
export function normalizeInviteCode(text: string): string | undefined {
  const code = text.trim().toUpperCase();
  return CODE.test(code) ? code : undefined;
}

/** The token of an `Authorization: Bearer <token>` header; undefined for any other scheme or none. */
export function bearer(header: string | null): string | undefined {
  const match = /^Bearer +(\S+)$/i.exec((header ?? '').trim());
  return match?.[1];
}
