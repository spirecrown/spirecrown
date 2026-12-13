/**
 * Reads a `_headers` file: each path pattern's headers, keyed by lower-cased name. A header set
 * twice for one path is joined with a comma, as Cloudflare joins it.
 */
export function parseHeaders(text: string): Map<string, Map<string, string>> {
  const rules = new Map<string, Map<string, string>>();
  let headers: Map<string, string> | undefined;
  for (const line of text.split("\n")) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      headers = new Map();
      rules.set(line.trim(), headers);
      continue;
    }
    const split = line.indexOf(": ");
    if (!headers || split < 0) throw new Error(`Not a header under a path: ${line}`);
    const name = line.slice(0, split).trim().toLowerCase();
    const value = line.slice(split + 2).trim();
    const before = headers.get(name);
    headers.set(name, before === undefined ? value : `${before}, ${value}`);
  }
  return rules;
}
