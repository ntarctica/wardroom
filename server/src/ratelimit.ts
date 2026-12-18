// Wrong setup and join codes, counted per address group and in all over the last hour.
import type { Db } from './db.ts';
import { restError } from './json.ts';

const WINDOW_MS = 60 * 60 * 1000;
const GROUP_LIMIT = 10;
const TOTAL_LIMIT = 100;

function count(db: Db, where: string, ...bindings: SqlStorageValue[]): number {
  return Number(db.sql.exec(`SELECT COUNT(*) AS n FROM redeem_failures WHERE ${where}`, ...bindings).one().n);
}

/** Whether setup and join answer 429 for `group` at time `clock` (ms). */
export function rateLimited(db: Db, group: string, clock: number): boolean {
  const since = clock - WINDOW_MS;
  return count(db, 'grp = ? AND at > ?', group, since) >= GROUP_LIMIT || count(db, 'at > ?', since) >= TOTAL_LIMIT;
}

/** Records a 403 invalid_code and deletes failures older than the window. */
export function recordFailure(db: Db, group: string, clock: number): void {
  db.sql.exec('DELETE FROM redeem_failures WHERE at <= ?', clock - WINDOW_MS);
  db.sql.exec('INSERT INTO redeem_failures (grp, at) VALUES (?, ?)', group, clock);
}

export function rateLimitedResponse(): Response {
  return restError(429, 'rate_limited', 'too many wrong codes; try again later');
}
