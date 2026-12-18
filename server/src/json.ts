export type JsonObject = Record<string, unknown>;

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses text as JSON; undefined when it is not JSON. */
export function parseJson(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

export function json(value: unknown, status = 200): Response {
  return Response.json(value, { status });
}

export function restError(status: number, code: string, message: string): Response {
  return json({ error: { code, message } }, status);
}

export function noContent(status = 202): Response {
  return new Response(null, { status });
}
