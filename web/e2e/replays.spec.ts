import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { noViolations } from "./axe";
import { played, result } from "./setup";

const START = "Start, before the first command";
const END = "End, after command 5 of 5";

/** The log of `played`'s game: its five commands, and North's units leaving at the surrender. */
const LOG = [
  "South Vanguard moves from f9 to f6.",
  "South's turn ends.",
  "North Vanguard moves from f3 to f5.",
  "North Vanguard at f5 attacks f6.",
  "South Vanguard at f6 takes 17 damage.",
  "North Mender at f1 is destroyed.",
  "North Hexer at c2 is destroyed.",
  "North Flamecaster at d2 is destroyed.",
  "North Flamecaster at h2 is destroyed.",
  "North Mesmer at i2 is destroyed.",
  "North Shade at b3 is destroyed.",
  "North Vanguard at e3 is destroyed.",
  "North Vanguard at f5 is destroyed.",
  "North Vanguard at g3 is destroyed.",
  "North Longbow at j3 is destroyed.",
  "South wins: North surrendered.",
];

/** The games listed in My games. */
const games = (page: Page) =>
  page.locator("main li").filter({ has: page.locator('a[href^="#g="]') });
const slider = (page: Page) => page.getByRole("slider", { name: "Position in the game" });
const control = (page: Page, name: string) =>
  page.getByRole("group", { name: "Replay" }).getByRole("button", { name, exact: true });
const logLines = (page: Page) =>
  page.getByRole("heading", { name: "Log", exact: true }).locator("xpath=..").locator("ol li");
const outcome = (page: Page) => page.getByRole("heading", { name: "South wins", level: 2 });
/** The polite live region that says this. */
const saying = (page: Page, words: string) =>
  page.locator('[aria-live="polite"], [role="status"]').filter({ hasText: words });

/** `played`'s game, played at one screen and kept: the result dialog says so. */
async function kept(page: Page): Promise<void> {
  await played(page);
  await expect(result(page).getByText("Saved in My games.")).toBeVisible();
}

/** My games, listing this many games. */
async function listing(page: Page, count: number): Promise<void> {
  await page.goto("/games");
  await expect(page.getByRole("heading", { name: "My games", level: 1 })).toBeVisible();
  await expect(games(page)).toHaveCount(count);
}

/** The replay of the one game kept, open at its end. */
async function replaying(page: Page): Promise<void> {
  await kept(page);
  await listing(page, 1);
  await games(page).getByRole("link").click();
  await expect(outcome(page)).toBeVisible();
  await expect(slider(page)).toHaveAttribute("aria-valuetext", END);
}

/** Presses `key` until `target` has the focus, as a player without a pointer reaches it. */
async function pressTo(page: Page, target: Locator, key: "Tab" | "Shift+Tab"): Promise<void> {
  for (let presses = 0; presses < 40; presses += 1) {
    await page.keyboard.press(key);
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error(`${key} never reached it`);
}

/** Checks that the page is no wider than the screen (WCAG 1.4.10). */
async function reflows(page: Page): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

// Replays plan, test 55: "row 28's game (South's f9 to f6, End turn; North's f3 to f5, attack f6,
// hold to surrender), then the dialog's "Saved in My games."; open the link's page: one game
// listed, "South wins"; open it: "End, after command 5 of 5", First then Forward reads the first
// command's line in the live region."
test("replays: a finished game is in My games and replays to its last position", async ({
  page,
}) => {
  await kept(page);
  const watch = result(page).getByRole("link", { name: "Watch the replay (opens in a new tab)" });
  await expect(watch).toHaveAttribute("href", /^\/games#g=.+/);
  const [replay] = await Promise.all([page.waitForEvent("popup"), watch.click()]);

  // The link opens the game's own replay, with its title and the focus on its heading.
  await expect(replay).toHaveTitle("Replay of a Spirecrown game");
  await expect(outcome(replay)).toBeFocused();
  await replay.getByRole("link", { name: "Back to My games" }).click();
  await expect(replay).toHaveTitle("My Spirecrown games");
  await expect(replay.getByRole("heading", { name: "My games", level: 1 })).toBeFocused();
  await expect(games(replay)).toHaveCount(1);
  await expect(games(replay)).toContainText(/Two players at one screen\.\s*2 turns\./);

  await games(replay)
    .getByRole("link", { name: /^South wins, / })
    .click();
  await expect(outcome(replay)).toBeFocused();
  await expect(replay.getByText(END, { exact: true }).first()).toBeVisible();
  await expect(slider(replay)).toHaveAttribute("aria-valuetext", END);
  await expect(logLines(replay)).toHaveText(LOG);
  await expect(replay.getByRole("heading", { name: "Game summary" })).toBeVisible();

  await control(replay, "First").click();
  await expect(slider(replay)).toHaveAttribute("aria-valuetext", START);
  await expect(logLines(replay)).toHaveCount(0);
  await control(replay, "Forward").click();
  // The one region that reads the step says the command's line, and nothing else.
  await expect(saying(replay, LOG[0] ?? "")).toHaveText(LOG[0] ?? "");
  await expect(logLines(replay)).toHaveText(LOG.slice(0, 1));
  await expect(replay.locator('[role="gridcell"][data-tile="f6"]')).toHaveAttribute(
    "aria-label",
    /South Vanguard/,
  );
});

// Review: the game behind the first new-game dialog, which the page counts as a game at one
// screen, wasn't kept.
test("replays: the game behind the new-game dialog is kept too", async ({ page }) => {
  await played(page, true);
  await expect(result(page).getByText("Saved in My games.")).toBeVisible();
  await listing(page, 1);
  await expect(games(page)).toContainText(/Two players at one screen\.\s*2 turns\./);
});

// Review: code that keeps games and couldn't load left the dialog silent and the error unhandled.
test("replays: a game whose keeping code can't load says it couldn't be saved", async ({
  page,
}) => {
  await page.route(/\/assets\/keep-game-[^/]*\.js$/, (route) => route.abort());
  await played(page);
  await expect(
    result(page).getByText("This game couldn't be saved in this browser, so it has no replay."),
  ).toBeVisible();
});

// Replays plan, test 56: "after test 55's game, reload `/games`: the game is listed
// (IndexedDB, not memory)."
test("replays: a kept game is still there after a reload", async ({ page }) => {
  await kept(page);
  await listing(page, 1);
  await page.reload();
  await expect(games(page)).toHaveCount(1);
  await expect(games(page).getByRole("link", { name: /^South wins, / })).toBeVisible();
});

// Replays plan, test 57: "Download (Playwright's `download` event), Delete it, then set the saved
// file on "Open a game file": the replay shows the same position line and log." The dialog:
// "focus on "Keep it"; Escape keeps it".
test("replays: a downloaded file opens again as the same game", async ({ page }, testInfo) => {
  await replaying(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download the game file" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^spirecrown-\d{4}-\d{2}-\d{2}-\d{4}\.txt$/);
  const file = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(file);

  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Delete this game" }).click();
  await expect(dialog.getByRole("heading", { name: "Delete this game?" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Keep it" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(outcome(page)).toBeVisible();

  await page.getByRole("button", { name: "Delete this game" }).click();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(saying(page, "Game deleted.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "My games", level: 1 })).toBeFocused();
  await expect(games(page)).toHaveCount(0);

  await page.getByLabel("Open a game file").setInputFiles(file);
  await expect(outcome(page)).toBeFocused();
  await expect(page).toHaveURL(/\/games#g=.+/);
  await expect(page.getByText(/^Imported\. /)).toBeVisible();
  await expect(slider(page)).toHaveAttribute("aria-valuetext", END);
  await expect(logLines(page)).toHaveText(LOG);
});

// Replays plan, test 58: "read the link field, open it in a new context: the heading and log
// match; Keep, then `/games` lists one imported game."
test("replays: a replay link opens the game in a fresh browser context, and Keep keeps it", async ({
  page,
  browser,
}) => {
  await replaying(page);
  const field = page.getByLabel("Link to this replay");
  await expect(field).toHaveValue(/\/games#r=[\w-]+$/);
  const link = await field.inputValue();

  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto(link);
  await expect(other).toHaveTitle("Replay of a Spirecrown game");
  await expect(outcome(other)).toBeFocused();
  await expect(other.getByText(/^Opened from a link\.\s*2 turns\.$/)).toBeVisible();
  await expect(slider(other)).toHaveAttribute("aria-valuetext", END);
  await expect(logLines(other)).toHaveText(LOG);
  await expect(other.getByRole("button", { name: "Delete this game" })).toHaveCount(0);

  await other.getByRole("button", { name: "Keep in My games" }).click();
  await expect(saying(other, "Kept in My games.")).toBeVisible();
  await expect(other).toHaveURL(/\/games#g=.+/);
  await expect(other.getByRole("button", { name: "Keep in My games" })).toHaveCount(0);
  await expect(other.getByRole("button", { name: "Delete this game" })).toBeVisible();

  await other.goto(new URL("/games", link).href);
  await expect(games(other)).toHaveCount(1);
  await expect(games(other)).toContainText(/Imported\.\s*2 turns\./);
  await context.close();
});

// Replays plan, test 59: "from the list: Tab to the game's link, Enter, Tab to First, Enter, Tab
// to Forward, Enter twice: "Command 2 of 5, turn …"; the slider moves with ArrowRight and End."
test("replays: My games and the replay are used from the keyboard alone", async ({ page }) => {
  await kept(page);
  await listing(page, 1);
  await expect(page.getByRole("heading", { name: "My games", level: 1 })).toBeFocused();

  await pressTo(page, games(page).getByRole("link"), "Tab");
  await page.keyboard.press("Enter");
  await expect(outcome(page)).toBeFocused();
  await expect(slider(page)).toHaveAttribute("aria-valuetext", END);

  await pressTo(page, control(page, "First"), "Tab");
  await page.keyboard.press("Enter");
  await expect(slider(page)).toHaveAttribute("aria-valuetext", START);
  // First can do no more, and it keeps the focus all the same.
  await expect(control(page, "First")).toBeFocused();
  await pressTo(page, control(page, "Forward"), "Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(slider(page)).toHaveAttribute("aria-valuetext", /^Command 2 of 5, turn [12]$/);
  await expect(logLines(page)).toHaveText(LOG.slice(0, 2));

  // The slider comes before the buttons. The third command is North's move, in turn 2.
  await pressTo(page, slider(page), "Shift+Tab");
  await page.keyboard.press("ArrowRight");
  await expect(slider(page)).toHaveAttribute("aria-valuetext", "Command 3 of 5, turn 2");
  await expect(logLines(page)).toHaveText(LOG.slice(0, 3));
  await page.keyboard.press("End");
  await expect(slider(page)).toHaveAttribute("aria-valuetext", END);
  await page.keyboard.press("Home");
  await expect(slider(page)).toHaveAttribute("aria-valuetext", START);
});

// Replays plan, test 60: "`WCAG_22_AA`, the list, the replay, and the delete dialog."
test("replays: My games and the replay have no axe-core violations, in light and in dark", async ({
  page,
}) => {
  await kept(page);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await listing(page, 1);
    await noViolations(page);

    await games(page).getByRole("link").click();
    await expect(outcome(page)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Game summary" })).toBeVisible();
    await noViolations(page);

    await page.getByRole("button", { name: "Delete this game" }).click();
    await expect(page.getByRole("heading", { name: "Delete this game?" })).toBeVisible();
    await noViolations(page);
    await page.getByRole("dialog").getByRole("button", { name: "Keep it" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  }
});

// Replays plan, test 61: "at 320 by 568, `scrollWidth` at most `clientWidth` on the list and the
// replay (WCAG 1.4.10)."
test("replays: on a small screen the replay reflows", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await kept(page);
  await listing(page, 1);
  await reflows(page);

  await games(page).getByRole("link").click();
  await expect(outcome(page)).toBeVisible();
  await expect(logLines(page)).toHaveText(LOG);
  await reflows(page);
});
