// Creating items and the owner's actions on them: answer, reverse, review, feedback.
import type { Db, ItemRecord, Kind } from './db.ts';
import { ITEM_ID, newId, now } from './ids.ts';
import type { NewItem, NewProposal } from './inputs.ts';
import type { JsonObject } from './json.ts';
import { check, integer, Invalid, oneOf, optionalText, text } from './validate.ts';

/** A refused REST action: 404 or 409 with an error code. */
export class Refused extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const MARKS = ['didnt_need_to_ask', 'should_have_asked', 'unclear', 'opened_code'] as const;
const REVIEW_ACTIONS = ['approve', 'comment', 'decline'] as const;
const REVIEW_STATE: Record<string, string> = { approve: 'approved', comment: 'changes_requested', decline: 'declined' };

export function insertItem(db: Db, kind: Kind, agent: string, fields: NewItem): ItemRecord {
  const at = now();
  const record: ItemRecord = { id: newId('itm_'), kind, agent, createdAt: at, updatedAt: at, feedback: [], ...fields };
  db.insertItem(record);
  return record;
}

export function insertProposal(db: Db, agent: string, p: NewProposal): ItemRecord {
  const body = { ...p.body, version: 1, ideaIds: p.ideaIds, reviews: [] };
  const record = insertItem(db, 'proposal', agent, { project: 'ideas', risk: 'low', state: 'pending', body });
  db.setProposalIdeas(record.id, p.ideaIds);
  return record;
}

/** Posts a new version of proposal `id`; Invalid when it is missing, not a proposal, or final. */
export function reviseProposal(db: Db, id: string, p: NewProposal): ItemRecord {
  const record = ITEM_ID.test(id) ? db.item(id) : undefined;
  if (!record) throw new Invalid(`\`id\`: no item ${id}`);
  check(record.kind === 'proposal', `\`id\`: ${id} is a ${record.kind}, not a proposal`);
  check(
    record.state !== 'approved' && record.state !== 'declined',
    `\`id\`: proposal ${id} is ${record.state}, which is final; post a new proposal without \`id\``,
  );
  const version = Number(record.body.version) + 1;
  record.body = { ...p.body, version, ideaIds: p.ideaIds, reviews: record.body.reviews };
  record.state = 'pending';
  record.updatedAt = now();
  db.saveItem(record);
  db.setProposalIdeas(id, p.ideaIds);
  return record;
}

/** The item `id`, or 404. Ids that are not well formed are not looked up. */
export function load(db: Db, id: string): ItemRecord {
  const record = ITEM_ID.test(id) ? db.item(id) : undefined;
  if (!record) throw new Refused(404, 'not_found', `no item ${id}`);
  return record;
}

export function requireKind(record: ItemRecord, kind: Kind): void {
  if (record.kind !== kind)
    throw new Refused(409, 'wrong_kind', `item ${record.id} is a ${record.kind}, not a ${kind}`);
}

export function requireOpen(record: ItemRecord): void {
  if (record.state !== 'open') throw new Refused(409, 'not_open', `ask ${record.id} is ${record.state}`);
}

export interface AnswerFields {
  choice: string | null;
  text: string;
}

/** The answer checks after the item is loaded: kind, state, then the fields. */
export function answerFields(record: ItemRecord, body: JsonObject): AnswerFields {
  requireKind(record, 'ask');
  requireOpen(record);
  const optionIds = (record.body.options as { id: string }[]).map((o) => o.id);
  const choice = body.choice === undefined || body.choice === null ? null : oneOf(body.choice, 'choice', optionIds);
  const t = optionalText(body.text, 'text', 2000);
  check(choice !== null || t !== '', '`choice` or a non-empty `text` is required');
  return { choice, text: t };
}

export function applyAnswer(db: Db, record: ItemRecord, fields: AnswerFields): ItemRecord {
  const at = now();
  record.state = 'answered';
  record.body.answer = { choice: fields.choice, text: fields.text, at };
  record.updatedAt = at;
  db.saveItem(record);
  return record;
}

export function answer(db: Db, record: ItemRecord, body: JsonObject): ItemRecord {
  return applyAnswer(db, record, answerFields(record, body));
}

export function reverse(db: Db, record: ItemRecord, body: JsonObject): ItemRecord {
  const id = record.id;
  requireKind(record, 'tell');
  if (record.state !== 'active') throw new Refused(409, 'not_active', `tell ${id} is ${record.state}`);
  const t = optionalText(body.text, 'text', 2000);
  const at = now();
  record.state = 'reversed';
  record.body.reversal = { text: t, at };
  record.updatedAt = at;
  db.saveItem(record);
  return record;
}

export function review(db: Db, record: ItemRecord, body: JsonObject): ItemRecord {
  const id = record.id;
  requireKind(record, 'proposal');
  const reviewable = record.state === 'pending' || (record.state === 'changes_requested' && body.action === 'decline');
  if (!reviewable) throw new Refused(409, 'not_pending', `proposal ${id} is ${record.state}`);
  const current = Number(record.body.version);
  if (typeof body.version === 'number' && body.version !== current) {
    throw new Refused(409, 'stale_version', `proposal ${id} is at version ${current}, not ${body.version}`);
  }
  const action = oneOf(body.action, 'action', REVIEW_ACTIONS);
  const version = integer(body.version, 'version', current, current);
  const t = action === 'comment' ? text(body.text, 'text', 2000) : optionalText(body.text, 'text', 2000);
  const at = now();
  record.state = REVIEW_STATE[action] as string;
  record.body.reviews = [...(record.body.reviews as JsonObject[]), { action, version, text: t, at }];
  record.updatedAt = at;
  db.saveItem(record);
  return record;
}

export function feedback(db: Db, record: ItemRecord, body: JsonObject): ItemRecord {
  const mark = oneOf(body.mark, 'mark', MARKS);
  if (!record.feedback.includes(mark)) {
    record.feedback = [...record.feedback, mark];
    db.saveItem(record);
  }
  return record;
}
