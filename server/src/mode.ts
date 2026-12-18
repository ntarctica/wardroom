// The server's mode and the per-request clock.

/** Local mode turns off authentication. Hosted is the default: any value other than `local`, or none. */
export function isLocal(env: Env): boolean {
  return env.WARDROOM_MODE === 'local';
}

/** Test-only: milliseconds added to the clock for one request, honoured only when `WARDROOM_TEST` is `1`. */
const TEST_CLOCK_HEADER = 'x-wardroom-test-offset-ms';

/** The time of a request in ms: the server's clock, shifted by the test header when tests are enabled. */
export function requestClock(env: Env, request: Request): number {
  const at = Date.now();
  if (env.WARDROOM_TEST !== '1') return at;
  const offset = Number.parseInt(request.headers.get(TEST_CLOCK_HEADER) ?? '', 10);
  return Number.isSafeInteger(offset) ? at + offset : at;
}
