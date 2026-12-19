// Fails verbs/check when a tracked or staged file holds something that looks like a secret. Prints the path and the
// rule, never the matched text, so the scan itself does not spread a leak into logs.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';

export type Finding = { path: string; rule: string };

const tokenBody = /\bwd[da]_([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/g;

const contentRules: { rule: string; pattern: RegExp }[] = [
  { rule: 'private key', pattern: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/ },
  { rule: 'Cloudflare API token', pattern: /\bcf(?:at|ut)_[A-Za-z0-9_-]{20,}/ },
  { rule: 'Anthropic API key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
];

/** `.env` and `.dev.vars` files, except examples, and key and certificate bundles. */
function secretFileName(path: string): boolean {
  const name = basename(path);
  if (/\.example$/.test(name)) return false;
  return /^\.(?:env|dev\.vars)(?:\..+)?$/.test(name) || /\.(?:pem|p8|p12|key|mobileprovision)$/.test(name);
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

const maxBytes = 2_000_000;

function scanRepository(): Finding[] {
  // --cached lists tracked files and staged additions, so a secret is caught before its first commit.
  const paths = execFileSync('git', ['ls-files', '-z', '--cached'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  const found: Finding[] = [];
  for (const path of paths) {
    let content = '';
    try {
      if (statSync(path).size <= maxBytes) content = readFileSync(path, 'utf8');
    } catch {
      // Staged for deletion or not on disk: only its name can be checked.
    }
    found.push(...findSecrets(path, content));
  }
  return found;
}

if (import.meta.main) {
  const found = scanRepository();
  for (const { path, rule } of found) console.error(`secret-scan: ${path}: ${rule}`);
  if (found.length > 0) {
    console.error('secret-scan: remove these from the repository, or rotate the secret if it was ever pushed');
    process.exit(1);
  }
}
