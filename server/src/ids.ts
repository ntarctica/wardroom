export const ITEM_ID = /^itm_[0-9a-f]{16}$/;
export const IDEA_ID = /^idea_[0-9a-f]{16}$/;

type Prefix = 'itm_' | 'idea_' | 'per_' | 'dev_' | 'key_' | 'inv_';

/** A prefix and 16 lowercase hex characters from 8 random bytes. */
export function newId(prefix: Prefix): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return prefix + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** ISO 8601 UTC with milliseconds. */
export function now(): string {
  return new Date().toISOString();
}

/** `ms` since the epoch as ISO 8601 UTC with milliseconds. */
export function iso(ms: number): string {
  return new Date(ms).toISOString();
}
