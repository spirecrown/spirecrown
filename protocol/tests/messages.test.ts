import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, it } from "vitest";
import * as z from "zod";
import type { Command } from "@spirecrown/engine";
import {
  CLOSE,
  isDaily,
  newSeatToken,
  newToken,
  parseAppToken,
  parseClientMessage,
  parseErrorReport,
  parseLobbyMessage,
  parseRoomOptions,
  parseSignUp,
  PHRASES,
  PROTOCOL_VERSION,
  PUSH_SERVICES,
} from "../src/index";
import type {
  ClientMessage,
  ErrorReport,
  PlayerCommand,
  RatingOutcome,
  ServerMessage,
  TurnTime,
} from "../src/index";
import { roomOptions } from "../src/messages";
import { versioned } from "../src/version";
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

  it("parseErrorReport accepts a report, and refuses anything else", () => {
    const report: ErrorReport = {
      kind: "rejection",
      message: "TypeError: x is undefined",
      stack: "TypeError: x is undefined\n    at f (https://spirecrown.com/assets/play-1a.js:1:40)",
      build: "0123456789ab-dirty",
      page: "/play.html",
    };
    expect(parseErrorReport(sent(report))).toEqual(report);
    for (const text of [
      "{",
      sent({ ...report, loud: true }),
      sent({ ...report, kind: "warning" }),
      sent({ ...report, message: "" }),
      sent({ ...report, message: "x".repeat(501) }),
      sent({ ...report, stack: "x".repeat(4001) }),
      sent({ ...report, page: "/play.html?room=k7m2q9xr4t" }),
      sent({ ...report, page: "play.html" }),
      sent({ ...report, page: "/play\u001b[2J.html" }),
      sent({ ...report, build: "0123 456789ab" }),
    ]) {
      expect(parseErrorReport(text), text.slice(0, 80)).toBeNull();
    }
  });

  it("parseErrorReport cuts queries, control characters, and a game's id a forged report carries", () => {
    const forged = {
      kind: "error",
      message: "at https://spirecrown.com/play.html?room=k7m2q9xr4t",
      stack: "\u001b]0;title\u0007\u001b[2Jat f",
      build: "b",
      page: "/g/k7m2q9xr4t",
    };
    expect(parseErrorReport(sent(forged))).toMatchObject({
      message: "at https://spirecrown.com/play.html",
      stack: "]0;title[2Jat f",
      page: "/g/",
    });
  });

  it("parseClientMessage accepts each of the six phrases by id", () => {
    for (const phrase of PHRASES) {
      const message: ClientMessage = { type: "phrase", phrase };
      expect(parseClientMessage(sent(message))).toEqual(message);
    }
  });

  it("parseClientMessage refuses a phrase not on the list, free text, and any extra field", () => {
    for (const message of [
      { type: "phrase", phrase: "gg" },
      { type: "phrase", phrase: "Good luck" },
      { type: "phrase", phrase: "" },
      { type: "phrase", text: "hi" },
      { type: "phrase", phrase: "thanks", to: "south" },
      { type: "chat", text: "hi" },
    ]) {
      expect(parseClientMessage(sent(message))).toBeNull();
    }
  });

  it("PHRASES holds six ids in the order the page offers them", () => {
    expect(PHRASES).toEqual([
      "good-luck",
      "well-played",
      "good-game",
      "thanks",
      "oops",
      "one-moment",
    ]);
  });

  // Surrender is the one player command without a side: the room supplies the sender's.
  it("PlayerCommand is assignable to the engine's Command", () => {
    expectTypeOf<Exclude<PlayerCommand, { type: "surrender" }>>().toExtend<Command>();
    expectTypeOf<Extract<PlayerCommand, { type: "timeout" }>>().toBeNever();
  });

  // Game archive plan, test 15: the game is in the archive, at /g/<game>. The ratings plan adds
  // what the game did to the ratings, null for a casual game.
  it("the server's archived message names the game", () => {
    expectTypeOf<{ type: "archived"; game: string; ratings: null }>().toExtend<ServerMessage>();
    expectTypeOf<Extract<ServerMessage, { type: "archived" }>>().toEqualTypeOf<{
      type: "archived";
      game: string;
      ratings: RatingOutcome | null;
    }>();
    const archived: ServerMessage = { type: "archived", game: "k7m2q9xr4t", ratings: null };
    expect(archived.type).toBe("archived");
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

  it("an API address carries the version, on the origin given, keeping its other parameters", () => {
    const address = versioned("/api/rooms/k7m2q9xr4t?watch", "https://spirecrown.com");
    expect(address.origin).toBe("https://spirecrown.com");
    expect(address.pathname).toBe("/api/rooms/k7m2q9xr4t");
    expect(address.searchParams.has("watch")).toBe(true);
    expect(address.searchParams.get("v")).toBe(String(PROTOCOL_VERSION));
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

/** A file of the package, by its path from here. */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("the ids, apart from the schemas", () => {
  // The web uses the ids in every game; the schemas, and zod with them, only the server needs.
  it("ids: the package declares no side effects, and the ids import nothing, so a page that uses them loads no schema", () => {
    expect(JSON.parse(read("../package.json"))).toHaveProperty("sideEffects", false);
    expect(read("../src/ids.ts")).not.toMatch(/^import /m);
  });
});

describe("messages and the site's CSP", () => {
  it("messages: zod parses without compiling code, which the site's CSP forbids", () => {
    // ../src/index has imported ../src/messages, which sets this before its schemas.
    expect(z.config().jitless).toBe(true);
  });

  // The package declares no side effects, so a module that parses without importing messages.ts
  // could be bundled without it, and its schemas compiled.
  it("messages: every other module that parses imports messages.ts, which sets this", () => {
    const parsing = readdirSync(new URL("../src/", import.meta.url)).filter(
      (name) => name !== "messages.ts" && read(`../src/${name}`).includes('from "zod"'),
    );
    expect(parsing.length).toBeGreaterThan(0);
    for (const name of parsing)
      expect(read(`../src/${name}`), name).toMatch(/^import \{[^}]*\} from "\.\/messages";/m);
  });
});

describe("the account bodies", () => {
  const challenge = "c".repeat(43);
  const response = { id: "a", rawId: "a", type: "public-key", response: {}, extra: 1 };
  const seat = { room: "k7m2q9xr4t", token: TOKEN };

  // Corrected from the plan, which expected 43 underscores: 256 bits fill 42 characters of six
  // and leave four for the last, padded with two zero bits, which base64url writes as 8.
  it("newToken: the bytes in base64url, and newSeatToken is 16 of them", () => {
    expect(newToken((bytes) => new Uint8Array(bytes).fill(255), 32)).toBe(`${"_".repeat(42)}8`);
    expect(newSeatToken((bytes) => crypto.getRandomValues(new Uint8Array(bytes)))).toMatch(
      /^[\w-]{22}$/,
    );
  });

  it("the account bodies parse exactly", () => {
    const body = { challenge, response, seats: Array.from({ length: 20 }, () => seat) };
    expect(parseSignUp(sent(body))).toEqual(body);
    expect(parseSignUp(sent({ ...body, seats: [...body.seats, seat] }))).toBeNull();
    expect(parseSignUp(sent({ ...body, seats: [{ ...seat, room: "K7M2Q9XR4T" }] }))).toBeNull();
    expect(parseSignUp(sent({ ...body, loud: true }))).toBeNull();
    expect(parseSignUp(sent({ ...body, response: { ...response, type: "password" } }))).toBeNull();
    const verifier = "v".repeat(43);
    expect(parseAppToken(sent({ code: challenge, verifier }))).toEqual({
      code: challenge,
      verifier,
    });
    expect(parseAppToken(sent({ code: challenge, verifier: verifier.slice(1) }))).toBeNull();
  });
});

// The daily games plan's tests 1 and 2, each named by its number.
describe("daily games", () => {
  const TURN_TIMES: TurnTime[] = ["standard", "long", "day", "three-days"];

  // Plan, test 1. A room's message carries a daily room's options; POST /api/rooms and the lobby
  // make live games only.
  it("messages: daily turn times are room options, but not a room to create or a seek", () => {
    for (const turnTime of TURN_TIMES) {
      expect(roomOptions.safeParse({ turnTime }).success, turnTime).toBe(true);
    }
    expect(parseRoomOptions(sent({ turnTime: "day" }))).toBeNull();
    expect(parseRoomOptions(sent({ turnTime: "long" }))).toEqual({ turnTime: "long" });
    const seek = { type: "seek", options: { turnTime: "day", rated: false } };
    expect(parseLobbyMessage(sent(seek))).toBeNull();
    expect(TURN_TIMES.filter(isDaily)).toEqual(["day", "three-days"]);
  });

  // Plan, test 2.
  it("messages: cancel is a client message with nothing more", () => {
    expect(parseClientMessage(sent({ type: "cancel" }))).toEqual({ type: "cancel" });
    expect(parseClientMessage(sent({ type: "cancel", room: "x" }))).toBeNull();
  });
});
