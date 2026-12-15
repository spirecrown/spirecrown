// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { opensNewGame, readVisit, setAddress } from "../src/address";
import { ROOM } from "./helpers";

const address = () => `${location.pathname}${location.search}${location.hash}`;

describe("address: the page's address", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    history.replaceState(null, "", "/");
  });

  // Review (online): a game at this screen, or a broken link, dropped ?speed=30 with the room.
  it("address: taking the room out of the address keeps the rest of it", () => {
    history.replaceState(null, "", `/play?speed=30&room=${ROOM}#team=x`);
    setAddress({ room: null });
    expect(address()).toBe("/play?speed=30#team=x");
  });

  it("address: setAddress sets and removes parameters and keeps the rest", () => {
    history.replaceState(null, "", "/play?speed=30&level=easy#t=X");
    setAddress({ room: "abc", level: null });
    expect(address()).toBe("/play?speed=30&room=abc#t=X");
  });

  // Arenas plan: the room and the arenas take each other's place, and the arenas' flag stays bare.
  it("address: the room and the arenas take each other's place in the address, keeping the rest", () => {
    history.replaceState(null, "", "/play?speed=30&arenas#team=x");
    setAddress({ room: ROOM, arenas: null });
    expect(address()).toBe(`/play?speed=30&room=${ROOM}#team=x`);
    setAddress({ room: null, arenas: "" });
    expect(address()).toBe("/play?speed=30&arenas#team=x");
  });

  it("address: setAddress leaves history alone when nothing changes", () => {
    history.replaceState(null, "", "/play?speed=30#t=X");
    const replace = vi.spyOn(history, "replaceState");
    setAddress({ room: null });
    expect(replace).not.toHaveBeenCalled();
  });

  // Performance budgets: start.ts kept its own list of what an address names, which a new kind of
  // address added to play.ts alone would have left offering the lessons over it.
  it("address: readVisit reads the room, the game to watch, the arenas, and the lesson, and only a visit naming none opens the new-game dialog", () => {
    expect(readVisit(`?room=${ROOM}&watch=x&arenas&lesson=moving&speed=30`)).toEqual({
      room: ROOM,
      watch: "x",
      arenas: "",
      lesson: "moving",
    });
    for (const search of [`?room=${ROOM}`, "?watch=bad", "?arenas", "?lesson=none"]) {
      expect(opensNewGame(readVisit(search)), search).toBe(false);
    }
    for (const search of ["", "?opponent=computer&level=beginner&side=south&start", "?speed=30"]) {
      expect(opensNewGame(readVisit(search)), search).toBe(true);
    }
  });
});
