import { describe, expect, expectTypeOf, it } from "vitest";
import type { Command } from "@spirecrown/engine";
import { parseClientMessage, parseRoomOptions } from "../src/index";
import type { ClientMessage, PlayerCommand } from "../src/index";
import { TEAM } from "./helpers";

const move = { type: "move", unit: "n7", to: { x: 4, y: 3 } };

function sent(message: unknown): string {
  return JSON.stringify(message);
}

function commandWith(command: unknown): string {
  return sent({ type: "command", command, at: 0 });
}

describe("the messages a client may send", () => {
  it.each<[string, ClientMessage]>([
    ["hello with no seat yet", { type: "hello", token: null }],
    ["hello with a seat token", { type: "hello", token: "q3Zc8xN1" }],
    ["join", { type: "join", team: TEAM }],
    [
      "command",
      { type: "command", command: { type: "move", unit: "n7", to: { x: 4, y: 3 } }, at: 0 },
    ],
    ["rematch", { type: "rematch" }],
  ])("parseClientMessage accepts a valid %s", (_name, message) => {
    expect(parseClientMessage(sent(message))).toEqual(message);
  });

  it("parseClientMessage accepts a surrender that names no side", () => {
    const message: ClientMessage = { type: "command", command: { type: "surrender" }, at: 3 };
    expect(parseClientMessage(sent(message))).toEqual(message);
  });

  it.each<[string, string]>([
    ["text that is not JSON", "{"],
    ["an unknown type", sent({ type: "dance" })],
    ["an unknown field on a message", sent({ type: "rematch", loud: true })],
    ["an unknown field on a command", commandWith({ type: "pass", loud: true })],
    ["a command with no `at`", sent({ type: "command", command: { type: "pass" } })],
    ["a timeout command", commandWith({ type: "timeout" })],
    ["a surrender naming a side", commandWith({ type: "surrender", side: "north" })],
    ["a tile off the board", commandWith({ ...move, to: { x: 11, y: 3 } })],
    ["a tile with a negative coordinate", commandWith({ ...move, to: { x: 4, y: -1 } })],
    ["a tile that is not an integer", commandWith({ ...move, to: { x: 4.5, y: 3 } })],
    // Review: the engine's isTile once read 2^32 + 4 as 4, and the server then threw on it.
    ["a tile 2^32 past one on the board", commandWith({ ...move, to: { x: 2 ** 32 + 4, y: 3 } })],
    ["a tile at -0.5", commandWith({ ...move, to: { x: -0.5, y: 3 } })],
    ["a tile at 10.5", commandWith({ ...move, to: { x: 4, y: 10.5 } })],
    [
      "a tile at infinity",
      commandWith({ ...move, to: { x: 4, y: 3 } }).replace('"x":4', '"x":1e999'),
    ],
    ["a tile at NaN, which JSON sends as null", commandWith({ ...move, to: { x: NaN, y: 3 } })],
    ["a unit id with a bad side", commandWith({ ...move, unit: "x7" })],
    ["a unit id in capitals", commandWith({ ...move, unit: "N7" })],
    ["a unit id with no number", commandWith({ ...move, unit: "n" })],
    ["a unit id with three digits", commandWith({ ...move, unit: "n123" })],
    ["an unknown unit type", sent({ type: "join", team: [{ type: "dragon", x: 5, y: 0 }] })],
    ["a team tile off the board", sent({ type: "join", team: [{ type: "knight", x: 11, y: 0 }] })],
    [
      "a team tile 2^32 past one on the board",
      sent({ type: "join", team: [{ type: "knight", x: 2 ** 32 + 5, y: 0 }] }),
    ],
    [
      "a team of 11",
      sent({
        type: "join",
        team: Array.from({ length: 11 }, (_v, x) => ({ type: "knight", x, y: 0 })),
      }),
    ],
  ])("parseClientMessage refuses %s", (_name, text) => {
    expect(parseClientMessage(text)).toBeNull();
  });

  it("parseRoomOptions accepts a turn time, and refuses anything else", () => {
    expect(parseRoomOptions(sent({ turnTime: "long" }))).toEqual({ turnTime: "long" });
    for (const text of ["{", sent({ turnTime: "slow" }), sent({ turnTime: "long", loud: true })]) {
      expect(parseRoomOptions(text)).toBeNull();
    }
  });

  // Surrender is the one player command without a side: the room supplies the sender's.
  it("PlayerCommand is assignable to the engine's Command", () => {
    expectTypeOf<Exclude<PlayerCommand, { type: "surrender" }>>().toExtend<Command>();
    expectTypeOf<Extract<PlayerCommand, { type: "timeout" }>>().toBeNever();
  });
});
