// A finished game's page, /g/<id>, and its picture, /g/<id>.png. The page is the built game.html
// with its head naming the game, since a link preview's crawler runs no script; the page's own
// script loads the game from the API. The picture is drawn by a PictureObject and cached at the
// edge under its path alone.
import { gameFacts, gameTitle, isGameId, PICTURE, pictureAlt } from "@spirecrown/protocol";
import type { ArchivedGame } from "@spirecrown/protocol";
import { readGame } from "./archive";
import { PICTURE_MAX_AGE } from "./limits";
import { builtPage, withHead, withStatus } from "./page-head";
import { withinLimit } from "./requests";
import { headed, methodNotAllowed } from "./status";

/**
 * The page with its title and description naming the game, and the canonical link and the Open
 * Graph and X card tags for it, on `origin`. A game's page is never indexed.
 */
export function withMeta(page: Response, game: ArchivedGame, origin: string): Response {
  const url = `${origin}/g/${game.id}`;
  return withHead(page, {
    title: gameTitle(game),
    description: gameFacts(game),
    url,
    type: "website",
    image: { url: `${url}.png`, type: "image/png", ...PICTURE },
    imageAlt: pictureAlt(game.final),
    card: "summary_large_image",
    indexable: false,
  });
}

/**
 * `GET /g/<id>`: the built game.html, named for the game, or as it is with 404 for no game, and
 * with 429 past ARCHIVE_LIMIT. Never cached, since a rename or a deletion changes it.
 */
async function gamePage(request: Request, env: Env, id: string): Promise<Response> {
  const url = new URL(request.url);
  const page = await builtPage(env, url, "/game");
  if (!(await withinLimit(env.ARCHIVE_LIMIT, request))) return withStatus(page, 429);
  const game = isGameId(id) ? await readGame(env.DB, id) : null;
  if (!game) return withStatus(page, 404);
  return withMeta(withStatus(page, 200), game, url.origin);
}

/**
 * `GET /g/<id>.png`: the board as the game ended, from the cache, or drawn and cached for
 * PICTURE_MAX_AGE, under its path alone. With a query string, or for no game, 404.
 */
async function gamePicture(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  id: string,
): Promise<Response> {
  const url = new URL(request.url);
  if (url.search !== "" || !isGameId(id)) return new Response(null, { status: 404 });
  const key = new Request(`${url.origin}${url.pathname}`);
  const cache = await caches.open("pictures");
  const cached = await cache.match(key);
  if (cached) return cached;
  if (!(await withinLimit(env.ARCHIVE_LIMIT, request))) return new Response(null, { status: 429 });
  const game = await readGame(env.DB, id);
  if (!game) return new Response(null, { status: 404 });
  const png = await env.PICTURES.getByName(id).render(game.final);
  const response = new Response(png, {
    headers: { "Content-Type": "image/png", "Cache-Control": `public, max-age=${PICTURE_MAX_AGE}` },
  });
  ctx.waitUntil(cache.put(key, response.clone()));
  return response;
}

/** `GET` or `HEAD /g/<id>`, the game's page, or `/g/<id>.png`, its picture. */
export async function serveGame(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  id: string,
  picture: boolean,
): Promise<Response> {
  const refused = methodNotAllowed(request);
  if (refused) return refused;
  const answer = picture
    ? await gamePicture(request, env, ctx, id)
    : await gamePage(request, env, id);
  return headed(request, answer);
}
