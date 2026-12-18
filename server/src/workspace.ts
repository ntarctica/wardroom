import { DurableObject } from 'cloudflare:workers';
import { Db } from './db.ts';
import { restError } from './json.ts';
import { handleMcp } from './mcp.ts';
import { handleRest } from './rest.ts';
import { Waiters } from './waiters.ts';

const AGENT_MAX = 60;

/** The posting agent's label from the `agent` query parameter: trimmed, "Agent" when absent, empty or too long. */
export function agentLabel(url: URL): string {
  const label = (url.searchParams.get('agent') ?? '').trim();
  return label.length === 0 || label.length > AGENT_MAX ? 'Agent' : label;
}

/** One workspace: every item, idea and retry key, in the Durable Object's SQLite storage. */
export class Workspace extends DurableObject<Env> {
  #db: Db;
  #waiters = new Waiters();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#db = new Db(ctx.storage);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/mcp') {
      return handleMcp(request, { db: this.#db, waiters: this.#waiters, agent: agentLabel(url) });
    }
    if (url.pathname.startsWith('/api/v1/')) {
      return handleRest(request, this.#db, this.#waiters, url.pathname.slice('/api/v1/'.length));
    }
    return restError(404, 'not_found', `no route ${url.pathname}`);
  }
}
