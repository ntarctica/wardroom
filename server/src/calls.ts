// The six MCP tools. Each returns structuredContent or throws Invalid, which the MCP layer turns into isError.
import { type AgentCaller, writeAs } from './auth.ts';
import { answeredQuestions, proposalSummaries } from './briefing.ts';
import { type Db, itemJson } from './db.ts';
import { decodeCursor, ideasAfter } from './ideas.ts';
import { ITEM_ID } from './ids.ts';
import { readAsk, readProposal, readRetryKey, readTell, readUpdate, readWait } from './inputs.ts';
import { insertItem, insertProposal, reviseProposal } from './items.ts';
import type { JsonObject } from './json.ts';
import { check, Invalid } from './validate.ts';
import type { Waiters } from './waiters.ts';

export interface Context {
  db: Db;
  waiters: Waiters;
  /** The posting agent's label: the agent key's label when hosted, the MCP URL's `agent` when local. */
  agent: string;
  /** What retry keys are scoped to: the agent key id when hosted, '' when local. */
  retryScope: string;
  /** The agent key and its person when hosted; undefined when local. */
  caller: AgentCaller | undefined;
}

type Post = (ctx: Context, args: JsonObject) => JsonObject;

const POSTS: Record<string, Post> = {
  ask: (ctx, args) => {
    const item = insertItem(ctx.db, 'ask', ctx.agent, readAsk(ctx.db, args));
    return { id: item.id, state: item.state };
  },
  tell: (ctx, args) => {
    const item = insertItem(ctx.db, 'tell', ctx.agent, readTell(args));
    return { id: item.id, state: item.state };
  },
  update: (ctx, args) => {
    const item = insertItem(ctx.db, 'update', ctx.agent, readUpdate(args));
    return { id: item.id, state: item.state };
  },
  propose: (ctx, args) => {
    const fields = readProposal(ctx.db, args);
    if (args.id === undefined || args.id === null) {
      const item = insertProposal(ctx.db, ctx.agent, fields);
      return { id: item.id, version: item.body.version, state: item.state };
    }
    check(typeof args.id === 'string', '`id` must be a proposal id string');
    const item = reviseProposal(ctx.db, (args.id as string).trim(), fields);
    return { id: item.id, version: item.body.version, state: item.state };
  },
};

/** Runs a posting tool once per retry key: a repeat returns the first result and stores nothing. */
function post(ctx: Context, name: string, args: JsonObject): JsonObject {
  const run = POSTS[name] as Post;
  const key = readRetryKey(args);
  const earlier = key === undefined ? undefined : ctx.db.retry(ctx.retryScope, name, key);
  if (earlier) return earlier;
  return writeAs(ctx.db, ctx.caller, () => {
    const result = run(ctx, args);
    if (key !== undefined) ctx.db.saveRetry(ctx.retryScope, name, key, result);
    return result;
  });
}

function ideas(ctx: Context, args: JsonObject): JsonObject {
  let after = 0;
  if (args.cursor !== undefined && args.cursor !== null) {
    check(typeof args.cursor === 'string', '`cursor` must be a string returned by an earlier `ideas` call');
    after = decodeCursor(ctx.db, args.cursor as string);
  }
  const { ideas: list, cursor } = ideasAfter(ctx.db, after);
  return {
    ideas: list,
    cursor,
    proposals: proposalSummaries(ctx.db),
    answeredQuestions: answeredQuestions(ctx.db),
  };
}

function waitState(db: Db, id: string): JsonObject {
  const item = ITEM_ID.test(id) ? db.item(id) : undefined;
  if (!item) throw new Invalid(`\`id\`: no item ${id}`);
  let done: boolean;
  if (item.kind === 'ask') done = item.state === 'answered';
  else if (item.kind === 'proposal') done = item.state !== 'pending';
  else throw new Invalid(`\`id\`: ${id} is a ${item.kind}; only an ask or a proposal can be waited on`);
  return { id, kind: item.kind, state: item.state, done, item: itemJson(item) };
}

async function wait(ctx: Context, args: JsonObject): Promise<JsonObject> {
  const { id, timeoutSeconds } = readWait(args);
  const first = waitState(ctx.db, id);
  if (first.done) return first;
  // Registered in the same synchronous step as the read above, so no answer can land in between.
  await ctx.waiters.until(id, timeoutSeconds * 1000);
  return waitState(ctx.db, id);
}

export function isTool(name: string): boolean {
  return Object.hasOwn(POSTS, name) || name === 'ideas' || name === 'wait';
}

export async function callTool(ctx: Context, name: string, args: JsonObject): Promise<JsonObject> {
  if (name === 'wait') return wait(ctx, args);
  if (name === 'ideas') return ideas(ctx, args);
  return post(ctx, name, args);
}
