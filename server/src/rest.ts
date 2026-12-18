// /api/v1/* for the app.
import { splitPath } from './paths.ts';
import { briefing, contributor } from './briefing.ts';
import { type Db, type ItemRecord, itemJson } from './db.ts';
import { addIdea } from './ideas.ts';
import { answer, feedback, load, Refused, reverse, review } from './items.ts';
import { isObject, type JsonObject, json, parseJson, restError } from './json.ts';
import { Invalid } from './validate.ts';
import type { Waiters } from './waiters.ts';

type Action = (db: Db, id: string, body: JsonObject) => ItemRecord;

const ACTIONS: Record<string, Action> = { answer, reverse, review, feedback };

interface Route {
  method: string;
  run: (body: JsonObject) => Response;
}

function notAllowed(method: string): Response {
  return restError(405, 'method_not_allowed', `use ${method} for this path`);
}

/** The method a path takes and what it does, or undefined for an unknown path. */
function route(db: Db, waiters: Waiters, parts: string[]): Route | undefined {
  const [first, id, action, ...rest] = parts;
  if (rest.length > 0) return undefined;
  if (first === 'briefing' && id === undefined) return { method: 'GET', run: () => json(briefing(db)) };
  if (first === 'contributor' && id === undefined) return { method: 'GET', run: () => json(contributor(db)) };
  if (first === 'ideas' && id === undefined) return { method: 'POST', run: (body) => json(addIdea(db, body), 201) };
  if (first !== 'items' || id === undefined) return undefined;
  if (action === undefined) return { method: 'GET', run: () => json(itemJson(load(db, id))) };
  const act = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (!act) return undefined;
  return {
    method: 'POST',
    run: (body) => {
      const item = db.transaction(() => act(db, id, body));
      if (action !== 'feedback') waiters.notify(id);
      return json(itemJson(item));
    },
  };
}

async function readBody(request: Request): Promise<JsonObject> {
  const parsed = parseJson(await request.text());
  if (!parsed || !isObject(parsed.value)) throw new Invalid('the body must be a JSON object');
  return parsed.value;
}

export async function handleRest(request: Request, db: Db, waiters: Waiters, path: string): Promise<Response> {
  const parts = splitPath(path);
  if (!parts) return restError(404, 'not_found', `no route ${request.method} /api/v1/${path}`);
  const r = route(db, waiters, parts);
  if (!r) return restError(404, 'not_found', `no route ${request.method} /api/v1/${path}`);
  if (request.method !== r.method) return notAllowed(r.method);
  try {
    const body = r.method === 'POST' ? await readBody(request) : {};
    return r.run(body);
  } catch (e) {
    if (e instanceof Invalid) return restError(400, 'invalid', e.message);
    if (e instanceof Refused) return restError(e.status, e.code, e.message);
    throw e;
  }
}
