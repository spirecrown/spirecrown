import { expect, test } from "@playwright/test";
import type { Browser, Locator, Page } from "@playwright/test";
import { arenas, quickGame } from "./setup";

// Run on the phone projects in playwright.config.ts, upright and on their side.

const turn = (page: Page) => page.locator(".panel .turn");
const board = (page: Page) => page.locator("svg.board:not(.field)");
const zoom = (page: Page) => page.getByRole("button", { name: "Larger board" });

/** The screens a player reaches on a phone, each opened and ready. */
const SCREENS = {
  "the home page": async (page) => {
    await page.goto("/");
  },
  "the new-game dialog": async (page) => {
    await page.goto("/play.html?opponent=computer");
    await expect(page.locator("dialog#setup")).toHaveAttribute("open");
  },
  "a game against the computer": async (page) => {
    await page.goto("/play.html?opponent=computer&level=easy&side=south&start");
    await expect(turn(page)).toBeVisible({ timeout: 30_000 });
  },
  "the team builder": async (page) => {
    await page.goto("/team.html");
    await expect(page.locator("svg.field")).toBeVisible();
  },
} satisfies Record<string, (page: Page) => Promise<void>>;

/**
 * The screens with a board beside the panel, each opened and ready. The arenas are answered in
 * the browser, so that no other test's player sits at the arena. An online game shows each side's
 * phrase above or below the board, and its friend plays from a browser context of their own.
 */
const GAMES = {
  "a game against the computer": SCREENS["a game against the computer"],
  "a lesson": async (page) => {
    await page.goto("/play.html?lesson=moving");
    await expect(turn(page)).toBeVisible({ timeout: 30_000 });
  },
  "a game against the computer while the player's arena waits": async (page) => {
    await page.routeWebSocket(/\/api\/lobby/, (lobby) => {
      const counts = { players: 1, games: 0 };
      lobby.send(
        JSON.stringify({ type: "lobby", seeks: [], yours: null, counts, live: [], you: null }),
      );
      lobby.onMessage((message) => {
        const { type, options } = JSON.parse(String(message));
        if (type === "seek") {
          lobby.send(
            JSON.stringify({ type: "seeking", seek: { id: "seat0001", options, player: null } }),
          );
        }
      });
    });
    await arenas(page);
    await quickGame(page).tap();
    await page.getByRole("button", { name: "Play the computer while you wait" }).tap();
    await expect(page.locator('main[data-screen="arenas-waiting"]')).toBeVisible();
    await expect(turn(page)).toBeVisible({ timeout: 30_000 });
  },
  "an online game": async (page, browser) => {
    await page.goto("/play.html?opponent=online");
    const setup = page.locator("dialog#setup");
    await setup.getByRole("button", { name: "Start" }).tap();
    const link = page.getByRole("textbox", { name: /link/i });
    await expect(link).toHaveValue(/room=/, { timeout: 30_000 });
    const friend = await (await browser.newContext()).newPage();
    await friend.goto(await link.inputValue());
    await friend.getByRole("button", { name: "Join" }).click();
    await expect(turn(page)).toHaveText(/to move/, { timeout: 30_000 });
    await expect(page.locator(".said-near")).toBeVisible();
  },
} satisfies Record<string, (page: Page, browser: Browser) => Promise<void>>;

// The friend's context, which the test's own outlives.
test.afterEach(async ({ browser, page }) => {
  for (const context of browser.contexts()) {
    if (context !== page.context()) await context.close();
  }
});

/** Every other page, opened once what its script asks the server for has arrived. */
const PAGES = [
  "/learn",
  "/rules",
  "/units",
  "/privacy",
  "/terms",
  "/account",
  "/mod",
  "/games",
  "/game",
  "/profile",
  "/leaderboard",
  "/tournaments",
  "/tournament",
].map((path): [string, (page: Page) => Promise<void>] => [
  `the page ${path}`,
  async (page) => {
    await page.goto(path, { waitUntil: "networkidle" });
  },
]);

/**
 * Every target that misses WCAG 2.5.8: smaller than 24 by 24, not a link inside running text,
 * and with a 24 pixel circle on its center that reaches another target or another small target's
 * circle. With a modal dialog open, only its targets count; the page under it is inert. A radio
 * or a checkbox counts as its label, which takes its taps. The board's tiles are checked apart.
 */
function missedTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const scope = document.querySelector("dialog[open]") ?? document;
    const found = scope.querySelectorAll(
      'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"]):not([role="gridcell"])',
    );
    const targets = [...found]
      .filter((each) => each.checkVisibility({ visibilityProperty: true }))
      .map((each) => {
        const label = each.matches('input[type="radio"], input[type="checkbox"]')
          ? each.closest("label")
          : null;
        return { element: each, box: (label ?? each).getBoundingClientRect() };
      })
      // Visually hidden text is a pixel wide, and no one can tap it.
      .filter(({ box }) => box.width > 1 && box.height > 1);
    const small = targets.filter(({ box }) => box.width < 24 || box.height < 24);
    const center = (box: DOMRect) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    const reach = (box: DOMRect, x: number, y: number) =>
      Math.hypot(
        Math.max(box.left - x, 0, x - box.right),
        Math.max(box.top - y, 0, y - box.bottom),
      );
    const inText = (element: Element) =>
      element.matches("a") &&
      getComputedStyle(element).display === "inline" &&
      element.parentElement?.textContent?.trim() !== element.textContent?.trim();
    return small
      .filter(({ element, box }) => {
        if (inText(element)) return false;
        const { x, y } = center(box);
        const crowded =
          targets.some((other) => other.element !== element && reach(other.box, x, y) < 12) ||
          small.some((other) => {
            const there = center(other.box);
            return other.element !== element && Math.hypot(there.x - x, there.y - y) < 24;
          });
        return crowded;
      })
      .map(({ element, box }) => {
        const words = (element.textContent || element.getAttribute("aria-label") || "").trim();
        return `${element.tagName.toLowerCase()} "${words}" is ${box.width} by ${box.height}`;
      });
  });
}

/** How wide a circle fits in each tile: a diamond w by h holds one w h / hypot(w, h) across. */
/** The smallest of the tiles' heights, or of the circles they hold; there must be tiles. */
async function smallestTile(tiles: Locator, measure: "height" | "circle"): Promise<number> {
  const sizes = await tiles.evaluateAll(
    (all, by) =>
      all.map((tile) => {
        const { width, height } = tile.getBoundingClientRect();
        return by === "height" ? height : (width * height) / Math.hypot(width, height);
      }),
    measure,
  );
  expect(sizes.length).toBeGreaterThan(0);
  return Math.min(...sizes);
}

function scrollsSideways(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollWidth > root.clientWidth;
  });
}

const sideways = (page: Page) => {
  const size = page.viewportSize();
  return !!size && size.width > size.height;
};

for (const [name, open] of [...Object.entries(SCREENS), ...PAGES]) {
  test(`touch-pass: every target on ${name} is at least 24 by 24 pixels or spaced as WCAG 2.5.8 allows`, async ({
    page,
  }) => {
    await open(page);
    expect(await missedTargets(page)).toEqual([]);
  });

  test(`touch-pass: ${name} doesn't scroll sideways`, async ({ page }) => {
    await open(page);
    expect(await scrollsSideways(page)).toBe(false);
  });
}

test("touch-pass: the board's tiles each hold a 24 pixel circle, or Larger board makes them 44 pixels tall", async ({
  page,
}) => {
  await SCREENS["a game against the computer"](page);
  const tiles = board(page).locator(".tile");
  if (await zoom(page).isVisible()) {
    await zoom(page).tap();
    await expect(zoom(page)).toHaveAttribute("aria-pressed", "true");
    expect(await smallestTile(tiles, "height")).toBeGreaterThanOrEqual(44);
    const scroller = page.locator(".board-scroll");
    expect(await scroller.evaluate((box) => box.scrollWidth > box.clientWidth)).toBe(true);
    expect(await scrollsSideways(page)).toBe(false);
  } else {
    expect(await smallestTile(tiles, "circle")).toBeGreaterThanOrEqual(24);
  }
});

test("touch-pass: the team builder's tiles each hold a 24 pixel circle", async ({ page }) => {
  await SCREENS["the team builder"](page);
  expect(await smallestTile(page.locator("svg.field .tile"), "circle")).toBeGreaterThanOrEqual(24);
});

test("touch-pass: on its side the panel is beside the whole board, and upright it is under it", async ({
  page,
}) => {
  await SCREENS["a game against the computer"](page);
  await page.evaluate(() => window.scrollTo(0, 0));
  const drawn = await board(page).boundingBox();
  const panel = await page.locator(".panel").boundingBox();
  const line = await turn(page).boundingBox();
  if (!drawn || !panel || !line) throw new Error("the board, the panel, or the turn isn't drawn");
  const height = page.viewportSize()?.height ?? 0;
  if (sideways(page)) {
    expect(panel.x).toBeGreaterThanOrEqual(drawn.x + drawn.width);
    expect(drawn.y).toBeGreaterThanOrEqual(0);
    expect(drawn.y + drawn.height).toBeLessThanOrEqual(height);
    expect(line.y + line.height).toBeLessThanOrEqual(height);
  } else {
    expect(panel.y).toBeGreaterThanOrEqual(drawn.y + drawn.height);
  }
});

for (const [name, open] of Object.entries(GAMES)) {
  test(`touch-pass: in ${name} on its side, the panel is beside the board's column, which stays in view while the panel scrolls, larger or not`, async ({
    page,
    browser,
  }) => {
    test.skip(!sideways(page), "Upright, the panel is under the board.");
    await open(page, browser);
    const column = page.locator(".board-wrap");
    const height = page.viewportSize()?.height ?? 0;
    /** The column's box, all of it on screen. */
    const shown = async () => {
      const box = await column.boundingBox();
      if (!box) throw new Error("the board's column isn't drawn");
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      return box;
    };
    const inView = async () => {
      await page.evaluate(() => window.scrollTo(0, 0));
      const { x, y, width } = await shown();
      const panel = await page.locator(".panel").boundingBox();
      expect(panel?.x).toBeGreaterThanOrEqual(x + width);
      // To the foot of the panel and the log: past it the footer comes, and the board leaves with
      // the column it is sticky in.
      await page.evaluate(() => {
        const foot = document.querySelector(".play-main")?.getBoundingClientRect().bottom ?? 0;
        window.scrollTo(0, window.scrollY + foot - window.innerHeight);
      });
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(y);
      await shown();
    };
    await inView();
    if (await zoom(page).isVisible()) {
      await zoom(page).tap();
      await expect(zoom(page)).toHaveAttribute("aria-pressed", "true");
      await inView();
    }
  });
}

test.describe(() => {
  // A window of 1280 by 720 zoomed to 200 percent, with a mouse: the layout on its side, with the
  // keys' hint, which a touch screen leaves out.
  test.use({ viewport: { width: 640, height: 360 }, hasTouch: false, isMobile: false });

  test("touch-pass: a short, wide window with a mouse keeps the keys' hint under the board", async ({
    page,
  }) => {
    await SCREENS["a game against the computer"](page);
    const shown = await page.locator(".board-scroll").boundingBox();
    const keys = await page.locator(".board-wrap .keys").boundingBox();
    if (!shown || !keys) throw new Error("the board or the keys' hint isn't drawn");
    expect(keys.y).toBeGreaterThanOrEqual(shown.y + shown.height);
  });
});

test("touch-pass: the team builder keeps its keys' hint", async ({ page }) => {
  await SCREENS["the team builder"](page);
  await expect(page.locator("#field-keys")).toBeVisible();
});

/** Taps a South unit that can move, then a tile it can move to. */
async function tapAMove(page: Page): Promise<void> {
  const units = board(page).locator('[role="gridcell"][aria-label*=": South "]');
  for (const unit of await units.all()) {
    await unit.locator(".tile").tap();
    const to = board(page).locator(".cell.is-move").first();
    if ((await to.count()) > 0) {
      await to.locator(".tile").tap();
      return;
    }
  }
  throw new Error("no South unit could move");
}

test("touch-pass: a game against the computer is started and played by touch alone", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Against the computer" }).tap();
  const setup = page.locator("dialog#setup");
  await expect(setup).toHaveAttribute("open");
  await setup.getByText("Easy", { exact: true }).tap();
  await setup.getByText("South", { exact: true }).tap();
  await setup.getByRole("button", { name: "Start" }).tap();
  await expect(setup).not.toHaveAttribute("open");
  // The game starts on the dialog's close event, a task after it closes, so the turn line read
  // before then would be the game behind the dialog's.
  await page.evaluate(() => new Promise((done) => setTimeout(done)));
  await expect(turn(page)).toHaveText("South to move", { timeout: 30_000 });
  if (await zoom(page).isVisible()) await zoom(page).tap();

  const log = page.locator("#log li", { hasText: /^South .* moves from / });
  await tapAMove(page);
  await expect(log).toHaveCount(1);
  await page.getByRole("button", { name: "End turn" }).tap();
  await expect(turn(page)).not.toHaveText("South to move");
  await expect(turn(page)).toHaveText("South to move", { timeout: 30_000 });
  await tapAMove(page);
  await expect(log).toHaveCount(2);
});

test("touch-pass: a press held on the board opens no menu and selects nothing, and pinch zoom stays", async ({
  page,
}) => {
  await SCREENS["a game against the computer"](page);
  const style = await board(page).evaluate((svg) => {
    const { touchAction, userSelect } = getComputedStyle(svg);
    return { touchAction, userSelect };
  });
  expect(style).toEqual({ touchAction: "manipulation", userSelect: "none" });
  // A finger's press comes first, then the menu; a mouse's right click is let through.
  const menu = (target: Locator, pointerType: string) =>
    target.evaluate((each, type) => {
      each.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: type }));
      return each.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    }, pointerType);
  const cell = board(page).locator('[role="gridcell"]').first();
  expect(await menu(cell, "touch")).toBe(false);
  expect(await menu(cell, "mouse")).toBe(true);
  expect(await menu(turn(page), "touch")).toBe(true);
  const viewport = await page.locator('meta[name="viewport"]').getAttribute("content");
  expect(viewport).not.toMatch(/user-scalable|maximum-scale/);
});

test("touch-pass: the new-game dialog stays above the on-screen keyboard", async ({ page }) => {
  await page.goto("/play.html?opponent=online");
  const setup = page.locator("dialog#setup");
  await expect(setup).toHaveAttribute("open");
  const height = page.viewportSize()?.height ?? 0;
  // What viewport.ts sets while a keyboard covers the bottom 40 percent of the page.
  const keyboard = Math.round(height * 0.4);
  await page.evaluate(
    (covered) => document.documentElement.style.setProperty("--unseen-bottom", `${covered}px`),
    keyboard,
  );
  const box = await setup.boundingBox();
  expect(box?.y).toBeGreaterThanOrEqual(0);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(height - keyboard);
});
