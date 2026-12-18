import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { noViolations } from "./axe";
import { arenas, paired, player, quickGame } from "./setup";

/** Both players are in the game the lobby made for them; then they leave. */
async function playing(...pages: Page[]): Promise<void> {
  await paired(...pages);
  for (const page of pages) await page.context().close();
}

test("arenas: the page has no axe-core violations, and none with the player's arena open", async ({
  page,
}) => {
  await arenas(page);
  await noViolations(page);
  await quickGame(page).click();
  await expect(page.getByRole("heading", { name: "Your arena is open" })).toBeFocused();
  await noViolations(page);
});

// Arenas plan, "two browsers find each other": by sitting at an arena, and by Quick game in both.
test("arenas: two browser contexts find each other both ways", async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await quickGame(host).click();
  await guest.getByRole("button", { name: "Sit: Standard turns. Casual." }).click();
  await playing(host, guest);

  const first = await player(browser);
  const second = await player(browser);
  await quickGame(first).click();
  await expect(first.getByRole("heading", { name: "Your arena is open" })).toBeVisible();
  await quickGame(second).click();
  await playing(first, second);
});

// The paired room is gone before the player arrives: back in the arenas once, with one lobby.
test("arenas: a player whose opponent never arrives is back in the arenas, seeking again on one lobby socket", async ({
  browser,
}) => {
  const host = await player(browser);
  const guest = await player(browser);
  await guest.routeWebSocket(/\/api\/rooms\//, (room) => {
    room.onMessage(() => room.send(JSON.stringify({ type: "refused", reason: "no-room" })));
  });
  const lobbies: string[] = [];
  guest.on("websocket", (socket) => {
    if (socket.url().includes("/api/lobby")) lobbies.push(socket.url());
  });
  await quickGame(host).click();
  await guest.getByRole("button", { name: "Sit: Standard turns. Casual." }).click();
  await expect(guest.getByText("Your opponent didn't arrive.")).toBeVisible();
  await expect(guest.getByRole("heading", { name: "Your arena is open" })).toBeFocused();
  await expect(guest.locator("#arenas .connection")).toHaveText("Connected");
  expect(lobbies).toHaveLength(1);
  await host.context().close();
  await guest.context().close();
});
