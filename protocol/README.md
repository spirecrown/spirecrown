# @spirecrown/protocol

What the browser and the game server say to each other, and the dice they agree on. The client and the server both import it, so a message is defined and checked in one place.

## Messages

`messages.ts` holds the messages. What a client sends is a Zod schema, so its type and its check come from one definition: `parseClientMessage(text)` returns a `ClientMessage` (`hello`, `join`, `command`, `rematch`, `push`, or `phrase`) or `null` for anything else, including unknown fields, tiles off the board, unknown unit types, and a team of more than ten. `phrase` names one of the six fixed phrases in `phrases.ts` by id; anything else, free text included, is refused `malformed`. The room sends it back to both seats, and to the spectators unless the game is delayed, as `phrase` with the sender's side. A `join` carries the seat token the player drew with `newSeatToken`, 16 random bytes in base64url, which the player keeps before sending it, so that a join sent again after its answer was lost finds the seat it took. A `PlayerCommand` is the engine's `Command` without `timeout`, which only the server's clock sends, and with a `surrender` that names no side, since the server fills in the sender's. A `push` carries a phone app's notification address, a `PushTarget` (`service`, one of `PUSH_SERVICES`, and its `token`), or `null` to stop; the `room` message's `push` lists the services the server can notify through, as `PushSender`s. What the server sends, `ServerMessage`, is a plain type: the client trusts its own server. `parseRoomOptions` checks the body of `POST /api/rooms` the same way, and `isRoomId` and `newRoomId` describe room ids, 10 characters of lowercase Crockford base32.

A socket opened with `?watch` (`GET /api/rooms/:room?watch`) watches the room. Its one message is `hello` with a null token; it hears `room` (with `you: null`), `sync`, `played`, `phrase`, and `reveal` like a seat, and anything it sends after the hello is refused `watching` and closes it. A room with 50 spectators, or 10 from one address, refuses the next `crowded`. In a game marked delayed, a watching socket hears each `played` a full round late, no `phrase`, and `timeLeftMs` of 0. Every `room` message carries `watchers`, the number of spectators, and `delayed`.

## Versions

`PROTOCOL_VERSION` is the version of the messages and the rules that the server serves, and every online request carries it as `?v=`. It is in `version.ts`, which imports nothing, so pages that don't play, such as the home page, import it as `@spirecrown/protocol/version` to send their error reports without loading the engine. A request for another version is refused: a `POST` answers `410`, and a socket is closed with `CLOSE.outdated` (4012), so the page tells the player to reload, or, in the desktop app, to quit and reopen it to update. Raise it when a change to the messages or the rules means a page built before the change can't play against the server after it. The desktop app's copies keep the version they were built with until they update, so a raise is released as an app version on the day it deploys (the root README, Releasing). `CLOSE` holds the room's close codes, from RFC 6455's range for applications: `seatTaken` (4000) when a newer connection takes a seat, and `outdated` (4012).

## Downloads

`downloads.ts`, imported as `@spirecrown/protocol/downloads`, describes the desktop app's downloads as the site lists them in `/download/downloads.json`: `PLATFORMS` names each system's download and the end of its file's name, and `parseDownloads(text)` returns the list, with the version, the day it was released, and each system's file and size, or `null` for anything else, a missing system included. The server's publish script writes the list and the home page reads it. The file imports nothing, so the home page stays small and Node runs the publish script on it as it is.

## Lobby

`lobby.ts` holds the lobby's messages, checked the same way. `parseLobbyMessage(text)` returns a `LobbyClientMessage` or `null`: `seek` with a room's options takes the oldest open seat with the same options or opens one, `sit` takes a named seat, and `cancel` closes the socket's own. What the lobby sends, `LobbyServerMessage`, is a plain type: the whole lobby once (`lobby`: the open seats, the socket's own, the counts of players online and games in play, and `live`, the newest arena games in play for watching), then `seeking` to a seat's owner and `opened` to everyone else, `closed` with why (`taken`, `cancelled`, `left`, or `expired`), `paired` with a room id, `counts` with `live` again, and `refused` with a reason: `malformed` or `rate`, as in a room, `gone` for a seat that has closed, `own` for the socket's own seat, `busy` when too many seats are open, `unavailable` when the paired room couldn't be made, and `pairing` for a seek or sit from a player already paired whose room is still being made. A seat shows only its id and options, nothing about who opened it, and a live game (`LiveView`) only its room and options. Invite games are never listed. Seek ids, from `newSeekId` and checked by `isSeekId`, are 8 characters of the room ids' alphabet; both are drawn by `newId`.

## Error reports

`report.ts`: the error report a page sends to `POST /api/errors`, imported by pages as `@spirecrown/protocol/report` so they don't load the engine. `errorReport(kind, thrown, page, build)` makes one from what was thrown, cut to `REPORT_LIMITS`, and `scrubbed` cuts the query and the fragment from every URL in it, since an address can carry a room or a team, and drops control characters, which a terminal printing a stack would act on; `parseErrorReport` checks the body the server receives and scrubs it again.

## Game counts

`counts.ts`: what the server counts of each game and lesson, built by the page for local games and lessons and by the room for online games. `startedCount` and `endedCount` make a game's `GameCount`, and `lessonStarted` and `lessonEnded` a lesson's, with its id from `LESSON_IDS` in the level's place and the steps done in the turns'; `consistent` says whether a count's fields agree, and `parseGameCount` checks the body of `POST /api/counts`, which a page may send only for a game at its own screen or a lesson.

## Dice

`dice.ts` draws every roll of an online game. The server picks a secret seed with `newSeed`, sends `commitTo(seed)`, the SHA-256 of the seed's 32 raw bytes (not of its hex text), when the game starts, and reveals the seed when it ends. Draw `i` is `rollAt(seed, i)`: the first 4 bytes of HMAC-SHA-256 keyed by the seed over `i`, scaled to [0, 100). Because the commitment comes first, `checkDice(seed, commitment, record)` shows that every roll in the game came from a seed fixed before the first command, so not even the server chose rolls after seeing the play.

## Record

`record.ts` replays a game. A record is the list of `Played` entries, each a command with who sent it and the draws it used. `replay(setup, record, step?)` plays it through the engine from the setup, with `recordedRoll(rolls)` handing each command its draws, and reaches the same state the server did; `step` sees each command's before-state and result. `applyPlayed(state, entry)` is one step of it, which is how a client applies each command the server sends.
