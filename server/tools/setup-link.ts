// Builds the wardroom://setup link that verbs/deploy hands to the app. The code arrives on stdin, not as an argument,
// so it never appears in the process list.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export function setupLink(server: string, code: string): string {
  const origin = new URL(server);
  const secure = origin.protocol === 'https:' || (origin.protocol === 'http:' && loopbackHosts.has(origin.hostname));
  if (!secure) throw new Error('the server must use https, or http to this device');
  if (code === '') throw new Error('the setup code is empty');
  const query = new URLSearchParams({ server: origin.origin, code });
  // URLSearchParams writes a space as '+'; percent-encode it so every parser reads the code back unchanged.
  return `wardroom://setup?${query.toString().replaceAll('+', '%20')}`;
}

// Run as a script, not on import; `import.meta.main` is missing on older Node versions that run TypeScript.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = process.argv[2];
  if (!server) {
    console.error('usage: node server/tools/setup-link.ts <server origin> < code');
    process.exit(2);
  }
  process.stdout.write(setupLink(server, readFileSync(0, 'utf8').trim()));
}
