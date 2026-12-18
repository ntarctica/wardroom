// Person and device invitations: create, list pending, revoke. Redemption is in redeem.ts.
import { forbiddenRole, isOwner } from './auth.ts';
import { at, type RestContext, write } from './context.ts';
import { newInviteCode, sha256Hex } from './credentials.ts';
import { iso } from './ids.ts';
import { Refused } from './items.ts';
import { type JsonObject, json } from './json.ts';
import {
  type InvitationRecord,
  insertInvitation,
  invitation,
  invitationJson,
  isPending,
  type NewInvitation,
  pendingInvitations,
  person,
  ROLES,
} from './records.ts';
import { Invalid, oneOf } from './validate.ts';

const LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const KINDS = ['person', 'device'] as const;

function caller(ctx: RestContext) {
  if (!ctx.caller) throw new Error('invitations need a signed-in caller');
  return ctx.caller;
}

/** The person a device invitation is for: the caller, or with `personId` an active person named by an owner. */
function deviceTarget(ctx: RestContext, body: JsonObject): { personId: string; check: boolean } {
  const me = caller(ctx);
  if (body.personId === undefined || body.personId === null) return { personId: me.person.id, check: false };
  if (!isOwner(me)) throw forbiddenRole('only an owner can invite a device for another person');
  if (typeof body.personId !== 'string') throw new Invalid('`personId` must be a person id string');
  return { personId: body.personId, check: true };
}

function readInvitation(ctx: RestContext, body: JsonObject): { fields: NewInvitation; check: boolean } {
  const kind = oneOf(body.kind, 'kind', KINDS);
  const common = {
    kind,
    createdBy: caller(ctx).person.id,
    createdByDevice: caller(ctx).device.id,
    createdAt: at(ctx),
    expiresAt: iso(ctx.clock + LIFETIME_MS),
  };
  if (kind === 'person') {
    if (!isOwner(ctx.caller)) throw forbiddenRole('only an owner can invite a person');
    return { fields: { ...common, role: oneOf(body.role, 'role', ROLES), personId: null }, check: false };
  }
  const target = deviceTarget(ctx, body);
  return { fields: { ...common, role: null, personId: target.personId }, check: target.check };
}

export async function createInvitation(ctx: RestContext, body: JsonObject): Promise<Response> {
  const { fields, check } = readInvitation(ctx, body);
  const code = newInviteCode();
  const codeHash = await sha256Hex(code);
  const created = write(ctx, () => {
    if (check && fields.personId !== null && person(ctx.db, fields.personId)?.revokedAt !== null) {
      throw new Invalid('`personId` must be the id of an active person');
    }
    return insertInvitation(ctx.db, fields, codeHash);
  });
  const link = `wardroom://join?${new URLSearchParams({ server: ctx.origin, code })}`;
  return json({ ...invitationJson(created), code, link }, 201);
}

export function listInvitations(ctx: RestContext): Response {
  return json({ invitations: pendingInvitations(ctx.db, at(ctx)).map(invitationJson) });
}

export function revokeInvitation(ctx: RestContext, id: string): Response {
  const voided = write(ctx, (): InvitationRecord => {
    const found = invitation(ctx.db, id);
    if (!found) throw new Refused(404, 'not_found', `no invitation ${id}`);
    if (!isPending(found, at(ctx))) throw new Refused(409, 'not_pending', `invitation ${id} is not pending`);
    ctx.db.sql.exec('UPDATE invitations SET voided_at = ? WHERE id = ?', at(ctx), id);
    return { ...found, voidedAt: at(ctx) };
  });
  return json(invitationJson(voided));
}
