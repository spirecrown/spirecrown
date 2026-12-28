// Reading the head of a page the Worker serves, for the tests of a game's page, a profile's, and a
// tournament's, and the built page those tests give the Worker to write it into.

/**
 * A stand-in for the Worker's ASSETS that serves `html` as the built page at `path`, and nothing
 * else. The tests run before the site is built, when the Worker's own ASSETS has no page to give.
 */
export function builtAt(path: string, html: string): Fetcher {
  return {
    fetch: (asked: Request | URL | string) => {
      const { pathname } = new URL(asked instanceof Request ? asked.url : String(asked));
      return Promise.resolve(
        pathname === path
          ? new Response(html, {
              headers: { "Content-Type": "text/html; charset=utf-8", ETag: '"built"' },
            })
          : new Response(null, { status: 404 }),
      );
    },
  } as unknown as Fetcher;
}

const ESCAPES: Record<string, string> = {
  "&quot;": '"',
  "&#34;": '"',
  "&#39;": "'",
  "&lt;": "<",
  "&gt;": ">",
  "&amp;": "&",
};

function unescaped(text: string): string {
  return text.replace(/&(quot|#34|#39|lt|gt|amp);/g, (escape) => ESCAPES[escape] ?? escape);
}

/** What is between a page's `<head>` and `</head>`. */
export function headOf(html: string): string {
  const head = /<head>(.*)<\/head>/s.exec(html)?.[1];
  if (head === undefined) throw new Error("the page has no head");
  return head;
}

/**
 * Each `<meta>` and `<link>` of a head, as its attributes with their escapes read. A quoted
 * value may hold `>`, which an attribute needn't escape.
 */
export function tagsOf(head: string): Record<string, string>[] {
  const tag = /<(?:meta|link)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>/g;
  return [...head.matchAll(tag)].map(([, attributes = ""]) =>
    Object.fromEntries(
      [...attributes.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, name = "", value = ""]) => [
        name,
        unescaped(value),
      ]),
    ),
  );
}

/** The head's title, with its escapes read. */
export function titleOf(head: string): string {
  const title = /<title>([^<]*)<\/title>/.exec(head)?.[1];
  if (title === undefined) throw new Error("the head has no title of text alone");
  return unescaped(title);
}

/** The content of the one tag with this property or name. */
export function metaOf(tags: Record<string, string>[], key: string): string | undefined {
  const found = tags.filter((tag) => tag.property === key || tag.name === key);
  if (found.length !== 1) throw new Error(`expected exactly one ${key} tag: ${found.length}`);
  return found[0]?.content;
}
