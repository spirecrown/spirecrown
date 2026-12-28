// The head of a page the Worker serves with its own words, a game's and a profile's: the title,
// the description, the canonical link, and the Open Graph and X card tags a link preview reads,
// since a preview's crawler runs no script.

const SITE = "Spirecrown";

/** Text for an attribute's double-quoted value. */
function quoted(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** A response with the same body and headers and another status. */
export function withStatus(response: Response, status: number): Response {
  return new Response(response.body, { status, headers: response.headers });
}

/**
 * The built page at `path`, never cached and with no ETag, since a rename or a deletion changes
 * what the Worker writes into it.
 */
export async function builtPage(env: Env, url: URL, path: string): Promise<Response> {
  const built = await env.ASSETS.fetch(new URL(path, url));
  const page = new Response(built.body, built);
  page.headers.set("Cache-Control", "no-cache");
  page.headers.delete("ETag");
  return page;
}

/** A `<meta>` tag: `property` or `name`, its key, and its content. */
export type Tag = [kind: "property" | "name", key: string, content: string | number];

export interface Head {
  title: string;
  description: string;
  /** The canonical address, which `og:url` gives too. */
  url: string;
  /** `og:type`. */
  type: string;
  image: { url: string; type: string; width: number; height: number };
  imageAlt: string;
  /** `twitter:card`. */
  card: "summary" | "summary_large_image";
  /** Tags of the page's type, such as `profile:username`. */
  extra?: Tag[];
  /** Whether search engines may list it: the page's own robots tag is removed if so. */
  indexable: boolean;
}

/** The page with its title "`title` | Spirecrown", its description, and its link preview's tags. */
export function withHead(page: Response, head: Head): Response {
  const { title, description, url, image, imageAlt } = head;
  const tags: Tag[] = [
    ["property", "og:type", head.type],
    ["property", "og:site_name", SITE],
    ["property", "og:title", title],
    ["property", "og:description", description],
    ["property", "og:url", url],
    ["property", "og:image", image.url],
    ["property", "og:image:type", image.type],
    ["property", "og:image:width", image.width],
    ["property", "og:image:height", image.height],
    ["property", "og:image:alt", imageAlt],
    ["name", "twitter:card", head.card],
    ["name", "twitter:image:alt", imageAlt],
    ...(head.extra ?? []),
  ];
  const appended = [
    `<link rel="canonical" href="${quoted(url)}">`,
    ...tags.map(
      ([kind, key, content]) => `<meta ${kind}="${key}" content="${quoted(String(content))}">`,
    ),
  ].join("\n");
  const rewriter = new HTMLRewriter()
    .on("title", {
      element: (element) => void element.setInnerContent(`${title} | ${SITE}`),
    })
    .on('meta[name="description"]', {
      element: (element) => void element.setAttribute("content", description),
    })
    .on("head", { element: (element) => void element.append(appended, { html: true }) });
  if (head.indexable) {
    rewriter.on('meta[name="robots"]', { element: (element) => void element.remove() });
  }
  return rewriter.transform(page);
}
