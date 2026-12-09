// The seat tokens, from the online plan's interface (web/src/seats.ts):
//   loadToken(storage: Pick<Storage, "getItem">, room: string): string | null
//   saveToken(storage: Storage, room: string, token: string, now: number): void
// kept in `localStorage` under "spirecrown.seats".
import { describe, expect, it } from "vitest";
import { loadToken, saveToken } from "../src/seats";
import { fakeStorage, ROOM, START } from "./helpers";

const KEY = "spirecrown.seats";
const OTHER_ROOM = "0123456789";
const DAY = 24 * 60 * 60 * 1000;

describe("seats: the seat tokens this browser holds", () => {
  // Tests (row 2), seats: "a saved token loads back for its room only".
  it("seats: a saved token loads back for its room only", () => {
    const storage = fakeStorage();
    expect(loadToken(storage, ROOM)).toBeNull();

    saveToken(storage, ROOM, "bm9ydGgtc2VhdA", START);
    expect(loadToken(storage, ROOM)).toBe("bm9ydGgtc2VhdA");
    expect(loadToken(storage, OTHER_ROOM)).toBeNull();

    saveToken(storage, OTHER_ROOM, "c291dGgtc2VhdA", START + 1);
    expect(loadToken(storage, ROOM)).toBe("bm9ydGgtc2VhdA");
    expect(loadToken(storage, OTHER_ROOM)).toBe("c291dGgtc2VhdA");
  });

  // A rematch keeps the room and its seats, and a room gives a seat one token.
  it("seats: saving a room's token again replaces the one it had", () => {
    const storage = fakeStorage();
    saveToken(storage, ROOM, "b2xk", START);
    saveToken(storage, ROOM, "bmV3", START + 1);
    expect(loadToken(storage, ROOM)).toBe("bmV3");
  });

  // What changes, file by file: "Seat tokens in `localStorage` under `spirecrown.seats`".
  // Decision, Privacy: "The client keeps only the seat tokens".
  it("seats: the tokens are kept under spirecrown.seats, and nothing else is stored", () => {
    const storage = fakeStorage();
    saveToken(storage, ROOM, "bm9ydGgtc2VhdA", START);
    expect(storage.length).toBe(1);
    expect(storage.key(0)).toBe(KEY);
    expect(storage.getItem(KEY)).toContain("bm9ydGgtc2VhdA");
  });

  // Tests (row 2), seats: "entries over two days old are pruned". Interface: saveToken "prunes
  // entries over 2 days old".
  it("seats: saving prunes the entries over two days old, and keeps the younger", () => {
    const storage = fakeStorage();
    saveToken(storage, "aaaaaaaaaa", "b2xkZXN0", START);
    saveToken(storage, "bbbbbbbbbb", "eW91bmdlcg", START + 2);

    // One millisecond short of two days after the first: both stay.
    saveToken(storage, ROOM, "bm93", START + 2 * DAY - 1);
    expect(loadToken(storage, "aaaaaaaaaa")).toBe("b2xkZXN0");

    // One millisecond past two days after the first, and still short of it for the second.
    saveToken(storage, OTHER_ROOM, "bGF0ZXI", START + 2 * DAY + 1);
    expect(loadToken(storage, "aaaaaaaaaa")).toBeNull();
    expect(storage.getItem(KEY)).not.toContain("b2xkZXN0");
    expect(loadToken(storage, "bbbbbbbbbb")).toBe("eW91bmdlcg");
    expect(loadToken(storage, ROOM)).toBe("bm93");
    expect(loadToken(storage, OTHER_ROOM)).toBe("bGF0ZXI");
  });
});
