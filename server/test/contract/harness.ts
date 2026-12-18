// Starts the worker through wrangler on port 0 and talks to it over HTTP, the way the app and agents do.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before } from 'node:test';
import { unstable_startWorker } from 'wrangler';

// biome-ignore lint/suspicious/noExplicitAny: response bodies are untyped JSON checked by assertions.
export type Json = any;

export interface Res {
  status: number;
  headers: Headers;
  text: string;
  body: Json;
}

export interface ToolResult {
  isError: boolean;
  data: Json;
  text: string;
  result: Json;
}

function toRes(res: http.IncomingMessage, text: string): Res {
  const headers = new Headers();
  for (const [k, v] of Object.entries(res.headers)) {
    if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  }
  let body: Json;
  try {
    body = text === '' ? undefined : JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.statusCode ?? 0, headers, text, body };
}

type Worker = Awaited<ReturnType<typeof unstable_startWorker>>;

const config = path.resolve(import.meta.dirname, '../../wrangler.jsonc');

export const ID = /^itm_[0-9a-f]{16}$/;
export const IDEA_ID = /^idea_[0-9a-f]{16}$/;
export const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export const MISSING_ID = 'itm_0000000000000000';

const COMMON = ['id', 'kind', 'project', 'agent', 'risk', 'state', 'createdAt', 'updatedAt', 'feedback'];
const KIND_FIELDS: Record<string, string[]> = {
  ask: [
    'to',
    'question',
    'context',
    'options',
    'recommendation',
    'evidence',
    'dependsOn',
    'unknowns',
    'ifUnanswered',
    'answer',
  ],
  tell: ['decision', 'rejected', 'reason', 'reversal'],
  update: ['summary', 'link'],
  proposal: [
    'title',
    'size',
    'problem',
    'inScope',
    'outOfScope',
    'design',
    'openDecisions',
    'done',
    'version',
    'ideaIds',
    'reviews',
  ],
};

/** Items are flat: exactly the common fields and the fields of the item's kind. */
export function assertFlat(item: Json, kind: string): void {
  assert.equal(item.kind, kind);
  assert.deepEqual(Object.keys(item).sort(), [...COMMON, ...(KIND_FIELDS[kind] ?? [])].sort());
}

let projectSeq = 0;
/** A project name unique within this process, so assertions on lists ignore other tests' items. */
export function project(label = 'p'): string {
  projectSeq += 1;
  return `${label}-${process.pid}-${projectSeq}`;
}

/**
 * How a worker starts. The existing suite runs in local mode. The auth suite runs hosted, with `WARDROOM_TEST=1`,
 * which makes the worker honour TEST_CLOCK_HEADER. Tests send `CF-Connecting-IP` directly: under
 * unstable_startWorker a client-supplied value reaches the worker unchanged (without one it is `::1`).
 */
export interface StartOptions {
  mode?: 'local' | 'hosted';
  /** The `WARDROOM_SETUP_CODE` secret; unset when absent. */
  setupCode?: string;
}

/**
 * Test-only, honoured only when the `WARDROOM_TEST` binding is `1`: an integer number of milliseconds added to the
 * server's clock for this one request, for expiry of invitations and challenges and the rate-limit window.
 */
export const TEST_CLOCK_HEADER = 'x-wardroom-test-offset-ms';

type TextBinding = { type: 'plain_text' | 'secret_text'; value: string };

async function launch(persist: string, options: StartOptions): Promise<{ worker: Worker; url: URL }> {
  const mode = options.mode ?? 'local';
  const bindings: Record<string, TextBinding> = { WARDROOM_MODE: { type: 'plain_text', value: mode } };
  if (mode === 'hosted') bindings.WARDROOM_TEST = { type: 'plain_text', value: '1' };
  if (options.setupCode !== undefined) bindings.WARDROOM_SETUP_CODE = { type: 'secret_text', value: options.setupCode };
  const worker = await unstable_startWorker({
    config,
    bindings,
    dev: { server: { port: 0 }, inspector: false, persist, logLevel: 'error' },
  });
  return { worker, url: await worker.url };
}

export class Server {
  #worker: Worker;
  #persist: string;
  #options: StartOptions;
  url: URL;
  #rpcSeq = 0;

  private constructor(worker: Worker, url: URL, persist: string, options: StartOptions) {
    this.#worker = worker;
    this.url = url;
    this.#persist = persist;
    this.#options = options;
  }

  static async start(options: StartOptions = {}): Promise<Server> {
    const persist = await mkdtemp(path.join(tmpdir(), 'wardroom-contract-'));
    const { worker, url } = await launch(persist, options);
    return new Server(worker, url, persist, options);
  }

  /** Stops the worker and starts a new one on the same storage, with `changes` applied to its options. */
  async restart(changes: StartOptions = {}): Promise<void> {
    await this.#worker.dispose();
    this.#options = { ...this.#options, ...changes };
    const { worker, url } = await launch(this.#persist, this.#options);
    this.#worker = worker;
    this.url = url;
  }

  async close(): Promise<void> {
    await this.#worker.dispose();
    await rm(this.#persist, { recursive: true, force: true });
  }

  /** Sends a request over node:http, which, unlike fetch, sends the Host header it is given. */
  request(method: string, pathname: string, body?: string, headers: Record<string, string> = {}): Promise<Res> {
    return new Promise((resolve, reject) => {
      const req = http.request(
        { host: this.url.hostname, port: this.url.port, path: pathname, method, headers },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve(toRes(res, Buffer.concat(chunks).toString('utf8'))));
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  }

  get(pathname: string): Promise<Res> {
    return this.request('GET', pathname);
  }

  post(pathname: string, body: unknown): Promise<Res> {
    return this.request('POST', pathname, JSON.stringify(body), { 'content-type': 'application/json' });
  }

  /** Sends one JSON-RPC message to /mcp. `query` is appended to the URL, for example `agent=Claude`. */
  rpcMessage(message: unknown, query?: string): Promise<Res> {
    const target = query ? `/mcp?${query}` : '/mcp';
    return this.request('POST', target, JSON.stringify(message), {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    });
  }

  async rpc(method: string, params?: unknown, query?: string): Promise<Res> {
    this.#rpcSeq += 1;
    const message: Json = { jsonrpc: '2.0', id: this.#rpcSeq, method };
    if (params !== undefined) message.params = params;
    return this.rpcMessage(message, query);
  }

  /** Calls a tool and returns its result; fails unless the server answered with a JSON-RPC result. */
  async callTool(name: string, args: unknown, query?: string): Promise<ToolResult> {
    const res = await this.rpc('tools/call', { name, arguments: args }, query);
    assert.equal(res.status, 200, `tools/call ${name}: HTTP ${res.status} ${res.text}`);
    assert.ok(res.body?.result, `tools/call ${name}: no result in ${res.text}`);
    const result = res.body.result;
    const first = Array.isArray(result.content) ? result.content[0] : undefined;
    return {
      isError: result.isError === true,
      data: result.structuredContent,
      text: typeof first?.text === 'string' ? first.text : '',
      result,
    };
  }

  /** Calls a tool that must succeed and returns its structuredContent. */
  async tool(name: string, args: unknown, query?: string): Promise<Json> {
    const r = await this.callTool(name, args, query);
    assert.equal(r.isError, false, `${name} was refused: ${r.text}`);
    assert.ok(r.data, `${name}: no structuredContent`);
    return r.data;
  }

  /** Calls a tool that must be refused; returns the refusal text. */
  async refused(name: string, args: unknown): Promise<string> {
    const r = await this.callTool(name, args);
    assert.equal(r.isError, true, `${name} was not refused: ${JSON.stringify(r.result)}`);
    assert.ok(r.text.length > 0, `${name}: refusal has no text`);
    return r.text;
  }

  async ok(pathname: string): Promise<Json> {
    const res = await this.get(pathname);
    assert.equal(res.status, 200, `GET ${pathname}: HTTP ${res.status} ${res.text}`);
    return res.body;
  }

  item(id: string): Promise<Json> {
    return this.ok(`/api/v1/items/${id}`);
  }

  briefing(): Promise<Json> {
    return this.ok('/api/v1/briefing');
  }

  contributor(): Promise<Json> {
    return this.ok('/api/v1/contributor');
  }

  /** POSTs an action that must succeed and returns the item. */
  async act(id: string, action: 'answer' | 'reverse' | 'review' | 'feedback', body: unknown): Promise<Json> {
    const res = await this.post(`/api/v1/items/${id}/${action}`, body);
    assert.equal(res.status, 200, `${action} ${id}: HTTP ${res.status} ${res.text}`);
    return res.body;
  }

  async idea(text: string): Promise<Json> {
    const res = await this.post('/api/v1/ideas', { text });
    assert.equal(res.status, 201, `POST /api/v1/ideas: HTTP ${res.status} ${res.text}`);
    return res.body;
  }

  /** Every item visible in the briefing and the contributor view for a project. */
  async itemsIn(projectName: string): Promise<Json[]> {
    const b = await this.briefing();
    const c = await this.contributor();
    const all: Json[] = [
      ...b.needsYou,
      ...b.decidedWithoutYou,
      ...b.whatChanged.flatMap((g: Json) => g.items),
      ...c.questions,
    ];
    return all.filter((i) => i.project === projectName);
  }
}

/** Starts one worker for the file's tests and stops it after them. */
export function useServer(options: StartOptions = {}): () => Server {
  let server: Server | undefined;
  before(async () => {
    server = await Server.start(options);
  });
  after(async () => {
    await server?.close();
  });
  return () => {
    assert.ok(server, 'server not started');
    return server;
  };
}

/** Runs `fn` against a worker of its own, for assertions on exact lists. */
export async function withServer(fn: (s: Server) => Promise<void>, options: StartOptions = {}): Promise<void> {
  const s = await Server.start(options);
  try {
    await fn(s);
  } finally {
    await s.close();
  }
}

export async function expectError(res: Res, status: number, code: string): Promise<void> {
  assert.equal(res.status, status, `expected ${status} ${code}, got ${res.status} ${res.text}`);
  assert.equal(res.body?.error?.code, code, `error code in ${res.text}`);
  assert.equal(typeof res.body.error.message, 'string');
}

// Valid tool arguments. Each takes overrides; a key set to undefined is dropped.

function merge(base: Json, overrides: Json): Json {
  const out = { ...base, ...overrides };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

export function askArgs(overrides: Json = {}): Json {
  return merge(
    {
      project: 'slot-booking',
      risk: 'low',
      question: 'Which calendar should bookings use?',
      context: 'Bookings need a calendar to check free slots.',
      options: [
        { label: 'Google Calendar', consequence: 'Needs OAuth.' },
        { label: 'iCloud', consequence: 'Needs CalDAV.' },
      ],
      recommendation: { option: 'a', reason: 'Most users have it.' },
      ifUnanswered: 'Use Google Calendar.',
    },
    overrides,
  );
}

export function tellArgs(overrides: Json = {}): Json {
  return merge(
    {
      project: 'slot-booking',
      risk: 'low',
      decision: 'Store times in UTC.',
      reason: 'Avoids daylight saving bugs.',
    },
    overrides,
  );
}

export function updateArgs(overrides: Json = {}): Json {
  return merge({ project: 'slot-booking', summary: 'Booking form ships.' }, overrides);
}

export function proposeArgs(ideaIds: string[], overrides: Json = {}): Json {
  return merge(
    {
      title: 'Reminders before bookings',
      size: 'small',
      problem: 'People forget their bookings.',
      inScope: [{ text: 'Send a reminder an hour before.', ideaIds }],
      design: 'A scheduled job sends one notification per booking.',
      done: 'A booking an hour away triggers one notification.',
    },
    overrides,
  );
}

export async function postAsk(s: Server, overrides: Json = {}): Promise<string> {
  return (await s.tool('ask', askArgs(overrides))).id;
}

export async function postTell(s: Server, overrides: Json = {}): Promise<string> {
  return (await s.tool('tell', tellArgs(overrides))).id;
}

export async function postUpdate(s: Server, overrides: Json = {}): Promise<string> {
  return (await s.tool('update', updateArgs(overrides))).id;
}

export async function postProposal(s: Server, overrides: Json = {}): Promise<{ id: string; ideaIds: string[] }> {
  const idea = await s.idea('Remind people before their booking.');
  const r = await s.tool('propose', proposeArgs([idea.id], overrides));
  return { id: r.id, ideaIds: [idea.id] };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function x(n: number): string {
  return 'x'.repeat(n);
}
