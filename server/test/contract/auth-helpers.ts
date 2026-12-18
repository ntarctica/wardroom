// Helpers for the hosted-mode suite: credentials, device signing keys and signed answers.
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { after, before } from 'node:test';
import {
  askArgs,
  type Json,
  type Res,
  Server,
  type StartOptions,
  TEST_CLOCK_HEADER,
  type ToolResult,
  useServer,
  withServer,
} from './harness.ts';

const subtle = webcrypto.subtle;

/** A setup code of 32 characters, over the 22-character minimum. */
export const SETUP_CODE = 'test-setup-code-0123456789abcdef';
export const HOSTED: StartOptions = { mode: 'hosted', setupCode: SETUP_CODE };

export const DEVICE_TOKEN = /^wdd_[A-Za-z0-9_-]{43}$/;
export const AGENT_KEY = /^wda_[A-Za-z0-9_-]{43}$/;
export const NONCE = /^[A-Za-z0-9_-]{43}$/;
export const INVITE_CODE = /^[2-9A-HJ-NP-Z]{8}$/;
export const PERSON_ID = /^per_[0-9a-f]{16}$/;
export const DEVICE_ID = /^dev_[0-9a-f]{16}$/;
export const KEY_ID = /^key_[0-9a-f]{16}$/;
export const INVITATION_ID = /^inv_[0-9a-f]{16}$/;

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** One worker in hosted mode for the file's tests. */
export function useHosted(options: StartOptions = {}): () => Server {
  return useServer({ ...HOSTED, ...options });
}

/** A hosted worker of its own, for tests that count failures or need a fresh deployment. */
export function withHosted(fn: (s: Server) => Promise<void>, options: StartOptions = {}): Promise<void> {
  return withServer(fn, { ...HOSTED, ...options });
}

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  return Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString('base64url');
}

/** A device's ECDSA P-256 key pair; `signingKey` is the raw uncompressed point as base64url. */
export interface DeviceKey {
  signingKey: string;
  privateKey: webcrypto.CryptoKey;
}

export async function deviceKey(): Promise<DeviceKey> {
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { signingKey: b64url(await subtle.exportKey('raw', pair.publicKey)), privateKey: pair.privateKey };
}

/** The signature of an answer, over the documented five lines. */
export async function signAnswer(
  key: DeviceKey,
  itemId: string,
  choice: string | undefined,
  text: string | undefined,
  nonce: string,
): Promise<string> {
  const message = ['wardroom-answer', itemId, choice ?? '', (text ?? '').trim(), nonce].join('\n');
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, Buffer.from(message, 'utf8'));
  return b64url(sig);
}

export interface CallOptions {
  token?: string;
  /** Sent as `CF-Connecting-IP`. */
  ip?: string;
  /** Milliseconds added to the server's clock for this request. */
  offsetMs?: number;
  headers?: Record<string, string>;
}

function headersFor(options: CallOptions, json: boolean): Record<string, string> {
  const h: Record<string, string> = { ...(options.headers ?? {}) };
  if (json) h['content-type'] = 'application/json';
  if (options.token !== undefined) h.authorization = `Bearer ${options.token}`;
  if (options.ip !== undefined) h['cf-connecting-ip'] = options.ip;
  if (options.offsetMs !== undefined) h[TEST_CLOCK_HEADER] = String(options.offsetMs);
  return h;
}

export function get(s: Server, pathname: string, options: CallOptions = {}): Promise<Res> {
  return s.request('GET', pathname, undefined, headersFor(options, false));
}

export function post(s: Server, pathname: string, body: unknown, options: CallOptions = {}): Promise<Res> {
  return s.request('POST', pathname, JSON.stringify(body), headersFor(options, true));
}

/** A signed-in device: its token, person, device and signing key. */
export interface Session {
  token: string;
  person: Json;
  device: Json;
  key: DeviceKey;
}

function expectSession(res: Res, what: string): Json {
  assert.equal(res.status, 200, `${what}: HTTP ${res.status} ${res.text}`);
  assert.match(res.body.token, DEVICE_TOKEN);
  return res.body;
}

let ipSeq = 0;
/** A fresh address in 10.0.0.0/8 per setup or join, so failures in one test do not rate-limit another. */
export function nextIp(): string {
  ipSeq += 1;
  return `10.${(ipSeq >> 16) & 255}.${(ipSeq >> 8) & 255}.${ipSeq & 255}`;
}

export async function setupRequest(
  s: Server,
  body: Json,
  options: CallOptions = {},
): Promise<{ res: Res; key: DeviceKey }> {
  const key = await deviceKey();
  const res = await post(
    s,
    '/api/v1/setup',
    { code: SETUP_CODE, name: 'Owner', deviceLabel: 'Mac', signingKey: key.signingKey, ...body },
    { ip: nextIp(), ...options },
  );
  return { res, key };
}

/** Sets up the first owner with the setup code; fails unless it succeeds. */
export async function setup(s: Server, body: Json = {}, options: CallOptions = {}): Promise<Session> {
  const { res, key } = await setupRequest(s, body, options);
  const b = expectSession(res, 'setup');
  return { token: b.token, person: b.person, device: b.device, key };
}

export async function joinRequest(
  s: Server,
  code: string,
  body: Json = {},
  options: CallOptions = {},
): Promise<{ res: Res; key: DeviceKey }> {
  const key = await deviceKey();
  const res = await post(
    s,
    '/api/v1/join',
    { code, name: 'Member', deviceLabel: 'iPhone', signingKey: key.signingKey, ...body },
    { ip: nextIp(), ...options },
  );
  return { res, key };
}

/** Redeems an invitation code; fails unless it succeeds. */
export async function join(s: Server, code: string, body: Json = {}, options: CallOptions = {}): Promise<Session> {
  const { res, key } = await joinRequest(s, code, body, options);
  const b = expectSession(res, 'join');
  return { token: b.token, person: b.person, device: b.device, key };
}

/** Creates an invitation; fails unless it is 201. */
export async function invite(s: Server, by: Session, body: Json, options: CallOptions = {}): Promise<Json> {
  const res = await post(s, '/api/v1/invitations', body, { ...options, token: by.token });
  assert.equal(res.status, 201, `POST /api/v1/invitations: HTTP ${res.status} ${res.text}`);
  assert.match(res.body.code, INVITE_CODE);
  return res.body;
}

/** A new person with `role`, invited by `by`. */
export async function newPerson(s: Server, by: Session, role: string, name = 'Member'): Promise<Session> {
  const inv = await invite(s, by, { kind: 'person', role });
  return join(s, inv.code, { name });
}

/** A second device for `who`'s own person. */
export async function newDevice(s: Server, who: Session, label = 'iPad'): Promise<Session> {
  const inv = await invite(s, who, { kind: 'device' });
  return join(s, inv.code, { deviceLabel: label });
}

/** Creates an agent key; fails unless it is 201. Returns the created key's JSON, with `key`. */
export async function agentKey(s: Server, by: Session, label = 'Claude Code'): Promise<Json> {
  const res = await post(s, '/api/v1/agent-keys', { label }, { token: by.token });
  assert.equal(res.status, 201, `POST /api/v1/agent-keys: HTTP ${res.status} ${res.text}`);
  assert.match(res.body.key, AGENT_KEY);
  return res.body;
}

let rpcSeq = 0;

/** Sends one JSON-RPC request to /mcp with an agent key. */
export function rpc(
  s: Server,
  key: string | undefined,
  method: string,
  params?: unknown,
  query?: string,
): Promise<Res> {
  rpcSeq += 1;
  const message: Json = { jsonrpc: '2.0', id: rpcSeq, method };
  if (params !== undefined) message.params = params;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  if (key !== undefined) headers.authorization = `Bearer ${key}`;
  return s.request('POST', query ? `/mcp?${query}` : '/mcp', JSON.stringify(message), headers);
}

export async function callTool(
  s: Server,
  key: string,
  name: string,
  args: unknown,
  query?: string,
): Promise<ToolResult> {
  const res = await rpc(s, key, 'tools/call', { name, arguments: args }, query);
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
export async function tool(s: Server, key: string, name: string, args: unknown, query?: string): Promise<Json> {
  const r = await callTool(s, key, name, args, query);
  assert.equal(r.isError, false, `${name} was refused: ${r.text}`);
  return r.data;
}

/** Posts an ask through an agent key and returns its id. */
export async function postAskWith(s: Server, key: string, overrides: Json = {}): Promise<string> {
  return (await tool(s, key, 'ask', askArgs(overrides))).id;
}

/** GETs a path that must be 200 and returns the body. */
export async function ok(s: Server, pathname: string, who: Session): Promise<Json> {
  const res = await get(s, pathname, { token: who.token });
  assert.equal(res.status, 200, `GET ${pathname}: HTTP ${res.status} ${res.text}`);
  return res.body;
}

/** A challenge nonce for an item; fails unless it is 200. */
export async function challenge(s: Server, itemId: string, who: Session, options: CallOptions = {}): Promise<string> {
  const res = await get(s, `/api/v1/items/${itemId}/challenge`, { ...options, token: who.token });
  assert.equal(res.status, 200, `challenge ${itemId}: HTTP ${res.status} ${res.text}`);
  assert.match(res.body.nonce, NONCE);
  return res.body.nonce;
}

/** An answer body signed by `who`'s device, with a fresh challenge. */
export async function signedAnswer(s: Server, itemId: string, who: Session, body: Json): Promise<Json> {
  const nonce = await challenge(s, itemId, who);
  const signature = await signAnswer(who.key, itemId, body.choice, body.text, nonce);
  return { ...body, nonce, signature };
}

/** Asserts a 401 with `WWW-Authenticate: Bearer` and the REST error body. */
export function expectUnauthorized(res: Res, what = ''): void {
  assert.equal(res.status, 401, `${what} expected 401, got ${res.status} ${res.text}`);
  assert.match(res.headers.get('www-authenticate') ?? '', /^Bearer\b/, `${what} WWW-Authenticate`);
  assert.equal(res.body?.error?.code, 'unauthorized', `${what} error code in ${res.text}`);
  assert.equal(typeof res.body.error.message, 'string');
}

/** A workspace with an owner, a contributor and an owner's agent key. */
export interface Workspace {
  owner: Session;
  contributor: Session;
  key: string;
}

export async function workspace(s: Server): Promise<Workspace> {
  const owner = await setup(s, { name: 'Owner' });
  const contributor = await newPerson(s, owner, 'contributor', 'Contributor');
  const key = (await agentKey(s, owner)).key;
  return { owner, contributor, key };
}

/**
 * One hosted worker for the file, with a workspace set up before the tests. A single hook does both: with separate
 * root `before` hooks, the setup ran before the worker had started.
 */
export function useWorkspace(options: StartOptions = {}): { server: () => Server; ws: () => Workspace } {
  let s: Server | undefined;
  let ws: Workspace | undefined;
  before(async () => {
    s = await Server.start({ ...HOSTED, ...options });
    ws = await workspace(s);
  });
  after(async () => {
    await s?.close();
  });
  return {
    server: () => {
      assert.ok(s, 'server not started');
      return s;
    },
    ws: () => {
      assert.ok(ws, 'workspace not set up');
      return ws;
    },
  };
}
