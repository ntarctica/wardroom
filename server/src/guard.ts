import { restError } from './json.ts';

// Local mode has no authentication, so it refuses anything a web page in a browser could send it.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;

export function isJsonType(contentType: string | null): boolean {
  if (contentType === null) return false;
  const media = contentType.split(';')[0]?.trim().toLowerCase();
  return media === 'application/json';
}

/** Local mode: the Host, Origin and Content-Type checks, in that order; a response when the request is refused. */
export function guard(request: Request): Response | undefined {
  const host = request.headers.get('host') ?? '';
  if (!LOCAL_HOST.test(host)) return restError(403, 'forbidden_host', 'Host must be localhost, 127.0.0.1 or [::1]');
  const origin = request.headers.get('origin');
  if (origin !== null && !LOCAL_ORIGIN.test(origin)) {
    return restError(403, 'forbidden_origin', 'Origin must be http://localhost, http://127.0.0.1 or http://[::1]');
  }
  return unsupportedType(request);
}

/** Hosted mode: any Origin is refused, since only the native app and agents call the server; then unknown paths. */
export function hostedGuard(request: Request): Response | undefined {
  if (request.headers.has('origin')) return restError(403, 'forbidden_origin', 'requests from web pages are refused');
  const { pathname } = new URL(request.url);
  if (pathname !== '/mcp' && !pathname.startsWith('/api/v1/')) {
    return restError(404, 'not_found', `no route ${pathname}`);
  }
  return undefined;
}

/** A POST whose Content-Type is not application/json. */
export function unsupportedType(request: Request): Response | undefined {
  if (request.method === 'POST' && !isJsonType(request.headers.get('content-type'))) {
    return restError(415, 'unsupported_media_type', 'Content-Type must be application/json');
  }
  return undefined;
}
