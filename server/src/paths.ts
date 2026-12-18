/** The path's segments, percent-decoded; null when a segment holds a malformed escape. */
export function splitPath(path: string): string[] | null {
  try {
    return path.split('/').map(decodeURIComponent);
  } catch {
    return null;
  }
}
