// The rate-limit group of a client address: an IPv4 address alone, an IPv6 address by its first 64 bits.

const HEXTET = /^[0-9a-f]{1,4}$/;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function ipv4Hextets(text: string): number[] | undefined {
  const m = IPV4.exec(text);
  if (!m) return undefined;
  const octets = m.slice(1).map(Number);
  if (octets.some((o) => o > 255)) return undefined;
  const [a, b, c, d] = octets as [number, number, number, number];
  return [(a << 8) | b, (c << 8) | d];
}

/** Hextets of a colon-separated run; the last may be a dotted IPv4 address when `tail` is true. */
function hextets(run: string, tail: boolean): number[] | undefined {
  if (run === '') return [];
  const parts = run.split(':');
  const out: number[] = [];
  for (const [i, part] of parts.entries()) {
    const v4 = tail && i === parts.length - 1 ? ipv4Hextets(part) : undefined;
    if (v4) out.push(...v4);
    else if (HEXTET.test(part)) out.push(Number.parseInt(part, 16));
    else return undefined;
  }
  return out;
}

/** The eight 16-bit groups of an IPv6 address, or undefined when it is not one. */
export function parseIpv6(text: string): number[] | undefined {
  const address = text.split('%')[0] ?? '';
  const halves = address.split('::');
  if (halves.length > 2) return undefined;
  const head = hextets(halves[0] ?? '', halves.length === 1);
  const tail = halves.length === 2 ? hextets(halves[1] ?? '', true) : [];
  if (!head || !tail) return undefined;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return undefined;
  return [...head, ...new Array<number>(halves.length === 1 ? 0 : missing).fill(0), ...tail];
}

function isMappedIpv4(groups: number[]): boolean {
  return groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
}

/** The group failures are counted under; `CF-Connecting-IP` is the only source of `ip`. */
export function clientGroup(ip: string | null): string {
  const text = (ip ?? '').trim().toLowerCase();
  if (text === '') return 'unknown';
  if (!text.includes(':')) return text;
  const groups = parseIpv6(text);
  if (!groups) return text;
  if (isMappedIpv4(groups)) {
    const [hi = 0, lo = 0] = groups.slice(6);
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(':')}::/64`;
}
