import { describe, expect, expectTypeOf, it } from "vitest";
import type { Command } from "@spirecrown/engine";
import {
  CLOSE,
  newSeatToken,
  parseClientMessage,
  parseRoomOptions,
  PROTOCOL_VERSION,
  PUSH_SERVICES,
} from "../src/index";
import type { ClientMessage, PlayerCommand } from "../src/index";
import { TEAM, TOKEN } from "./helpers";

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
    ["join", { type: "join", team: TEAM, token: TOKEN }],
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
    [
      "an unknown unit type",
      sent({ type: "join", team: [{ type: "dragon", x: 5, y: 0 }], token: TOKEN }),
    ],
    [
      "a team tile off the board",
      sent({ type: "join", team: [{ type: "knight", x: 11, y: 0 }], token: TOKEN }),
    ],
    [
      "a team tile 2^32 past one on the board",
      sent({ type: "join", team: [{ type: "knight", x: 2 ** 32 + 5, y: 0 }], token: TOKEN }),
    ],
    [
      "a team of 11",
      sent({
        type: "join",
        team: Array.from({ length: 11 }, (_v, x) => ({ type: "knight", x, y: 0 })),
        token: TOKEN,
      }),
    ],
    ["a join with no seat token", sent({ type: "join", team: TEAM })],
    [
      "a join with a seat token one character short",
      sent({ type: "join", team: TEAM, token: TOKEN.slice(1) }),
    ],
    [
      "a join with a seat token in base64, not base64url",
      sent({ type: "join", team: TEAM, token: `+${TOKEN.slice(1)}` }),
    ],
  ])("parseClientMessage refuses %s", (_name, text) => {
    expect(parseClientMessage(text)).toBeNull();
  });

  // Review: a join whose answer was lost took a second seat, so the player draws the token.
  it("newSeatToken draws 16 bytes as 22 base64url characters, which a join may carry", () => {
    const token = newSeatToken((bytes) => new Uint8Array(bytes).fill(0xff));
    expect(token).toBe(`${"_".repeat(21)}w`);
    const message = { type: "join", team: TEAM, token };
    expect(parseClientMessage(sent(message))).toEqual(message);
    expect(newSeatToken((bytes) => crypto.getRandomValues(new Uint8Array(bytes)))).toMatch(
      /^[\w-]{22}$/,
    );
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

describe("push messages", () => {
  const target = { service: "fcm", token: "abc:DEF_1-2" };

  it("push messages carry one target or none", () => {
    for (const service of ["fcm", "apns", "apns-sandbox"]) {
      const message = { type: "push", target: { ...target, service } };
      expect(parseClientMessage(sent(message))).toEqual(message);
    }
    expect(parseClientMessage(sent({ type: "push", target: null }))).toEqual({
      type: "push",
      target: null,
    });
    for (const refused of [
      { ...target, token: "" },
      { ...target, token: "a".repeat(1025) },
      { ...target, token: "abc DEF" },
      { ...target, service: "webpush" },
      { ...target, loud: true },
    ]) {
      expect(parseClientMessage(sent({ type: "push", target: refused })), sent(refused)).toBeNull();
    }
    expect(parseClientMessage(sent({ type: "push", target: null, loud: true }))).toBeNull();
    expect(PUSH_SERVICES).toEqual(["apns", "apns-sandbox", "fcm"]);
  });
});

describe("versions and close codes", () => {
  it("the protocol version is a positive integer", () => {
    expect(Number.isInteger(PROTOCOL_VERSION)).toBe(true);
    expect(PROTOCOL_VERSION).toBeGreaterThanOrEqual(1);
  });

  it("close codes are in the application range and distinct", () => {
    const codes = Object.values(CLOSE);
    for (const code of codes) {
      expect(code).toBeGreaterThanOrEqual(4000);
      expect(code).toBeLessThanOrEqual(4999);
    }
    expect(new Set(codes).size).toBe(codes.length);
  });
});
