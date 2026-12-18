// How the game pages start: the alert that replaces the loading line when they can't, the
// computer's worker that a game against it starts at once, and the pages without JavaScript.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const PHONE = { width: 412, height: 823 };
const SCREENS = [PHONE, { width: 1350, height: 940 }];

/**
 * Checks that a page whose script can't draw it keeps no room for it, and that no heading stands
 * over a list that won't come.
 */
async function keepsNothingForTheScript(page: Page): Promise<void> {
  const minHeight = await page.locator("main").evaluate((main) => getComputedStyle(main).minHeight);
  expect(minHeight).toBe("0px");
  await expect(page.getByRole("heading", { name: /^(Roster|On the field)$/ })).toHaveCount(0);
}

for (const viewport of SCREENS) {
  test.describe(`on a ${viewport.width} by ${viewport.height} screen`, () => {
    test.use({ viewport });

    for (const path of ["/play", "/team"]) {
      // Review: on the play page the alert shared the board's grid area and was drawn under the
      // board's box, which took the clicks meant for Reload.
      test(`start: when ${path} can't load the rules, its alert's Reload button takes a click and reloads`, async ({
        page,
      }) => {
        await page.route(/\.wasm$/, (route) => route.abort());
        await page.goto(path);
        const reload = page.getByRole("alert").getByRole("button", { name: "Reload" });
        await expect(reload).toBeVisible();
        const box = await reload.boundingBox();
        const center = {
          x: (box?.x ?? 0) + (box?.width ?? 0) / 2,
          y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
        };
        const hit = await page.evaluate(
          ({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.textContent,
          center,
        );
        expect(hit).toBe("Reload");
        // Review: a phone's play page stayed a screen tall, and the team page showed the roster's
        // heading and the field list's with nothing under them.
        await keepsNothingForTheScript(page);
        await Promise.all([page.waitForEvent("load"), page.mouse.click(center.x, center.y)]);
        await expect(page.getByRole("alert").getByRole("button", { name: "Reload" })).toBeVisible();
      });
    }
  });
}

// Review: the worker was made at the computer's first turn, so the play page loaded its code only
// when the computer moved first, and Lighthouse measured one page or the other at random.
test("start: a game against the computer starts its worker at once, when the player moves first too", async ({
  page,
}) => {
  // The first mover is drawn with Math.random; above one half, South, the player's side.
  await page.addInitScript(() => {
    Math.random = () => 0.75;
  });
  await page.goto("/play?opponent=computer&level=easy&side=south&start");
  await expect(page.locator(".panel .turn")).toHaveText("South to move", { timeout: 30_000 });
  await expect.poll(() => page.workers().length).toBe(1);
});

// Review: the lesson's first game started the worker at its team form, and the game's beginning
// ended it before the computer had asked it anything.
test("start: the lessons' first game keeps the worker it started at its team form once the game begins", async ({
  page,
}) => {
  const ended: string[] = [];
  page.on("worker", (worker) => worker.on("close", () => ended.push(worker.url())));
  await page.goto("/play?lesson=first-game");
  await expect.poll(() => page.workers().length).toBe(1);
  const lesson = page.locator("section#lesson");
  const team = lesson.getByRole("group", { name: "Choose 4 units for your team" });
  for (const name of ["Vanguard", "Shade", "Longbow", "Mender"]) {
    await team.getByRole("checkbox", { name }).check();
  }
  await lesson.getByRole("button", { name: "Start the game" }).click();
  await expect(page.locator(".panel .turn")).toHaveText("South to move");
  expect(ended).toEqual([]);
  expect(page.workers()).toHaveLength(1);
});

// The play page loads online play and the lessons only when it shows them, so a connection lost
// after the page loaded can stop them.
for (const [path, chunk, problem] of [
  [
    "/play?arenas",
    "play-online",
    "Online play couldn't load. Check your connection, then try again.",
  ],
  [
    "/play?lesson=moving",
    "play-lesson",
    "The lesson couldn't load. Check your connection, then try again.",
  ],
] as const) {
  test(`start: when ${path} can't load its code, the new-game dialog says so, and Start plays here`, async ({
    page,
  }) => {
    await page.route(new RegExp(`/assets/${chunk}-[^/]+\\.js$`), (route) => route.abort());
    await page.goto(path);
    const dialog = page.locator("dialog#setup");
    await expect(dialog).toHaveAttribute("open");
    await expect(dialog.locator("#setup-note")).toHaveText(problem);
    await dialog.getByLabel("Another player here").check();
    await dialog.getByRole("button", { name: "Start" }).click();
    await expect(page.locator(".panel .turn")).toHaveText(/^(North|South) to move$/);
  });
}

test("start: when Start on A friend online can't load online play, the dialog says so and makes no room", async ({
  page,
}) => {
  const rooms: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/rooms")) rooms.push(request.url());
  });
  await page.route(/\/assets\/play-online-[^/]+\.js$/, (route) => route.abort());
  await page.goto("/play");
  const dialog = page.locator("dialog#setup");
  await expect(dialog).toHaveAttribute("open");
  await dialog.getByLabel("A friend online").check();
  await dialog.getByRole("button", { name: "Start" }).click();
  await expect(dialog.locator("#setup-note")).toHaveText(
    "Online play couldn't load. Check your connection, then try again.",
  );
  await expect(dialog).toHaveAttribute("open");
  expect(rooms).toEqual([]);
  expect(new URL(page.url()).searchParams.has("room")).toBe(false);
});

// Review: "Loading the game…" went as the page's module ran, before the lesson it opens on had loaded.
test("start: the page says it is loading until the lesson its address names is shown", async ({
  page,
}) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/assets\/play-lesson-[^/]+\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/play?lesson=moving");
  await expect(page.getByRole("status").filter({ hasText: "Loading the game…" })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByRole("status").filter({ hasText: "Loading the game…" })).toBeVisible();
  release();
  await expect(page.locator("section#lesson")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Loading the game…" })).toHaveCount(0);
});

for (const viewport of [PHONE, { width: 1280, height: 720 }]) {
  test.describe(`with JavaScript off, on a ${viewport.width} by ${viewport.height} screen`, () => {
    test.use({ javaScriptEnabled: false, viewport });

    // Review: the room kept for the board and the field was blank space with no script to fill
    // it, and on a wide screen it pushed the line saying why to the foot of the window.
    for (const [path, room, line] of [
      ["/play", "#board .board-scroll", "Spirecrown needs JavaScript to play."],
      ["/team", ".field-space", "Spirecrown needs JavaScript to build a team."],
    ] as const) {
      test(`start: ${path} keeps no room for what only a script draws, and says it needs JavaScript near the top`, async ({
        page,
      }) => {
        await page.goto(path);
        expect((await page.locator(room).boundingBox())?.height ?? 0).toBe(0);
        await keepsNothingForTheScript(page);
        // Playwright's text locators skip what is in a <noscript>, so the line is found by its
        // class.
        const said = page.locator(".noscript");
        await expect(said).toHaveText(line);
        expect((await said.boundingBox())?.y ?? Infinity).toBeLessThan(360);
      });
    }
  });
}
