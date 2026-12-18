// Read views: the owner's briefing, the contributor view and the lists the `ideas` tool returns.
import { type Db, itemJson } from './db.ts';
import { ideaJson } from './ideas.ts';
import { now } from './ids.ts';
import type { JsonObject } from './json.ts';

const LIST_LIMIT = 50;
const ANSWERED_LIMIT = 20;

function whatChanged(db: Db): JsonObject[] {
  const updates = db.items("kind = 'update'", `seq DESC LIMIT ${LIST_LIMIT}`);
  // Map keeps insertion order, so groups come out ordered by their newest update.
  const groups = new Map<string, JsonObject[]>();
  for (const u of updates) {
    const group = groups.get(u.project) ?? [];
    group.push(itemJson(u));
    groups.set(u.project, group);
  }
  return [...groups].map(([project, items]) => ({ project, items }));
}

export function briefing(db: Db): JsonObject {
  const needsYou = db.items(
    "(kind = 'ask' AND state = 'open' AND json_extract(body, '$.to') = 'owner') OR (kind = 'proposal' AND state = 'pending')",
    "CASE risk WHEN 'high' THEN 0 ELSE 1 END, seq ASC",
  );
  const decided = db.items("kind = 'tell'", `seq DESC LIMIT ${LIST_LIMIT}`);
  return {
    needsYou: needsYou.map(itemJson),
    decidedWithoutYou: decided.map(itemJson),
    whatChanged: whatChanged(db),
    generatedAt: now(),
  };
}

/** `authorId` limits the ideas to one contributor's; undefined lists every idea. */
export function contributor(db: Db, authorId?: string): JsonObject {
  const ideas = authorId === undefined ? db.ideas(0, true) : db.ideasBy(authorId);
  const questions = db.items(
    "kind = 'ask' AND json_extract(body, '$.to') = 'contributor'",
    "CASE state WHEN 'open' THEN 0 ELSE 1 END, seq ASC",
  );
  return { ideas: ideas.map(ideaJson), questions: questions.map(itemJson) };
}

/** Every proposal, newest first, with its newest review. */
export function proposalSummaries(db: Db): JsonObject[] {
  return db.items("kind = 'proposal'", 'seq DESC').map((p) => {
    const reviews = p.body.reviews as JsonObject[];
    return {
      id: p.id,
      title: p.body.title,
      version: p.body.version,
      state: p.state,
      lastReview: reviews.at(-1) ?? null,
    };
  });
}

/** Answered questions to the contributor, newest first. */
export function answeredQuestions(db: Db): JsonObject[] {
  const asks = db.items(
    "kind = 'ask' AND state = 'answered' AND json_extract(body, '$.to') = 'contributor'",
    `seq DESC LIMIT ${ANSWERED_LIMIT}`,
  );
  return asks.map((a) => ({ id: a.id, question: a.body.question, answer: a.body.answer }));
}
