# @spirecrown/server

The server for online play: a Cloudflare Worker with one Durable Object per game room. It also serves the site's built files from `../web/dist`.

## What it does

- `POST /api/rooms` with the JSON body `{ "turnTime": "standard" | "long" }` creates a room and answers `201 { "room": "k7m2q9xr4t" }`. It answers `429` past 10 new rooms a minute from one address, and refuses a body that isn't JSON (`415`), is over 1 KiB (`413`), or isn't exactly that shape (`400`).
- `GET /api/rooms/:room` with a WebSocket upgrade opens a socket to the room.
- Every `/api/` request carries the protocol's version, `?v=1` (`PROTOCOL_VERSION` in `@spirecrown/protocol`). From an allowed origin, a `POST` at another version, or with none, answers `410` "This version of Spirecrown is out of date.", with the CORS headers, and a socket upgrade is accepted and closed at once with code 4012 and the same reason, since a page never sees the status of a refused handshake. A preflight is answered whatever its version, so the page can read the `410`.
- Both need an `Origin` that is the Worker's own, on whatever port it serves, or one listed in `ORIGINS`; a request from another origin, or with none, gets `403`.
- `ORIGINS` names the site and the desktop app's pages (`tauri://localhost` on macOS and Linux, `http://tauri.localhost` on Windows). A page on one of them that isn't the Worker's own origin posts across origins, so `OPTIONS /api/rooms` answers its preflight with `204` and `Access-Control-Allow-Origin`, `-Methods: POST`, `-Headers: Content-Type`, and `-Max-Age: 7200`, and every answer to its `POST`, a `429` included, carries `Access-Control-Allow-Origin` and `Vary: Origin`. A preflight from any other origin gets `403`. The WebSocket needs no CORS.
- The room (`src/room.ts`, plain TypeScript with no Cloudflare API) seats the first two players to join, North then South, each under the seat token they drew and sent with the join, so that a join sent again finds the seat it took; it draws who moves first, applies every command with the engine, draws every die from a secret seed (`@spirecrown/protocol`'s dice), and runs the turn timer: when a turn's time and a 1-second grace have passed, the room's alarm times the turn out (rule 3.17). Long turns are three times the rules' limit.
- `RoomObject` (`src/room-object.ts`) wraps a room in a Durable Object: it keeps the room in storage, sockets hibernate between messages, and `"ping"` is answered `"pong"` without waking it. A seat keeps one socket: a player who comes back with their seat token, in a hello or a join, takes the seat, and the older socket is closed with code 4000. A seat left with no socket takes back its ask for a rematch. Game messages go to the two seats only. A seat counts as connected while a socket holds it.
- The abuse limits are in `src/limits.ts`. A room has at most 6 sockets, and a full room lets its oldest visitor go when another connects, so a returning player always gets in. A socket that says no hello within 10 seconds, or is refused a seat (`full`, `not-seated`), is closed.
- `/download/` serves the desktop app's downloads from the `DOWNLOADS` R2 bucket, for `GET` and `HEAD` (anything else gets `405`): `/download/latest.json`, the updater's manifest, and `/download/downloads.json`, the home page's list, never cached; `/download/<platform>` (`macos`, `windows`, `linux-appimage`, `linux-deb`, or `linux-rpm`), a `302` to the current release's file, or `404` "No download yet." before the first release; and `/download/<version>/<file>`, the file itself with the metadata it was stored with, its `ETag`, a single range (`206`, or `416` for one past the end of the file), and `304` for a copy that is current. Anything else under `/download/` is `404` "No such download.".
- A seat in a phone app may send `{ "type": "push", "target": { "service", "token" } }`, its notification address, or `null` to stop. When the seat's turn starts while it has no socket, the room notifies it ("Your turn", with the time left), and again 30 seconds before the turn runs out ("30 seconds left"), once each per turn, through `src/push.ts`: Apple's push service (`apns`, or `apns-sandbox` for a debug build) or Firebase Cloud Messaging (`fcm`). A notification expires with the turn and replaces the room's earlier one. An address the service says is gone is forgotten. The room message names the services the server has credentials for, so the page offers the switch only then.
- `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` let links to the play and team pages open in the phone apps. They answer `404` until `APPLE_TEAM_ID` or `ANDROID_CERT_SHA256` is set, and `405` to anything but `GET` and `HEAD`.
- A room nobody plays in is deleted 24 hours after it was made, and a finished game 1 hour after it ends.

## Running it

```sh
cp server/.dev.vars.example server/.dev.vars   # allows pages on localhost:5173 too, as two-players.ts says it is, and runs the timer 30 times as fast
pnpm --filter @spirecrown/server dev            # builds the site, then runs wrangler dev at http://localhost:8787
node server/tests/two-players.ts                # in a second terminal: two players play the opening turns to a timeout
pnpm --filter @spirecrown/server test           # the room in Node, and the Worker and Durable Object in workerd
```

## Notifications

Turn notifications need the owner's credentials, as Worker secrets (`wrangler secret put`) and vars in `wrangler.jsonc`. Without them, the room offers no service and notifies nobody.

- Apple: the secret `APNS_KEY`, the APNs key's `.p8` text, with the vars `APNS_KEY_ID` and `APPLE_TEAM_ID`.
- Firebase Cloud Messaging: the secret `FCM_SERVICE_ACCOUNT`, the JSON key of a service account with only the Firebase Cloud Messaging role.
- The app links: `APPLE_TEAM_ID`, and `ANDROID_CERT_SHA256`, the SHA-256 fingerprints of the Android signing certificates, separated by commas.

## The downloads bucket

`publish.yml` fills the `spirecrown-downloads` bucket when a release is published, with `node server/scripts/publish-downloads.ts <folder> <tag>`: it uploads each file of the release under its version, cached for a year (the installers as attachments), and only then writes `latest.json`, with every address moved from GitHub to spirecrown.com, and `downloads.json`, dated by the release's own `pub_date`, so a manifest never names a file that isn't there yet. tauri-action gives each file in `latest.json` by its asset's address on GitHub's API, which ends in an id, so the script asks GitHub for the names with `gh release view <tag> --json assets`. It stops if `latest.json` is for another version than the tag's, or lacks an entry for any system and installer the release builds (`UPDATER_TARGETS` in `src/downloads.ts`), since each build adds its own entries in turn. `--local <origin>` fills `wrangler dev`'s local bucket instead, with the updater's addresses on the local Worker at `<origin>`, for trying an update on one machine.

## Privacy

The server stores no personal data: no names, no addresses, no IP addresses, and no analytics. A room holds two random seat tokens, two teams, the dice seed, the record of the game, and, for a player in a phone app who turned notifications on, that phone's notification address, and is deleted when it expires. The address goes only to Apple or Google, to say it's that player's turn. Request logs are off; errors are read live with `wrangler tail`. Cloudflare, as the host, sees addresses, and counts room creations per address for the rate limit; those counts are Cloudflare's and are not stored here.
