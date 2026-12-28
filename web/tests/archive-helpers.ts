// A finished game as the archive answers it, for the tests of the game's page and of its viewer.
import { RULES_VERSION } from "@spirecrown/engine";
import { applyPlayed, commitTo, GUEST_GAME_DAYS, newSeed } from "@spirecrown/protocol";
import type { ArchivedGame, GameListing, Played } from "@spirecrown/protocol";
import { DUEL, playLocal, setupOf } from "../../protocol/tests/helpers";
import { ROOM } from "./helpers";

/** A game id. Ids of games and of rooms are drawn alike, so the room's stands in. */
export const GAME = ROOM;
export const ENDED = Date.UTC(2026, 11, 10, 12);

const SEED = newSeed((bytes) => new Uint8Array(bytes).fill(7));
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * keltz against a guest: twenty seeded commands of the duel, their rolls drawn from the seed, and
 * then South's surrender. A guest game, kept for 30 days, with the 42 turns of the plan's example,
 * and so one that changed no rating.
 */
export function archivedGame(over: Partial<ArchivedGame> = {}): ArchivedGame {
  const setup = setupOf(DUEL, DUEL);
  const played = playLocal(setup, SEED, 20);
  const end: Played = { by: "south", command: { type: "surrender", side: "south" }, rolls: [] };
  const final = applyPlayed(played.state, end).state;
  if (!final.result) throw new Error("the surrender did not end the game");
  return {
    id: GAME,
    endedAt: ENDED,
    keptUntil: ENDED + GUEST_GAME_DAYS * DAY_MS,
    rules: RULES_VERSION,
    turnTime: "standard",
    turns: 42,
    players: { north: { kind: "account", name: "keltz" }, south: { kind: "guest" } },
    setup,
    seed: SEED,
    commitment: commitTo(SEED),
    record: [...played.record, end],
    final,
    result: final.result,
    ratings: null,
    tournament: null,
    ...over,
  };
}

/**
 * A game as an account's history lists it: won against a guest as North, on 10 December 2026, and
 * so one that changed no rating.
 */
export function listing(over: Partial<GameListing> = {}): GameListing {
  return {
    id: GAME,
    endedAt: ENDED,
    side: "north",
    opponent: { kind: "guest" },
    outcome: "won",
    turns: 42,
    turnTime: "standard",
    rating: null,
    ...over,
  };
}
