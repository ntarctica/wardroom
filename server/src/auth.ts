// Hosted credentials: who a request comes from, and what their role lets them do.
import { AGENT_KEY_PREFIX, bearer, DEVICE_TOKEN_PREFIX, sha256Hex } from './credentials.ts';
import type { Db, ItemRecord } from './db.ts';
import { Refused } from './items.ts';
import { restError } from './json.ts';
import {
  type AgentKeyRecord,
  agentKey,
  agentKeyByHash,
  type DeviceRecord,
  device,
  deviceByToken,
  type PersonRecord,
  person,
} from './records.ts';

export interface DeviceCaller {
  person: PersonRecord;
  device: DeviceRecord;
}

export interface AgentCaller {
  person: PersonRecord;
  key: AgentKeyRecord;
}

function activePerson(db: Db, id: string): PersonRecord | undefined {
  const p = person(db, id);
  return p && p.revokedAt === null ? p : undefined;
}

/** The device a `wdd_` token belongs to, while it and its person are active. Records the time it was seen. */
export async function authenticateDevice(db: Db, header: string | null, at: string): Promise<DeviceCaller | undefined> {
  const token = bearer(header);
  if (!token?.startsWith(DEVICE_TOKEN_PREFIX)) return undefined;
  const hash = await sha256Hex(token);
  return db.transaction(() => {
    const device = deviceByToken(db, hash);
    const owner = device && activePerson(db, device.personId);
    if (!device || !owner) return undefined;
    db.sql.exec('UPDATE devices SET last_seen_at = ? WHERE id = ?', at, device.id);
    return { person: owner, device: { ...device, lastSeenAt: at } };
  });
}

/** The agent key a `wda_` key matches, while it and the person who created it are active. Records its use. */
export async function authenticateAgent(db: Db, header: string | null, at: string): Promise<AgentCaller | undefined> {
  const token = bearer(header);
  if (!token?.startsWith(AGENT_KEY_PREFIX)) return undefined;
  const hash = await sha256Hex(token);
  return db.transaction(() => {
    const key = agentKeyByHash(db, hash);
    const creator = key && activePerson(db, key.personId);
    if (!key || !creator) return undefined;
    db.sql.exec('UPDATE agent_keys SET last_used_at = ? WHERE id = ?', at, key.id);
    return { person: creator, key: { ...key, lastUsedAt: at } };
  });
}

export type Caller = DeviceCaller | AgentCaller;

/** A write found its caller revoked since authentication. Thrown inside the transaction, so it rolls back. */
export class Revoked extends Error {}

function stillActive(db: Db, caller: Caller): boolean {
  const credential = 'device' in caller ? device(db, caller.device.id) : agentKey(db, caller.key.id);
  return credential?.revokedAt === null && activePerson(db, caller.person.id) !== undefined;
}

/**
 * Runs `fn` in one transaction after checking, inside it, that the caller's device or agent key and person are still
 * active. Authentication runs before the body is read and before crypto awaits, so a revocation can land in between;
 * every write on behalf of a caller goes through here. Without a caller (local mode, setup, join) there is no check.
 */
export function writeAs<T>(db: Db, caller: Caller | undefined, fn: () => T): T {
  return db.transaction(() => {
    if (caller && !stillActive(db, caller)) throw new Revoked('the caller was revoked during the request');
    return fn();
  });
}

export function unauthorized(): Response {
  const res = restError(401, 'unauthorized', 'a valid credential is required: Authorization: Bearer <token>');
  res.headers.set('WWW-Authenticate', 'Bearer');
  return res;
}

export function forbiddenRole(message: string): Refused {
  return new Refused(403, 'forbidden_role', message);
}

export function isOwner(caller: DeviceCaller | undefined): boolean {
  return caller === undefined || caller.person.role === 'owner';
}

/** A contributor may act only on an ask to contributors. No caller means local mode, where there are no roles. */
export function requireItemAccess(caller: DeviceCaller | undefined, item: ItemRecord): void {
  if (isOwner(caller)) return;
  if (item.kind === 'ask' && item.body.to === 'contributor') return;
  throw forbiddenRole(`item ${item.id} is not an ask to contributors`);
}
