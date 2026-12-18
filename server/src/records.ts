// People, devices, agent keys and invitations as stored, and as the API shows them.
import type { Db } from './db.ts';
import { newId } from './ids.ts';
import type { JsonObject } from './json.ts';

export const ROLES = ['owner', 'contributor'] as const;
export type Role = (typeof ROLES)[number];

export interface PersonRecord {
  id: string;
  name: string;
  role: Role;
  createdAt: string;
  revokedAt: string | null;
}

export interface DeviceRecord {
  id: string;
  personId: string;
  label: string;
  signingKey: string;
  createdAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
}

export interface AgentKeyRecord {
  id: string;
  personId: string;
  /** The device it was created on; null for keys created before this was recorded. */
  createdByDevice: string | null;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface InvitationRecord {
  id: string;
  kind: 'person' | 'device';
  role: Role | null;
  personId: string | null;
  createdBy: string;
  /** The device it was created on; null for invitations created before this was recorded. */
  createdByDevice: string | null;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  voidedAt: string | null;
}

type Row = Record<string, SqlStorageValue>;

function orNull(value: SqlStorageValue | undefined): string | null {
  return value === null || value === undefined ? null : String(value);
}

function toPerson(r: Row): PersonRecord {
  return {
    id: String(r.id),
    name: String(r.name),
    role: r.role as Role,
    createdAt: String(r.created_at),
    revokedAt: orNull(r.revoked_at),
  };
}

function toDevice(r: Row): DeviceRecord {
  return {
    id: String(r.id),
    personId: String(r.person_id),
    label: String(r.label),
    signingKey: String(r.signing_key),
    createdAt: String(r.created_at),
    lastSeenAt: orNull(r.last_seen_at),
    revokedAt: orNull(r.revoked_at),
  };
}

function toAgentKey(r: Row): AgentKeyRecord {
  return {
    id: String(r.id),
    personId: String(r.person_id),
    createdByDevice: orNull(r.created_by_device),
    label: String(r.label),
    createdAt: String(r.created_at),
    lastUsedAt: orNull(r.last_used_at),
    revokedAt: orNull(r.revoked_at),
  };
}

function toInvitation(r: Row): InvitationRecord {
  return {
    id: String(r.id),
    kind: r.kind as 'person' | 'device',
    role: orNull(r.role) as Role | null,
    personId: orNull(r.person_id),
    createdBy: String(r.created_by),
    createdByDevice: orNull(r.created_by_device),
    createdAt: String(r.created_at),
    expiresAt: String(r.expires_at),
    usedAt: orNull(r.used_at),
    voidedAt: orNull(r.voided_at),
  };
}

export function personJson(p: PersonRecord): JsonObject {
  return { id: p.id, name: p.name, role: p.role, createdAt: p.createdAt, revokedAt: p.revokedAt };
}

export function deviceJson(d: DeviceRecord): JsonObject {
  return { id: d.id, label: d.label, createdAt: d.createdAt, lastSeenAt: d.lastSeenAt, revokedAt: d.revokedAt };
}

export function agentKeyJson(k: AgentKeyRecord): JsonObject {
  return {
    id: k.id,
    label: k.label,
    createdByDevice: k.createdByDevice,
    createdAt: k.createdAt,
    lastUsedAt: k.lastUsedAt,
    revokedAt: k.revokedAt,
  };
}

export function invitationJson(i: InvitationRecord): JsonObject {
  return {
    id: i.id,
    kind: i.kind,
    role: i.role,
    personId: i.personId,
    createdBy: i.createdBy,
    createdByDevice: i.createdByDevice,
    createdAt: i.createdAt,
    expiresAt: i.expiresAt,
  };
}

function first<T>(db: Db, map: (r: Row) => T, query: string, ...bindings: SqlStorageValue[]): T | undefined {
  const row = db.sql.exec(query, ...bindings).toArray()[0];
  return row ? map(row) : undefined;
}

function all<T>(db: Db, map: (r: Row) => T, query: string, ...bindings: SqlStorageValue[]): T[] {
  return db.sql
    .exec(query, ...bindings)
    .toArray()
    .map((r) => map(r));
}

export function person(db: Db, id: string): PersonRecord | undefined {
  return first(db, toPerson, 'SELECT * FROM people WHERE id = ?', id);
}

export function people(db: Db): PersonRecord[] {
  return all(db, toPerson, 'SELECT * FROM people ORDER BY seq');
}

export function device(db: Db, id: string): DeviceRecord | undefined {
  return first(db, toDevice, 'SELECT * FROM devices WHERE id = ?', id);
}

export function devicesOf(db: Db, personId: string): DeviceRecord[] {
  return all(db, toDevice, 'SELECT * FROM devices WHERE person_id = ? ORDER BY seq', personId);
}

export function agentKey(db: Db, id: string): AgentKeyRecord | undefined {
  return first(db, toAgentKey, 'SELECT * FROM agent_keys WHERE id = ?', id);
}

export function agentKeysOf(db: Db, personId: string): AgentKeyRecord[] {
  return all(db, toAgentKey, 'SELECT * FROM agent_keys WHERE person_id = ? ORDER BY seq', personId);
}

/** The active device whose token hashes to `hash`. */
export function deviceByToken(db: Db, hash: string): DeviceRecord | undefined {
  return first(db, toDevice, 'SELECT * FROM devices WHERE token_hash = ? AND revoked_at IS NULL', hash);
}

/** The active agent key that hashes to `hash`. */
export function agentKeyByHash(db: Db, hash: string): AgentKeyRecord | undefined {
  return first(db, toAgentKey, 'SELECT * FROM agent_keys WHERE key_hash = ? AND revoked_at IS NULL', hash);
}

export function invitation(db: Db, id: string): InvitationRecord | undefined {
  return first(db, toInvitation, 'SELECT * FROM invitations WHERE id = ?', id);
}

const PENDING = 'used_at IS NULL AND voided_at IS NULL AND expires_at > ?';

/** The pending invitation whose code hashes to `hash` at time `at`. */
export function pendingInvitationByCode(db: Db, hash: string, at: string): InvitationRecord | undefined {
  return first(db, toInvitation, `SELECT * FROM invitations WHERE code_hash = ? AND ${PENDING}`, hash, at);
}

/** Pending invitations at time `at`, newest first. */
export function pendingInvitations(db: Db, at: string): InvitationRecord[] {
  return all(db, toInvitation, `SELECT * FROM invitations WHERE ${PENDING} ORDER BY seq DESC`, at);
}

export function isPending(i: InvitationRecord, at: string): boolean {
  return i.usedAt === null && i.voidedAt === null && i.expiresAt > at;
}

export function insertPerson(db: Db, name: string, role: Role, at: string): PersonRecord {
  const p: PersonRecord = { id: newId('per_'), name, role, createdAt: at, revokedAt: null };
  db.sql.exec('INSERT INTO people (id, name, role, created_at) VALUES (?, ?, ?, ?)', p.id, name, role, at);
  return p;
}

export interface NewDevice {
  label: string;
  signingKey: string;
  tokenHash: string;
}

export function insertDevice(db: Db, personId: string, d: NewDevice, at: string): DeviceRecord {
  const id = newId('dev_');
  db.sql.exec(
    'INSERT INTO devices (id, person_id, label, token_hash, signing_key, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    id,
    personId,
    d.label,
    d.tokenHash,
    d.signingKey,
    at,
  );
  return { id, personId, label: d.label, signingKey: d.signingKey, createdAt: at, lastSeenAt: null, revokedAt: null };
}

export interface NewAgentKey {
  personId: string;
  createdByDevice: string;
  label: string;
  keyHash: string;
}

export function insertAgentKey(db: Db, k: NewAgentKey, at: string): AgentKeyRecord {
  const id = newId('key_');
  db.sql.exec(
    'INSERT INTO agent_keys (id, person_id, created_by_device, label, key_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    id,
    k.personId,
    k.createdByDevice,
    k.label,
    k.keyHash,
    at,
  );
  const { personId, createdByDevice, label } = k;
  return { id, personId, createdByDevice, label, createdAt: at, lastUsedAt: null, revokedAt: null };
}

export type NewInvitation = Omit<InvitationRecord, 'id' | 'usedAt' | 'voidedAt'>;

export function insertInvitation(db: Db, i: NewInvitation, codeHash: string): InvitationRecord {
  const id = newId('inv_');
  db.sql.exec(
    `INSERT INTO invitations
       (id, kind, role, person_id, code_hash, created_by, created_by_device, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    i.kind,
    i.role,
    i.personId,
    codeHash,
    i.createdBy,
    i.createdByDevice,
    i.createdAt,
    i.expiresAt,
  );
  return { ...i, id, usedAt: null, voidedAt: null };
}
