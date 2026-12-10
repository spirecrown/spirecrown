# @spirecrown/server

The server for online play: a Cloudflare Worker with one Durable Object per game room. It also serves the site's built files from `../web/dist`.

## What it does

- `POST /api/rooms` with the JSON body `{ "turnTime": "standard" | "long" }` creates a room and answers `201 { "room": "k7m2q9xr4t" }`. It answers `429` past 10 new rooms a minute from one address, and refuses a body that isn't JSON (`415`), is over 1 KiB (`413`), or isn't exactly that shape (`400`).
- `GET /api/rooms/:room` with a WebSocket upgrade opens a socket to the room.
- Both need an `Origin` that is the Worker's own, on whatever port it serves, or one listed in `ORIGINS`; a request from another origin, or with none, gets `403`.
- `ORIGINS` names the site and the desktop app's pages (`tauri://localhost` on macOS and Linux, `http://tauri.localhost` on Windows). A page on one of them that isn't the Worker's own origin posts across origins, so `OPTIONS /api/rooms` answers its preflight with `204` and `Access-Control-Allow-Origin`, `-Methods: POST`, `-Headers: Content-Type`, and `-Max-Age: 7200`, and every answer to its `POST`, a `429` included, carries `Access-Control-Allow-Origin` and `Vary: Origin`. A preflight from any other origin gets `403`. The WebSocket needs no CORS.
- The room (`src/room.ts`, plain TypeScript with no Cloudflare API) seats the first two players to join, North then South, each under the seat token they drew and sent with the join, so that a join sent again finds the seat it took; it draws who moves first, applies every command with the engine, draws every die from a secret seed (`@spirecrown/protocol`'s dice), and runs the turn timer: when a turn's time and a 1-second grace have passed, the room's alarm times the turn out (rule 3.17). Long turns are three times the rules' limit.
- `RoomObject` (`src/room-object.ts`) wraps a room in a Durable Object: it keeps the room in storage, sockets hibernate between messages, and `"ping"` is answered `"pong"` without waking it. A seat keeps one socket: a player who comes back with their seat token, in a hello or a join, takes the seat, and the older socket is closed with code 4000. A seat left with no socket takes back its ask for a rematch. Game messages go to the two seats only. A seat counts as connected while a socket holds it.
- The abuse limits are in `src/limits.ts`. A room has at most 6 sockets, and a full room lets its oldest visitor go when another connects, so a returning player always gets in. A socket that says no hello within 10 seconds, or is refused a seat (`full`, `not-seated`), is closed.
- A room nobody plays in is deleted 24 hours after it was made, and a finished game 1 hour after it ends.

## Running it

```sh
cp server/.dev.vars.example server/.dev.vars   # allows pages on localhost:5173 too, as two-players.ts says it is, and runs the timer 30 times as fast
pnpm --filter @spirecrown/server dev            # builds the site, then runs wrangler dev at http://localhost:8787
node server/tests/two-players.ts                # in a second terminal: two players play the opening turns to a timeout
pnpm --filter @spirecrown/server test           # the room in Node, and the Worker and Durable Object in workerd
```

## Privacy

The server stores no personal data: no names, no addresses, no IP addresses, and no analytics. A room holds two random seat tokens, two teams, the dice seed, and the record of the game, and is deleted when it expires. Request logs are off; errors are read live with `wrangler tail`. Cloudflare, as the host, sees addresses, and counts room creations per address for the rate limit; those counts are Cloudflare's and are not stored here.
