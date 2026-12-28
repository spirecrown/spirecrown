// The seat tokens, from the online plan's interface (web/src/seats.ts):
//   loadToken(storage: Pick<Storage, "getItem">, room: string): string | null
//   saveToken(storage: Storage, room: string, token: string, now: number): void
// kept in `localStorage` under "spirecrown.seats".
import { describe, expect, it } from "vitest";
import { CLAIM_SEATS } from "@spirecrown/protocol/sign-up";
import { heldSeats, loadMuted, loadToken, saveMuted, saveToken } from "../src/seats";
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
    saveMuted(storage, ROOM, true, START);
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

  // Quick-phrases plan: "The mute holds for the room ... It is stored with the room's seat token,
  // in `spirecrown.seats`, and pruned with it after two days."
  it("seats: a mute is kept for its room only, beside its token", () => {
    const storage = fakeStorage();
    saveToken(storage, ROOM, "bm9ydGgtc2VhdA", START);
    saveToken(storage, OTHER_ROOM, "c291dGgtc2VhdA", START);
    expect(loadMuted(storage, ROOM)).toBe(false);
    saveMuted(storage, ROOM, true, START + 1);
    expect(loadMuted(storage, ROOM)).toBe(true);
    expect(loadMuted(storage, OTHER_ROOM)).toBe(false);
    expect(loadToken(storage, ROOM)).toBe("bm9ydGgtc2VhdA");
    saveMuted(storage, ROOM, false, START + 2);
    expect(loadMuted(storage, ROOM)).toBe(false);
  });

  it("seats: saving the token again keeps the mute", () => {
    const storage = fakeStorage();
    saveToken(storage, ROOM, "b2xk", START);
    saveMuted(storage, ROOM, true, START);
    saveToken(storage, ROOM, "bmV3", START + 1);
    expect(loadMuted(storage, ROOM)).toBe(true);
    expect(loadToken(storage, ROOM)).toBe("bmV3");
  });

  it("seats: a mute is pruned with its room after two days", () => {
    const storage = fakeStorage();
    saveToken(storage, ROOM, "b2xk", START);
    saveMuted(storage, ROOM, true, START);
    saveToken(storage, OTHER_ROOM, "bmV3", START + 2 * DAY + 1);
    expect(loadMuted(storage, ROOM)).toBe(false);
    expect(loadToken(storage, ROOM)).toBeNull();
  });

  // What fails: "The browser won't store ... the mute holds as long as the page." Storage that
  // throws stores nothing and throws nothing.
  it("seats: a mute the browser won't keep is not stored, and nothing throws", () => {
    const blocked = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(() => saveMuted(blocked, ROOM, true, START)).not.toThrow();
  });

  // Review: a device that holds a daily seat by its account alone has no token, and its mute was
  // not kept.
  it("seats: a mute with no token is kept, pruned after two days, and claims no seat", () => {
    const storage = fakeStorage();
    saveMuted(storage, ROOM, true, START);
    expect(loadMuted(storage, ROOM)).toBe(true);
    expect(loadToken(storage, ROOM)).toBeNull();
    expect(heldSeats(storage)).toEqual([]);
    saveToken(storage, OTHER_ROOM, "bmV3", START + 2 * DAY + 1);
    expect(loadMuted(storage, ROOM)).toBe(false);
  });

  it("seats: an entry whose mute isn't true or false is left out", () => {
    const storage = fakeStorage();
    storage.setItem(KEY, JSON.stringify({ [ROOM]: { token: "b2xk", at: START, muted: "yes" } }));
    expect(loadToken(storage, ROOM)).toBeNull();
    expect(loadMuted(storage, ROOM)).toBe(false);
  });
});

describe("seats: what a sign-up claims", () => {
  it("seats: heldSeats gives the tokens as stored, newest first, at most twenty", () => {
    const storage = fakeStorage();
    expect(heldSeats(storage)).toEqual([]);
    for (let each = 0; each < CLAIM_SEATS + 1; each++) {
      saveToken(storage, `room${String(each).padStart(6, "0")}`, `token${each}`, START + each);
    }
    const seats = heldSeats(storage);
    expect(CLAIM_SEATS).toBe(20);
    expect(seats).toHaveLength(CLAIM_SEATS);
    expect(seats[0]).toEqual({ room: "room000020", token: "token20" });
    expect(seats.at(-1)).toEqual({ room: "room000001", token: "token1" });
  });
});
