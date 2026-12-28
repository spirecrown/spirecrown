// @vitest-environment jsdom
//
// The picture of a game's final board is put together from sprites drawn ahead of time, in Chrome,
// from the board's own drawing code and the site's CSS. This test fails when either changes
// without the sprites being drawn again. It names the test of the game archive plan it is.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { spritePage, spriteSource, STYLES } from "../scripts/sprite-page";

/** A file of the repository, from the web package's folder. */
function read(path: string): string {
  return readFileSync(`${import.meta.dirname}/../${path}`, "utf8");
}

describe("the picture's sprites", () => {
  // Plan, test 56.
  it("the picture's sprites were drawn from the board as it is now", () => {
    const { source } = JSON.parse(read("../crates/spirecrown-picture/sprites/sprites.json")) as {
      source: string;
    };
    expect(source).toMatch(/^[0-9a-f]{64}$/);
    const now = spriteSource(spritePage(document), STYLES.map(read));
    expect(
      now,
      "The board's drawing changed: run `pnpm --filter @spirecrown/web sprites` and commit the new sprites.",
    ).toBe(source);
  });
});
