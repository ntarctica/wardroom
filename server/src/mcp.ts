// MCP over Streamable HTTP with JSON responses: one JSON-RPC 2.0 message per POST.
import { Revoked, unauthorized } from './auth.ts';
import { type Context, callTool, isTool } from './calls.ts';
import { isObject, type JsonObject, json, noContent, parseJson, restError } from './json.ts';
import { INSTRUCTIONS, TOOLS } from './tools.ts';
import { Invalid } from './validate.ts';

const PROTOCOLS = ['2025-03-26', '2025-06-18', '2025-11-25'];
const DEFAULT_PROTOCOL = '2025-06-18';
const SERVER_INFO = { name: 'wardroom', version: '0.1.0' };

type Id = string | number;

class RpcError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

function rpcError(id: Id | null, code: number, message: string, status = 200): Response {
  return json({ jsonrpc: '2.0', id, error: { code, message } }, status);
}

function initialize(params: unknown): JsonObject {
  const asked = isObject(params) ? params.protocolVersion : undefined;
  const protocolVersion = typeof asked === 'string' && PROTOCOLS.includes(asked) ? asked : DEFAULT_PROTOCOL;
  return { protocolVersion, capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS };
}

function toolResult(data: JsonObject): JsonObject {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
}

function toolError(message: string): JsonObject {
  return { content: [{ type: 'text', text: message }], isError: true };
}

async function toolsCall(ctx: Context, params: unknown): Promise<JsonObject> {
  if (!isObject(params)) throw new RpcError(-32602, 'params must be an object');
  const { name, arguments: args } = params;
  if (typeof name !== 'string') throw new RpcError(-32602, 'params.name is required');
  if (!isTool(name)) throw new RpcError(-32602, `unknown tool ${name}`);
  if (args !== undefined && !isObject(args)) throw new RpcError(-32602, 'params.arguments must be an object');
  try {
    return toolResult(await callTool(ctx, name, args ?? {}));
  } catch (e) {
    if (e instanceof Invalid) return toolError(e.message);
    throw e;
  }
}

async function dispatch(ctx: Context, method: string, params: unknown): Promise<JsonObject> {
  switch (method) {
    case 'initialize':
      return initialize(params);
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: TOOLS };
    case 'tools/call':
      return toolsCall(ctx, params);
    default:
      throw new RpcError(-32601, `method not found: ${method}`);
  }
}

function isId(value: unknown): value is Id {
  return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
}

/** Classifies a parsed message: a request, a notification, a client response, or invalid. */
function classify(message: unknown): 'request' | 'notification' | 'response' | 'invalid' {
  if (!isObject(message) || message.jsonrpc !== '2.0') return 'invalid';
  if (typeof message.method === 'string') {
    if (!('id' in message)) return 'notification';
    return isId(message.id) ? 'request' : 'invalid';
  }
  if ('method' in message) return 'invalid';
  const answers = 'result' in message || 'error' in message;
  return answers && (isId(message.id) || message.id === null) ? 'response' : 'invalid';
}

export async function handleMcp(request: Request, ctx: Context): Promise<Response> {
  if (request.method !== 'POST') return restError(405, 'method_not_allowed', 'use POST for /mcp');
  const parsed = parseJson(await request.text());
  if (!parsed) return rpcError(null, -32700, 'parse error: the body is not JSON', 400);
  const message = parsed.value;
  const kind = classify(message);
  if (kind === 'invalid') return rpcError(null, -32600, 'invalid request: expected one JSON-RPC 2.0 message');
  if (kind !== 'request') return noContent(202);
  const { id, method, params } = message as { id: Id; method: string; params?: unknown };
  try {
    return json({ jsonrpc: '2.0', id, result: await dispatch(ctx, method, params) });
  } catch (e) {
    if (e instanceof RpcError) return rpcError(id, e.code, e.message);
    if (e instanceof Revoked) return unauthorized();
    return rpcError(id, -32603, 'internal error');
  }
}
