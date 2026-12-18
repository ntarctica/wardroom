// Setup and join: a code becomes a person and a device. Hashing and key checks run first; every check-and-write runs
// in one synchronous transaction, since Durable Object input gates do not cover crypto.subtle awaits.
import { at, type RestContext } from './context.ts';
import { DEVICE_TOKEN_PREFIX, newSecret, normalizeInviteCode, type Secret, sha256, sha256Hex } from './credentials.ts';
import { hex } from './encoding.ts';
import { Refused } from './items.ts';
import { json, restError, type JsonObject } from './json.ts';
import { rateLimited, rateLimitedResponse, recordFailure } from './ratelimit.ts';
import {
  deviceJson,
  type InvitationRecord,
  insertDevice,
  insertPerson,
  type PersonRecord,
  pendingInvitationByCode,
  person,
  personJson,
} from './records.ts';
import { readSigningKey } from './signing.ts';
import { Invalid, text } from './validate.ts';

const MIN_SETUP_CODE = 22;

interface NewDeviceFields {
  label: string;
  signingKey: string;
  token: Secret;
}

function readCode(value: unknown): string {
  if (typeof value !== 'string') throw new Invalid('`code` is required: a string');
  return value.trim();
}

async function readNewDevice(body: JsonObject): Promise<NewDeviceFields> {
  const label = text(body.deviceLabel, 'deviceLabel', 60);
  const signingKey = await readSigningKey(body.signingKey);
  return { label, signingKey, token: await newSecret(DEVICE_TOKEN_PREFIX) };
}

/** Records the failure and answers 403 invalid_code. Returned, not thrown, so the transaction keeps the record. */
function invalidCode(ctx: RestContext, message: string): Response {
  recordFailure(ctx.db, ctx.group, ctx.clock);
  return restError(403, 'invalid_code', message);
}

function session(ctx: RestContext, member: PersonRecord, fields: NewDeviceFields): Response {
  const { label, signingKey, token } = fields;
  const device = insertDevice(ctx.db, member.id, { label, signingKey, tokenHash: token.hash }, at(ctx));
  return json({ token: token.value, person: personJson(member), device: deviceJson(device) });
}

export async function setup(ctx: RestContext, body: JsonObject): Promise<Response> {
  const code = readCode(body.code);
  const name = text(body.name, 'name', 60);
  const fields = await readNewDevice(body);
  const configured = ctx.setupCode;
  if (configured === undefined || configured.length < MIN_SETUP_CODE) {
    throw new Refused(403, 'setup_unavailable', 'no setup code is configured on this server');
  }
  // Equal-length digests let the comparison take the same time whatever the code's length or content.
  const [given, expected] = await Promise.all([sha256(code), sha256(configured)]);
  const matches = crypto.subtle.timingSafeEqual(given, expected);
  const codeHash = hex(given);
  return ctx.db.transaction(() => {
    if (rateLimited(ctx.db, ctx.group, ctx.clock)) return rateLimitedResponse();
    const used = ctx.db.sql.exec('SELECT 1 FROM setup_codes_used WHERE code_hash = ?', codeHash).toArray().length;
    if (!matches || used > 0) return invalidCode(ctx, 'the setup code is wrong or was already used');
    ctx.db.sql.exec('INSERT INTO setup_codes_used (code_hash, used_at) VALUES (?, ?)', codeHash, at(ctx));
    return session(ctx, insertPerson(ctx.db, name, 'owner', at(ctx)), fields);
  });
}

/** Who joins with `invitation`: a new person for a person invitation, the stored active person for a device one. */
function member(ctx: RestContext, invitation: InvitationRecord, body: JsonObject): PersonRecord | undefined {
  if (invitation.kind === 'person') {
    const name = text(body.name, 'name', 60);
    return insertPerson(ctx.db, name, invitation.role ?? 'contributor', at(ctx));
  }
  const existing = invitation.personId === null ? undefined : person(ctx.db, invitation.personId);
  return existing?.revokedAt === null ? existing : undefined;
}

export async function join(ctx: RestContext, body: JsonObject): Promise<Response> {
  const typed = readCode(body.code);
  const fields = await readNewDevice(body);
  const code = normalizeInviteCode(typed);
  const codeHash = code === undefined ? undefined : await sha256Hex(code);
  return ctx.db.transaction(() => {
    if (rateLimited(ctx.db, ctx.group, ctx.clock)) return rateLimitedResponse();
    const invitation = codeHash === undefined ? undefined : pendingInvitationByCode(ctx.db, codeHash, at(ctx));
    const joining = invitation && member(ctx, invitation, body);
    if (!invitation || !joining) return invalidCode(ctx, 'the code is unknown, used, expired or revoked');
    ctx.db.sql.exec('UPDATE invitations SET used_at = ? WHERE id = ?', at(ctx), invitation.id);
    return session(ctx, joining, fields);
  });
}
