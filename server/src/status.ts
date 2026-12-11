/** An answer with this status, a short text for the player or none, and any headers. */
export function status(
  code: number,
  text: string | null = null,
  headers: HeadersInit = {},
): Response {
  return new Response(text, { status: code, headers });
}
