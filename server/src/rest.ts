// /api/v1/* for the app. Hosted mode adds the authentication routes and checks each route's role.
import { answerItem, challenge } from './answers.ts';
import { forbiddenRole, isOwner, Revoked, requireItemAccess, unauthorized } from './auth.ts';
import { briefing, contributor } from './briefing.ts';
import { type RestContext, write } from './context.ts';
import { type Db, type ItemRecord, itemJson } from './db.ts';
import { addIdea } from './ideas.ts';
import { createInvitation, listInvitations, revokeInvitation } from './invitations.ts';
import { feedback, load, Refused, reverse, review } from './items.ts';
import { isObject, type JsonObject, json, parseJson, restError } from './json.ts';
import { splitPath } from './paths.ts';
import { createAgentKey, listPeople, me, revokeAgentKey, revokeDevice, revokePerson } from './people.ts';
import { join, setup } from './redeem.ts';
import { Invalid } from './validate.ts';

/** Who may call a route when hosted: owners, owners and contributors, or anyone (setup and join). */
type RouteRole = 'owner' | 'any' | 'none';
type Run = (ctx: RestContext, id: string, body: JsonObject) => Response | Promise<Response>;

interface Route {
  method: 'GET' | 'POST';
  /** Segments after /api/v1/; `:id` matches any one segment. */
  path: string;
  role: RouteRole;
  run: Run;
}

type Action = (db: Db, record: ItemRecord, body: JsonObject) => ItemRecord;

/** An owner action on one item: load (404), the item role (403), then the action's own checks. */
function act(action: Action, notify: boolean): Run {
  return (ctx, id, body) => {
    const item = write(ctx, () => {
      const record = load(ctx.db, id);
      requireItemAccess(ctx.caller, record);
      return action(ctx.db, record, body);
    });
    if (notify) ctx.waiters.notify(id);
    return json(itemJson(item));
  };
}

function readItem(ctx: RestContext, id: string): Response {
  const record = load(ctx.db, id);
  requireItemAccess(ctx.caller, record);
  return json(itemJson(record));
}

async function answerRoute(ctx: RestContext, id: string, body: JsonObject): Promise<Response> {
  const item = await answerItem(ctx, id, body);
  ctx.waiters.notify(id);
  return json(itemJson(item));
}

function ideaRoute(ctx: RestContext, _id: string, body: JsonObject): Response {
  return json(
    write(ctx, () => addIdea(ctx.db, body, ctx.caller?.person.id ?? null)),
    201,
  );
}

/** A contributor sees only the ideas they added; owners and local mode see every idea. */
function ownIdeas(ctx: RestContext): string | undefined {
  return isOwner(ctx.caller) ? undefined : ctx.caller?.person.id;
}

const ROUTES: Route[] = [
  { method: 'GET', path: 'briefing', role: 'owner', run: (ctx) => json(briefing(ctx.db)) },
  { method: 'GET', path: 'contributor', role: 'any', run: (ctx) => json(contributor(ctx.db, ownIdeas(ctx))) },
  { method: 'POST', path: 'ideas', role: 'any', run: ideaRoute },
  { method: 'GET', path: 'items/:id', role: 'any', run: readItem },
  { method: 'POST', path: 'items/:id/answer', role: 'any', run: answerRoute },
  { method: 'POST', path: 'items/:id/reverse', role: 'owner', run: act(reverse, true) },
  { method: 'POST', path: 'items/:id/review', role: 'owner', run: act(review, true) },
  { method: 'POST', path: 'items/:id/feedback', role: 'owner', run: act(feedback, false) },
];

const HOSTED_ROUTES: Route[] = [
  { method: 'POST', path: 'setup', role: 'none', run: (ctx, _id, body) => setup(ctx, body) },
  { method: 'POST', path: 'join', role: 'none', run: (ctx, _id, body) => join(ctx, body) },
  { method: 'GET', path: 'me', role: 'any', run: me },
  { method: 'GET', path: 'items/:id/challenge', role: 'any', run: challenge },
  { method: 'GET', path: 'invitations', role: 'owner', run: listInvitations },
  { method: 'POST', path: 'invitations', role: 'any', run: (ctx, _id, body) => createInvitation(ctx, body) },
  { method: 'POST', path: 'invitations/:id/revoke', role: 'owner', run: revokeInvitation },
  { method: 'GET', path: 'people', role: 'owner', run: listPeople },
  { method: 'POST', path: 'people/:id/revoke', role: 'owner', run: revokePerson },
  { method: 'POST', path: 'devices/:id/revoke', role: 'owner', run: revokeDevice },
  { method: 'POST', path: 'agent-keys', role: 'owner', run: (ctx, _id, body) => createAgentKey(ctx, body) },
  { method: 'POST', path: 'agent-keys/:id/revoke', role: 'owner', run: revokeAgentKey },
];

const ALL_ROUTES = [...ROUTES, ...HOSTED_ROUTES];

/** The `:id` segment ('' when the pattern has none), or undefined when the path does not match. */
function match(pattern: string, parts: string[]): string | undefined {
  const segments = pattern.split('/');
  if (segments.length !== parts.length) return undefined;
  let id = '';
  for (const [i, segment] of segments.entries()) {
    const part = parts[i] as string;
    if (segment === ':id') id = part;
    else if (segment !== part) return undefined;
  }
  return id;
}

function find(ctx: RestContext, method: string, path: string): { route: Route; id: string } | Response {
  const parts = splitPath(path);
  const notFound = restError(404, 'not_found', `no route ${method} /api/v1/${path}`);
  if (!parts) return notFound;
  const matches = (ctx.hosted ? ALL_ROUTES : ROUTES).flatMap((route) => {
    const id = match(route.path, parts);
    return id === undefined ? [] : [{ route, id }];
  });
  const first = matches[0];
  if (!first) return notFound;
  const hit = matches.find((m) => m.route.method === method);
  return hit ?? restError(405, 'method_not_allowed', `use ${first.route.method} for this path`);
}

async function readBody(request: Request): Promise<JsonObject> {
  const parsed = parseJson(await request.text());
  if (!parsed || !isObject(parsed.value)) throw new Invalid('the body must be a JSON object');
  return parsed.value;
}

export async function handleRest(request: Request, ctx: RestContext, path: string): Promise<Response> {
  const found = find(ctx, request.method, path);
  if (found instanceof Response) return found;
  const { route, id } = found;
  try {
    if (route.role === 'owner' && !isOwner(ctx.caller)) throw forbiddenRole('only an owner may call this endpoint');
    const body = route.method === 'POST' ? await readBody(request) : {};
    return await route.run(ctx, id, body);
  } catch (e) {
    if (e instanceof Invalid) return restError(400, 'invalid', e.message);
    if (e instanceof Refused) return restError(e.status, e.code, e.message);
    if (e instanceof Revoked) return unauthorized();
    throw e;
  }
}
