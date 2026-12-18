import { restError } from './json.ts';

// The server has no authentication, so it refuses anything a web page in a browser could send it.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;

function isJsonType(contentType: string | null): boolean {
  if (contentType === null) return false;
  const media = contentType.split(';')[0]?.trim().toLowerCase();
  return media === 'application/json';
}

/** The Host, Origin and Content-Type checks, in that order; a response when the request is refused. */
export function guard(request: Request): Response | undefined {
  const host = request.headers.get('host') ?? '';
  if (!LOCAL_HOST.test(host)) return restError(403, 'forbidden_host', 'Host must be localhost, 127.0.0.1 or [::1]');
  const origin = request.headers.get('origin');
  if (origin !== null && !LOCAL_ORIGIN.test(origin)) {
    return restError(403, 'forbidden_origin', 'Origin must be http://localhost, http://127.0.0.1 or http://[::1]');
  }
  if (request.method === 'POST' && !isJsonType(request.headers.get('content-type'))) {
    return restError(415, 'unsupported_media_type', 'Content-Type must be application/json');
  }
  return undefined;
}
