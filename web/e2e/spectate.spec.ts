import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { noViolations } from "./axe";
import { paired, player, quickGame } from "./setup";

// Spectate plan: two players are paired in the arenas, and a third finds their game under Live
// games and watches it.
test("spectate: a third browser watches an arena game live", async ({ browser }) => {
  const first = await player(browser);
  const second = await player(browser);
  await quickGame(first).click();
  await expect(first.getByRole("heading", { name: "Your arena is open" })).toBeVisible();
  await quickGame(second).click();
  await paired(first, second);

  // The lobby lists the game once its room has reported it, by the next counts at the latest.
  // Other tests' arena games may be listed too, so the link is the one to this pair's room.
  const room = new URL(first.url()).searchParams.get("room");
  const watcher = await player(browser);
  const link = watcher.locator(`#arenas a.watch[href$="?watch=${room}"]`);
  await expect(link).toHaveText("Watch: Standard turns. Casual.", { timeout: 15_000 });
  await link.click();
  await expect(watcher.locator("#seat")).toHaveText("You are watching");
  await expect(watcher.locator('main[data-screen="playing"]')).toBeVisible();
  const grid = watcher.locator('[role="grid"]');
  await expect(grid).toHaveAttribute("aria-label", "Board, seen from South's side");
  // Lichess's f: the spectator turns the board by key or by the toggle.
  await watcher.keyboard.press("f");
  await expect(grid).toHaveAttribute("aria-label", "Board, seen from North's side");
  const flip = watcher.getByRole("button", { name: "Flip board" });
  await expect(flip).toHaveAttribute("aria-pressed", "true");
  await flip.click();
  await expect(grid).toHaveAttribute("aria-label", "Board, seen from South's side");

  // The side to move ends its turn, and the spectator's log has the line.
  const endTurn = (page: Page) => page.getByRole("button", { name: "End turn" });
  let mover: Page | undefined;
  await expect
    .poll(async () => {
      for (const page of [first, second]) {
        if ((await endTurn(page).getAttribute("aria-disabled")) === "false") mover = page;
      }
      return mover !== undefined;
    })
    .toBe(true);
  if (!mover) throw new Error("neither player can move");
  const lines = watcher.locator("#log li");
  const before = await lines.count();
  await endTurn(mover).click();
  await expect(lines).toHaveCount(before + 1);
  await expect(mover.locator("#watchers")).toHaveText("1 spectator");

  for (const colorScheme of ["light", "dark"] as const) {
    await watcher.emulateMedia({ colorScheme });
    await noViolations(watcher);
  }
  for (const page of [first, second, watcher]) await page.context().close();
});
