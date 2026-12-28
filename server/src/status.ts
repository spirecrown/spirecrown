/** An answer with this status, a short text for the player or none, and any headers. */
export function status(
  code: number,
  text: string | null = null,
  headers: HeadersInit = {},
): Response {
  return new Response(text, { status: code, headers });
}

/** The answer to a read: without its body for a HEAD. */
export function headed(request: Request, response: Response): Response {
  return request.method === "HEAD" ? new Response(null, response) : response;
}

/** The 405 for a method other than GET and HEAD, the two a read-only path answers; null for those. */
export function methodNotAllowed(request: Request): Response | null {
  if (request.method === "GET" || request.method === "HEAD") return null;
  return status(405, "Only GET and HEAD.", { Allow: "GET, HEAD" });
}
