// Fails verbs/check when a staged or committed file holds something that looks like a secret. Prints the path and
// the rule, never the matched text, so the scan itself does not spread a leak into logs.
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

export type Finding = { path: string; rule: string };

// No word boundary before the prefix: a token glued to other text (`TOKEN_wdd_…`, `%20wdd_…`) is still a token.
const tokenBody = /wd[da]_([A-Za-z0-9_-]{43,})/g;

const contentRules: { rule: string; pattern: RegExp }[] = [
  { rule: 'private key', pattern: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY/ },
  { rule: 'Cloudflare API token', pattern: /cf(?:at|ut)_[A-Za-z0-9_-]{20,}/ },
  { rule: 'Anthropic API key', pattern: /sk-ant-[A-Za-z0-9_-]{20,}/ },
];

/** `.env`, `.envrc` and `.dev.vars` files, except examples, and key and certificate bundles. */
function secretFileName(path: string): boolean {
  const name = basename(path);
  if (/\.example$/.test(name)) return false;
  return /^\.(?:envrc|env|dev\.vars)(?:\..+)?$/.test(name) || /\.(?:pem|p8|p12|mobileprovision)$/.test(name);
}

/** Device tokens and agent keys are 43 base64url characters; test placeholders repeat one letter. */
function hasRealToken(content: string): boolean {
  for (const match of content.matchAll(tokenBody)) {
    if (new Set(match[1]).size > 1) return true;
  }
  return false;
}

export function findSecrets(path: string, content: string): Finding[] {
  const found: Finding[] = [];
  if (secretFileName(path)) found.push({ path, rule: 'file type that holds secrets' });
  if (hasRealToken(content)) found.push({ path, rule: 'Wardroom device token or agent key' });
  for (const { rule, pattern } of contentRules) {
    if (pattern.test(content)) found.push({ path, rule });
  }
  return found;
}

type Entry = { path: string; blob: string };

/** Regular files in the index, with their blob ids. Submodules (mode 160000) have no content here. */
function indexEntries(cwd: string): Entry[] {
  const listing = execFileSync('git', ['ls-files', '-s', '-z'], { cwd, encoding: 'utf8', maxBuffer: 64 << 20 });
  return listing
    .split('\0')
    .filter(Boolean)
    .flatMap((line) => {
      const match = /^(\d+) ([0-9a-f]+) \d+\t(.*)$/s.exec(line);
      return match && match[1] !== '160000' ? [{ path: match[3] as string, blob: match[2] as string }] : [];
    });
}

/** Reads every blob in one `git cat-file --batch` call. Output per blob: "<id> blob <size>\n<bytes>\n". */
function readBlobs(cwd: string, blobs: string[]): Buffer[] {
  const out = execFileSync('git', ['cat-file', '--batch'], { cwd, input: `${blobs.join('\n')}\n`, maxBuffer: 1 << 30 });
  const contents: Buffer[] = [];
  let at = 0;
  for (const blob of blobs) {
    const headerEnd = out.indexOf(0x0a, at);
    const header = out.subarray(at, headerEnd).toString('utf8');
    const size = Number(header.split(' ')[2]);
    if (!header.startsWith(blob) || !Number.isInteger(size))
      throw new Error(`unexpected git cat-file output for ${blob}`);
    contents.push(out.subarray(headerEnd + 1, headerEnd + 1 + size));
    at = headerEnd + 1 + size + 1;
  }
  return contents;
}

/**
 * Scans the index, which is what the next commit holds: a secret that is staged but already removed from the working
 * copy is still caught. In a clean checkout, such as CI, the index matches the tree.
 */
export function scanIndex(cwd = '.'): Finding[] {
  const entries = indexEntries(cwd);
  const contents = readBlobs(
    cwd,
    entries.map((entry) => entry.blob),
  );
  return entries.flatMap((entry, i) => findSecrets(entry.path, contents[i]?.toString('utf8') ?? ''));
}

// Run as a script, not on import. Compared by URL rather than `import.meta.main`, which older Node versions that run
// TypeScript lack; without it the check would pass without scanning anything.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = scanIndex();
  for (const { path, rule } of found) console.error(`secret-scan: ${path}: ${rule}`);
  if (found.length > 0) {
    console.error('secret-scan: remove these from the repository, or rotate the secret if it was ever pushed');
    process.exit(1);
  }
}
