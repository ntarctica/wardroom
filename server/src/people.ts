// The caller, the people list, agent keys, and revocation with the last-owner rule.
import { at, type RestContext, write } from './context.ts';
import { AGENT_KEY_PREFIX, newSecret } from './credentials.ts';
import type { Db } from './db.ts';
import { Refused } from './items.ts';
import { type JsonObject, json } from './json.ts';
import {
  agentKey,
  agentKeyJson,
  agentKeysOf,
  device,
  deviceJson,
  devicesOf,
  insertAgentKey,
  people,
  person,
  personJson,
} from './records.ts';
import { text } from './validate.ts';

function caller(ctx: RestContext) {
  if (!ctx.caller) throw new Error('this route needs a signed-in caller');
  return ctx.caller;
}

export function me(ctx: RestContext): Response {
  const { person: p, device: d } = caller(ctx);
  return json({ person: personJson(p), device: deviceJson(d) });
}

export function listPeople(ctx: RestContext): Response {
  const list = people(ctx.db).map((p) => ({
    ...personJson(p),
    devices: devicesOf(ctx.db, p.id).map(deviceJson),
    agentKeys: agentKeysOf(ctx.db, p.id).map(agentKeyJson),
  }));
  return json({ people: list });
}

export async function createAgentKey(ctx: RestContext, body: JsonObject): Promise<Response> {
  const label = text(body.label, 'label', 60);
  const secret = await newSecret(AGENT_KEY_PREFIX);
  const { person: owner, device: from } = caller(ctx);
  const fields = { personId: owner.id, createdByDevice: from.id, label, keyHash: secret.hash };
  const created = write(ctx, () => insertAgentKey(ctx.db, fields, at(ctx)));
  return json({ ...agentKeyJson(created), key: secret.value }, 201);
}

/** Throws 409 last_owner when no active device of an active owner is left; the transaction then rolls back. */
function requireOwnerRemains(db: Db): void {
  const remaining = db.sql
    .exec(
      `SELECT COUNT(*) AS n FROM devices d JOIN people p ON p.id = d.person_id
       WHERE d.revoked_at IS NULL AND p.revoked_at IS NULL AND p.role = 'owner'`,
    )
    .one().n;
  if (Number(remaining) === 0) {
    throw new Refused(409, 'last_owner', 'this would leave no active device of an active owner');
  }
}

function notFound(what: string, id: string): Refused {
  return new Refused(404, 'not_found', `no ${what} ${id}`);
}

/** Revokes the device and the agent keys created on it, and voids the pending invitations created on it. */
export function revokeDevice(ctx: RestContext, id: string): Response {
  const when = at(ctx);
  const revoked = write(ctx, () => {
    const found = device(ctx.db, id);
    if (!found) throw notFound('device', id);
    if (found.revokedAt !== null) return found;
    const sql = ctx.db.sql;
    sql.exec('UPDATE devices SET revoked_at = ? WHERE id = ?', when, id);
    sql.exec('UPDATE agent_keys SET revoked_at = ? WHERE created_by_device = ? AND revoked_at IS NULL', when, id);
    sql.exec(
      'UPDATE invitations SET voided_at = ? WHERE created_by_device = ? AND used_at IS NULL AND voided_at IS NULL',
      when,
      id,
    );
    requireOwnerRemains(ctx.db);
    return { ...found, revokedAt: when };
  });
  return json(deviceJson(revoked));
}

export function revokeAgentKey(ctx: RestContext, id: string): Response {
  const revoked = write(ctx, () => {
    const found = agentKey(ctx.db, id);
    if (!found) throw notFound('agent key', id);
    if (found.revokedAt !== null) return found;
    ctx.db.sql.exec('UPDATE agent_keys SET revoked_at = ? WHERE id = ?', at(ctx), id);
    return { ...found, revokedAt: at(ctx) };
  });
  return json(agentKeyJson(revoked));
}

/** Revokes the person, their devices and agent keys, and voids invitations they made and device invitations for them. */
export function revokePerson(ctx: RestContext, id: string): Response {
  const when = at(ctx);
  const revoked = write(ctx, () => {
    const found = person(ctx.db, id);
    if (!found) throw notFound('person', id);
    if (found.revokedAt !== null) return found;
    const sql = ctx.db.sql;
    sql.exec('UPDATE people SET revoked_at = ? WHERE id = ?', when, id);
    sql.exec('UPDATE devices SET revoked_at = ? WHERE person_id = ? AND revoked_at IS NULL', when, id);
    sql.exec('UPDATE agent_keys SET revoked_at = ? WHERE person_id = ? AND revoked_at IS NULL', when, id);
    sql.exec(
      `UPDATE invitations SET voided_at = ?
       WHERE used_at IS NULL AND voided_at IS NULL AND (created_by = ? OR person_id = ?)`,
      when,
      id,
      id,
    );
    requireOwnerRemains(ctx.db);
    return { ...found, revokedAt: when };
  });
  return json(personJson(revoked));
}
