import { DurableObject } from 'cloudflare:workers';
import { clientGroup } from './address.ts';
import { authenticateAgent, authenticateDevice, type DeviceCaller, unauthorized } from './auth.ts';
import type { RestContext } from './context.ts';
import { Db } from './db.ts';
import { unsupportedType } from './guard.ts';
import { iso } from './ids.ts';
import { restError } from './json.ts';
import { handleMcp } from './mcp.ts';
import { isLocal, requestClock } from './mode.ts';
import { splitPath } from './paths.ts';
import { rateLimited, rateLimitedResponse } from './ratelimit.ts';
import { handleRest } from './rest.ts';
import { Waiters } from './waiters.ts';

const AGENT_MAX = 60;
const API = '/api/v1/';

/** The posting agent's label from the `agent` query parameter: trimmed, "Agent" when absent, empty or too long. */
export function agentLabel(url: URL): string {
  const label = (url.searchParams.get('agent') ?? '').trim();
  return label.length === 0 || label.length > AGENT_MAX ? 'Agent' : label;
}

/** Setup and join are the only paths that need no credential. */
function isOpenPath(path: string): boolean {
  const parts = splitPath(path);
  return parts?.length === 1 && (parts[0] === 'setup' || parts[0] === 'join');
}

/** One workspace: every item, idea, person and credential, in the Durable Object's SQLite storage. */
export class Workspace extends DurableObject<Env> {
  #db: Db;
  #waiters = new Waiters();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#db = new Db(ctx.storage);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (!isLocal(this.env)) return this.#hosted(request, url);
    if (url.pathname === '/mcp') {
      const ctx = { db: this.#db, waiters: this.#waiters, agent: agentLabel(url), retryScope: '', caller: undefined };
      return handleMcp(request, ctx);
    }
    if (url.pathname.startsWith(API)) {
      const ctx = this.#context(request, url, requestClock(this.env, request), undefined);
      return handleRest(request, ctx, url.pathname.slice(API.length));
    }
    return restError(404, 'not_found', `no route ${url.pathname}`);
  }

  /** `caller` is undefined in local mode and for setup and join. */
  #context(request: Request, url: URL, clock: number, caller: DeviceCaller | undefined): RestContext {
    return {
      db: this.#db,
      waiters: this.#waiters,
      hosted: !isLocal(this.env),
      caller,
      clock,
      origin: url.origin,
      setupCode: this.env.WARDROOM_SETUP_CODE,
      group: clientGroup(request.headers.get('cf-connecting-ip')),
    };
  }

  /** The hosted order after Origin and path: credential (401), Content-Type (415), rate limit (429), then the API. */
  async #hosted(request: Request, url: URL): Promise<Response> {
    const clock = requestClock(this.env, request);
    const at = iso(clock);
    const authorization = request.headers.get('authorization');
    if (url.pathname === '/mcp') {
      const agent = await authenticateAgent(this.#db, authorization, at);
      if (!agent) return unauthorized();
      const refused = unsupportedType(request);
      if (refused) return refused;
      const ctx = {
        db: this.#db,
        waiters: this.#waiters,
        agent: agent.key.label,
        retryScope: agent.key.id,
        caller: agent,
      };
      return handleMcp(request, ctx);
    }
    const path = url.pathname.slice(API.length);
    const open = isOpenPath(path);
    const caller = open ? undefined : await authenticateDevice(this.#db, authorization, at);
    if (!open && !caller) return unauthorized();
    const refused = unsupportedType(request);
    if (refused) return refused;
    const ctx = this.#context(request, url, clock, caller);
    if (open && rateLimited(this.#db, ctx.group, ctx.clock)) return rateLimitedResponse();
    return handleRest(request, ctx, path);
  }
}
