import { isObject, type JsonObject } from './json.ts';

/** A validation failure; the message names the field. */
export class Invalid extends Error {}

function fail(message: string): never {
  throw new Invalid(message);
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  return `a ${typeof value}`;
}

/** A required string, trimmed, 1 to `max` characters. */
export function text(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null) fail(`\`${field}\` is required`);
  if (typeof value !== 'string') fail(`\`${field}\` must be a string, got ${describe(value)}`);
  const trimmed = value.trim();
  if (trimmed.length === 0) fail(`\`${field}\` must not be empty`);
  if (trimmed.length > max) fail(`\`${field}\` must be at most ${max} characters, got ${trimmed.length}`);
  return trimmed;
}

/** An optional string, trimmed, at most `max` characters; may be empty; `fallback` when absent or null. */
export function optionalText(value: unknown, field: string, max: number, fallback = ''): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string') fail(`\`${field}\` must be a string, got ${describe(value)}`);
  const trimmed = value.trim();
  if (trimmed.length > max) fail(`\`${field}\` must be at most ${max} characters, got ${trimmed.length}`);
  return trimmed;
}

export function oneOf<T extends string>(value: unknown, field: string, values: readonly T[], fallback?: T): T {
  if ((value === undefined || value === null) && fallback !== undefined) return fallback;
  if (value === undefined || value === null) fail(`\`${field}\` is required: one of ${values.join(', ')}`);
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
    fail(`\`${field}\` must be one of ${values.join(', ')}`);
  }
  return value as T;
}

export function object(value: unknown, field: string): JsonObject {
  if (value === undefined || value === null) fail(`\`${field}\` is required`);
  if (!isObject(value)) fail(`\`${field}\` must be an object, got ${describe(value)}`);
  return value;
}

/** An array of `min` to `max` entries, each read by `read`; `[]` when absent and `min` is 0. */
export function list<T>(
  value: unknown,
  field: string,
  min: number,
  max: number,
  read: (entry: unknown, field: string) => T,
): T[] {
  if ((value === undefined || value === null) && min === 0) return [];
  if (value === undefined || value === null) fail(`\`${field}\` is required`);
  if (!Array.isArray(value)) fail(`\`${field}\` must be an array, got ${describe(value)}`);
  if (value.length < min) fail(`\`${field}\` needs at least ${min} entries, got ${value.length}`);
  if (value.length > max) fail(`\`${field}\` allows at most ${max} entries, got ${value.length}`);
  return value.map((entry, i) => read(entry, `${field}[${i}]`));
}

export function textList(value: unknown, field: string, maxEntries: number, maxLength: number): string[] {
  return list(value, field, 0, maxEntries, (entry, name) => text(entry, name, maxLength));
}

export function integer(value: unknown, field: string, min: number, max: number, fallback?: number): number {
  if ((value === undefined || value === null) && fallback !== undefined) return fallback;
  if (value === undefined || value === null) fail(`\`${field}\` is required`);
  if (typeof value !== 'number' || !Number.isInteger(value)) fail(`\`${field}\` must be an integer`);
  if (value < min || value > max) fail(`\`${field}\` must be from ${min} to ${max}, got ${value}`);
  return value;
}

export function optionalBoolean(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') fail(`\`${field}\` must be true or false`);
  return value;
}

/** An `http` or `https` URL of at most `max` characters, or null when absent. */
export function optionalUrl(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null) return null;
  const s = text(value, field, max);
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    fail(`\`${field}\` must be an http or https URL`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') fail(`\`${field}\` must be an http or https URL`);
  return s;
}

export function check(condition: boolean, message: string): void {
  if (!condition) fail(message);
}
