import type { Db, IdeaRecord } from './db.ts';
import { newId, now } from './ids.ts';
import type { JsonObject } from './json.ts';
import { Invalid, text } from './validate.ts';

const STATUS = ['heard', 'in_proposal', 'planned'] as const;

export function ideaJson(r: IdeaRecord): JsonObject {
  return { id: r.id, text: r.text, status: STATUS[r.rank] ?? 'heard', createdAt: r.createdAt };
}

/** `authorId` is the adding person when hosted, null when local. */
export function addIdea(db: Db, body: JsonObject, authorId: string | null): JsonObject {
  const value = text(body.text, 'text', 4000);
  const id = newId('idea_');
  db.insertIdea(id, value, now(), authorId);
  const idea = db.idea(id);
  if (!idea) throw new Error(`idea ${id} not stored`);
  return ideaJson(idea);
}

// A cursor is the position after the last idea returned. The prefix lets the server reject strings it did not issue.
const CURSOR = /^ideas\.([0-9a-z]+)$/;

export function encodeCursor(seq: number): string {
  return `ideas.${seq.toString(36)}`;
}

/** The idea position a cursor marks; Invalid when this server could not have issued it. */
export function decodeCursor(db: Db, cursor: string): number {
  const match = CURSOR.exec(cursor);
  const seq = match?.[1] === undefined ? Number.NaN : Number.parseInt(match[1], 36);
  if (!Number.isSafeInteger(seq) || encodeCursor(seq) !== cursor || seq > db.lastIdeaSeq()) {
    throw new Invalid('`cursor` was not issued by this server; call `ideas` without a cursor to start over');
  }
  return seq;
}

/** Ideas after `afterSeq`, oldest first, and the cursor for the position after them. */
export function ideasAfter(db: Db, afterSeq: number): { ideas: JsonObject[]; cursor: string } {
  const rows = db.ideas(afterSeq);
  const last = rows.at(-1)?.seq ?? afterSeq;
  return { ideas: rows.map(ideaJson), cursor: encodeCursor(last) };
}
