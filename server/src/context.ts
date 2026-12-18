import { type DeviceCaller, writeAs } from './auth.ts';
import type { Db } from './db.ts';
import { iso } from './ids.ts';
import type { Waiters } from './waiters.ts';

/** What a REST request runs with. */
export interface RestContext {
  db: Db;
  waiters: Waiters;
  /** False in local mode, where there are no credentials and no roles. */
  hosted: boolean;
  /** The signed-in device and its person; undefined in local mode and for setup and join. */
  caller: DeviceCaller | undefined;
  /** The request's time in ms. */
  clock: number;
  /** The server's origin, for invitation links. */
  origin: string;
  /** The `WARDROOM_SETUP_CODE` secret. */
  setupCode: string | undefined;
  /** The caller's rate-limit group, from `CF-Connecting-IP`. */
  group: string;
}

export function at(ctx: RestContext): string {
  return iso(ctx.clock);
}

/** A write on behalf of the caller: one transaction that first re-checks the caller is active. */
export function write<T>(ctx: RestContext, fn: () => T): T {
  return writeAs(ctx.db, ctx.caller, fn);
}
