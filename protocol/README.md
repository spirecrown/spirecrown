# @spirecrown/protocol

What the browser and the game server say to each other, and the dice they agree on. The client and the server both import it, so a message is defined and checked in one place.

## Messages

`messages.ts` holds the messages. What a client sends is a Zod schema, so its type and its check come from one definition: `parseClientMessage(text)` returns a `ClientMessage` (`hello`, `join`, `command`, or `rematch`) or `null` for anything else, including unknown fields, tiles off the board, unknown unit types, and a team of more than ten. A `join` carries the seat token the player drew with `newSeatToken`, 16 random bytes in base64url, which the player keeps before sending it, so that a join sent again after its answer was lost finds the seat it took. A `PlayerCommand` is the engine's `Command` without `timeout`, which only the server's clock sends, and with a `surrender` that names no side, since the server fills in the sender's. What the server sends, `ServerMessage`, is a plain type: the client trusts its own server. `parseRoomOptions` checks the body of `POST /api/rooms` the same way, and `isRoomId` and `newRoomId` describe room ids, 10 characters of lowercase Crockford base32.

## Dice

`dice.ts` draws every roll of an online game. The server picks a secret seed with `newSeed`, sends `commitTo(seed)`, the SHA-256 of the seed's 32 raw bytes (not of its hex text), when the game starts, and reveals the seed when it ends. Draw `i` is `rollAt(seed, i)`: the first 4 bytes of HMAC-SHA-256 keyed by the seed over `i`, scaled to [0, 100). Because the commitment comes first, `checkDice(seed, commitment, record)` shows that every roll in the game came from a seed fixed before the first command, so not even the server chose rolls after seeing the play.

## Record

`record.ts` replays a game. A record is the list of `Played` entries, each a command with who sent it and the draws it used. `replay(setup, record, step?)` plays it through the engine from the setup, with `recordedRoll(rolls)` handing each command its draws, and reaches the same state the server did; `step` sees each command's before-state and result. `applyPlayed(state, entry)` is one step of it, which is how a client applies each command the server sends.
