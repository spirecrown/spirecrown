import { describe, expect, it } from "vitest";
import { isRoomId, isSeekId, newRoomId, newSeekId, parseLobbyMessage } from "../src/index";
import type { LobbyClientMessage } from "../src/index";

describe("the lobby's messages", () => {
  it("parseLobbyMessage accepts one valid seek, sit, and cancel", () => {
    const messages: LobbyClientMessage[] = [
      { type: "seek", options: { turnTime: "long", rated: false } },
      { type: "sit", seek: "7mq2k9xr" },
      { type: "cancel" },
    ];
    for (const message of messages) {
      expect(parseLobbyMessage(JSON.stringify(message))).toEqual(message);
    }
  });

  it("parseLobbyMessage refuses unknown types, unknown fields, bad options, and a bad seek id", () => {
    const texts = [
      { type: "chat" },
      { type: "seek", options: { turnTime: "standard" }, name: "Ana" },
      { type: "seek", options: { turnTime: "blitz" } },
      { type: "sit", seek: "7MQ2K9XR" },
      { type: "sit", seek: "7mq2k9xr4" },
    ].map((message) => JSON.stringify(message));
    for (const text of [...texts, "{"]) expect(parseLobbyMessage(text)).toBeNull();
  });

  // Ratings plan, test 3: a rated seek is a choice the player makes, and Long turns can't be rated.
  it("a seek's options say whether it is rated, and only Standard turns can be", () => {
    const seek = (options: object) => JSON.stringify({ type: "seek", options });
    for (const options of [
      { turnTime: "standard", rated: true },
      { turnTime: "standard", rated: false },
      { turnTime: "long", rated: false },
    ]) {
      expect(parseLobbyMessage(seek(options))).toEqual({ type: "seek", options });
    }
    for (const options of [
      { turnTime: "long", rated: true },
      { turnTime: "standard" },
      { turnTime: "standard", rated: "yes" },
      { rated: true },
    ]) {
      expect(parseLobbyMessage(seek(options)), JSON.stringify(options)).toBeNull();
    }
  });

  it("newSeekId gives 8 characters that isSeekId accepts, and newRoomId still gives 10", () => {
    // Every byte from 0 to 255 starts one draw, so every character of the alphabet comes up.
    for (let first = 0; first < 256; first++) {
      const random = (bytes: number) =>
        Uint8Array.from({ length: bytes }, (_v, index) => (first + index) % 256);
      const seek = newSeekId(random);
      const room = newRoomId(random);
      expect(seek).toMatch(/^[0-9a-hjkmnp-tv-z]{8}$/);
      expect(room).toMatch(/^[0-9a-hjkmnp-tv-z]{10}$/);
      expect([isSeekId(seek), isRoomId(room), isSeekId(room), isRoomId(seek)]).toEqual([
        true,
        true,
        false,
        false,
      ]);
    }
  });
});
