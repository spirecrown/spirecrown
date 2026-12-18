import { expect, test } from "@playwright/test";
import type { Page, Request } from "@playwright/test";

const isCount = (request: Request) => new URL(request.url()).pathname === "/api/counts";

/**
 * Has each page in the tab keep the counts it posts in session storage, which the next page can
 * read: Playwright sees no request a page sends as it unloads, though the server gets it.
 */
async function keepCounts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const post = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const address = input instanceof Request ? input.url : String(input);
      if (new URL(address, location.href).pathname === "/api/counts") {
        const bodies = JSON.parse(sessionStorage.getItem("e2e.counts") ?? "[]") as unknown[];
        sessionStorage.setItem("e2e.counts", JSON.stringify([...bodies, init?.body]));
      }
      return post(input, init);
    };
  });
}

/** The counts the pages in the tab kept, first to last. */
async function keptCounts(page: Page): Promise<Record<string, unknown>[]> {
  const bodies = await page.evaluate(() => sessionStorage.getItem("e2e.counts"));
  return (JSON.parse(bodies ?? "[]") as string[]).map(
    (body) => JSON.parse(body) as Record<string, unknown>,
  );
}

/** Every count the page sends from now on. */
function countsOf(page: Page): Request[] {
  const sent: Request[] = [];
  page.on("request", (request) => {
    if (isCount(request)) sent.push(request);
  });
  return sent;
}

test("game counts: Play now counts a game against the computer on Beginner, and leaving the page counts it left", async ({
  page,
}) => {
  await keepCounts(page);
  await page.goto("/");
  const [started] = await Promise.all([
    page.waitForRequest(isCount),
    page.getByRole("link", { name: "Play now" }).click(),
  ]);
  expect(started.postDataJSON()).toEqual({
    event: "game-started",
    mode: "computer",
    level: "beginner",
    ending: "",
    winner: "",
    turns: 0,
  });
  expect((await started.response())?.status()).toBe(204);
  await expect(page.locator(".panel .turn")).toHaveText(/^(South|North) to move$/, {
    timeout: 30_000,
  });

  await page.goto("/team");
  const ended = (await keptCounts(page)).at(-1);
  expect(ended).toMatchObject({
    event: "game-ended",
    mode: "computer",
    level: "beginner",
    ending: "left",
    winner: "",
  });
  expect(ended?.["turns"]).toBeGreaterThanOrEqual(1);
});

test("game counts: a lesson is counted when it starts, and left with its steps done when the page is left", async ({
  page,
}) => {
  await keepCounts(page);
  await page.goto("/play?lesson=moving");
  const lesson = page.locator("section#lesson");
  await expect(lesson.locator(".lesson-count")).toHaveText("Step 1 of 4");
  await page.locator('[data-tile="f9"]').click();
  await expect(lesson.locator(".lesson-count")).toHaveText("Step 2 of 4");
  await page.goto("/team");
  await expect(page.getByRole("button", { name: "Save to my teams" })).toBeVisible();
  expect(await keptCounts(page)).toEqual([
    { event: "lesson-started", mode: "lesson", level: "moving", ending: "", winner: "", turns: 0 },
    {
      event: "lesson-ended",
      mode: "lesson",
      level: "moving",
      ending: "left",
      winner: "",
      turns: 1,
    },
  ]);
});

test("game counts: the new-game dialog alone counts nothing", async ({ page }) => {
  const sent = countsOf(page);
  await page.goto("/play");
  await expect(page.locator("dialog#setup")).toHaveAttribute("open");
  await page.waitForTimeout(2_000);
  await page.goto("/team");
  await expect(page.getByRole("button", { name: "Save to my teams" })).toBeVisible();
  expect(sent).toEqual([]);
});

test("game counts: an online game sends no count from the page", async ({ page }) => {
  const sent = countsOf(page);
  // Review: online play's code arrived after the dialog closed, and the game behind it was counted.
  // Held back, the code can't win that race by chance.
  await page.route(/\/assets\/play-online-[^/]+\.js$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue();
  });
  await page.goto("/play");
  const dialog = page.locator("dialog#setup");
  await expect(dialog).toHaveAttribute("open");
  await dialog.getByLabel("A friend online").check();
  await dialog.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("textbox", { name: /link/i })).toHaveValue(/room=/, {
    timeout: 30_000,
  });
  await page.goto("/team");
  await expect(page.getByRole("button", { name: "Save to my teams" })).toBeVisible();
  expect(sent).toEqual([]);
});

// Review: Escape left the game behind the dialog in play, uncounted.
test("game counts: Escape on the first dialog with A friend online counts the game behind it", async ({
  page,
}) => {
  const sent = countsOf(page);
  await page.goto("/play");
  const dialog = page.locator("dialog#setup");
  await expect(dialog).toHaveAttribute("open");
  await dialog.getByLabel("A friend online").check();
  const [started] = await Promise.all([
    page.waitForRequest(isCount),
    page.keyboard.press("Escape"),
  ]);
  expect(started.postDataJSON()).toEqual({
    event: "game-started",
    mode: "screen",
    level: "",
    ending: "",
    winner: "",
    turns: 0,
  });
  await expect(dialog).not.toHaveAttribute("open");

  // The game is played and counted to its end; the next dialog's Escape counts nothing more.
  await page.getByRole("button", { name: "Hold to surrender" }).click();
  await page.getByRole("button", { name: "Surrender", exact: true }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]?.postDataJSON()).toMatchObject({
    event: "game-ended",
    mode: "screen",
    ending: "surrender",
  });
  await page.getByRole("button", { name: "Play again" }).click();
  await expect(dialog).toHaveAttribute("open");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toHaveAttribute("open");
  await page.waitForTimeout(1_000);
  expect(sent).toHaveLength(2);
});
