// Answers and challenges. Hosted answers to high-risk asks carry a device signature over a server-issued nonce.
import { requireItemAccess } from './auth.ts';
import { at, type RestContext } from './context.ts';
import { randomBase64url } from './credentials.ts';
import type { ItemRecord } from './db.ts';
import { iso } from './ids.ts';
import { type AnswerFields, answerFields, applyAnswer, load, Refused, requireKind, requireOpen } from './items.ts';
import { type JsonObject, json } from './json.ts';
import { answerMessage, verifyAnswer } from './signing.ts';

const CHALLENGE_MS = 5 * 60 * 1000;
// Challenges expired this long ago are deleted when a new one is issued.
const CHALLENGE_KEEP_MS = 60 * 60 * 1000;

function loadFor(ctx: RestContext, id: string): ItemRecord {
  const record = load(ctx.db, id);
  requireItemAccess(ctx.caller, record);
  return record;
}

function device(ctx: RestContext) {
  if (!ctx.caller) throw new Error('a signed answer needs a signed-in device');
  return ctx.caller.device;
}

export function challenge(ctx: RestContext, id: string): Response {
  const deviceId = device(ctx).id;
  const issued = ctx.db.transaction(() => {
    const record = loadFor(ctx, id);
    requireKind(record, 'ask');
    requireOpen(record);
    if (record.risk !== 'high') throw new Refused(409, 'not_high_risk', `ask ${id} is low risk and needs no signature`);
    const nonce = randomBase64url(32);
    const expiresAt = iso(ctx.clock + CHALLENGE_MS);
    ctx.db.sql.exec('DELETE FROM challenges WHERE expires_at < ?', iso(ctx.clock - CHALLENGE_KEEP_MS));
    ctx.db.sql.exec(
      'INSERT INTO challenges (nonce, item_id, device_id, expires_at) VALUES (?, ?, ?, ?)',
      nonce,
      id,
      deviceId,
      expiresAt,
    );
    return { nonce, expiresAt };
  });
  return json(issued);
}

interface Proof {
  nonce: string;
  signature: string;
}

function readProof(body: JsonObject): Proof {
  const { nonce, signature } = body;
  if (typeof nonce !== 'string' || typeof signature !== 'string') {
    throw new Refused(403, 'signature_required', 'an answer to a high-risk ask needs `nonce` and `signature`');
  }
  return { nonce, signature };
}

/** Uses up the nonce when it was issued for this item and device and is fresh; otherwise the refusal. */
function useNonce(ctx: RestContext, itemId: string, nonce: string): Refused | undefined {
  const row = ctx.db.sql
    .exec(
      'SELECT expires_at, used_at FROM challenges WHERE nonce = ? AND item_id = ? AND device_id = ?',
      nonce,
      itemId,
      device(ctx).id,
    )
    .toArray()[0];
  if (!row) return new Refused(403, 'invalid_signature', 'the nonce was not issued for this item and device');
  if (row.used_at !== null || String(row.expires_at) <= at(ctx)) {
    return new Refused(409, 'stale_challenge', 'the challenge expired or was used; get a new one');
  }
  ctx.db.sql.exec('UPDATE challenges SET used_at = ? WHERE nonce = ?', at(ctx), nonce);
  return undefined;
}

function checked(ctx: RestContext, id: string, body: JsonObject): { record: ItemRecord; fields: AnswerFields } {
  const record = loadFor(ctx, id);
  return { record, fields: answerFields(record, body) };
}

/** Verifies the signature first, then checks and uses the nonce and saves the answer in one transaction. */
async function signedAnswer(ctx: RestContext, id: string, body: JsonObject, fields: AnswerFields): Promise<ItemRecord> {
  const proof = readProof(body);
  const message = answerMessage(id, fields.choice, fields.text, proof.nonce);
  const valid = await verifyAnswer(device(ctx).signingKey, message, proof.signature);
  const outcome = ctx.db.transaction((): ItemRecord | Refused => {
    const current = checked(ctx, id, body);
    const refused = useNonce(ctx, id, proof.nonce);
    if (refused) return refused;
    // Returned rather than thrown, so the transaction keeps the nonce used up.
    if (!valid) return new Refused(403, 'invalid_signature', 'the signature does not verify with this device key');
    ctx.db.sql.exec('DELETE FROM challenges WHERE item_id = ?', id);
    return applyAnswer(ctx.db, current.record, current.fields);
  });
  if (outcome instanceof Refused) throw outcome;
  return outcome;
}

/** Answers an ask. Local mode and low-risk asks need no signature. */
export async function answerItem(ctx: RestContext, id: string, body: JsonObject): Promise<ItemRecord> {
  const first = ctx.db.transaction((): { answered: ItemRecord } | { fields: AnswerFields } => {
    const { record, fields } = checked(ctx, id, body);
    if (ctx.hosted && record.risk === 'high') return { fields };
    return { answered: applyAnswer(ctx.db, record, fields) };
  });
  if ('answered' in first) return first.answered;
  return signedAnswer(ctx, id, body, first.fields);
}
