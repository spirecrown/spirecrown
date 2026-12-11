import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/**
 * The play page with nothing after its path. The asset server redirects /play.html to /play,
 * keeping the query, so the address the page cleans is /play.
 */
const PLAY_PAGE = /\/play(\.html)?$/;

const dialog = (page: Page) => page.locator("dialog#setup");
const radio = (page: Page, name: string, value: string) =>
  dialog(page).locator(`input[name="${name}"][value="${value}"]`);

test("storefront: Play now starts a game against the computer on Easy as South, with no dialog", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Play now" }).click();
  await expect(page).toHaveURL(PLAY_PAGE);
  await expect(page.getByRole("grid", { name: "Board" })).toBeVisible();
  await expect(dialog(page)).not.toHaveAttribute("open");
  await expect(page.locator(".panel .turn")).toHaveText("South to move", { timeout: 30_000 });
  const stored = await page.evaluate(() => localStorage.getItem("spirecrown.setup"));
  expect(JSON.parse(stored ?? "null")).toMatchObject({
    opponent: "computer",
    level: "easy",
    side: "south",
  });
});

test("storefront: after Play now, a reload opens the new-game dialog on Easy and South", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Play now" }).click();
  await expect(page.getByRole("grid", { name: "Board" })).toBeVisible();
  await page.reload();
  await expect(dialog(page)).toHaveAttribute("open");
  await expect(radio(page, "opponent", "computer")).toBeChecked();
  await expect(radio(page, "level", "easy")).toBeChecked();
  await expect(radio(page, "side", "south")).toBeChecked();
});

test("storefront: each way to play opens the new-game dialog with its opponent chosen", async ({
  page,
}) => {
  const ways = [
    ["Against the computer", "computer"],
    ["Two players at one screen", "human"],
    ["A friend online", "online"],
  ] as const;
  for (const [name, opponent] of ways) {
    await page.goto("/");
    await page.getByRole("link", { name }).click();
    await expect(dialog(page)).toHaveAttribute("open");
    await expect(radio(page, "opponent", opponent)).toBeChecked();
    await expect(radio(page, "opponent", opponent)).toBeFocused();
    await expect(page).toHaveURL(PLAY_PAGE);
  }
});

test("storefront: a link that starts an online game opens the dialog instead", async ({ page }) => {
  const rooms: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/rooms")) rooms.push(request.url());
  });
  await page.goto("/play.html?opponent=online&start");
  await expect(dialog(page)).toHaveAttribute("open");
  await expect(radio(page, "opponent", "online")).toBeChecked();
  await expect(page).toHaveURL(PLAY_PAGE);
  expect(rooms).toEqual([]);
});

test("storefront: a link with a bad room and start opens the dialog and says the link was bad", async ({
  page,
}) => {
  await page.goto("/play.html?room=bad&opponent=computer&start");
  await expect(dialog(page)).toHaveAttribute("open");
  await expect(dialog(page)).toContainText("That game link isn't complete.");
  await expect(radio(page, "opponent", "computer")).toBeChecked();
  await expect(page).toHaveURL(PLAY_PAGE);
});

// Review: a good room stayed in the address with the link's choices, so a later reload replayed them.
test("storefront: a link to a good room keeps only the room in the address", async ({ page }) => {
  await page.goto("/play.html?room=k7m2q9xr4t&opponent=computer&level=easy&side=south&start");
  await expect(page).toHaveURL(/\/play(\.html)?\?room=k7m2q9xr4t$/);
});

// Review: the two columns began at 60rem, before the hero fit half the screen, and the picture
// covered the wordmark's last letter.
test("storefront: the wordmark is on the screen and clear of the picture, at any width", async ({
  page,
}) => {
  for (const width of [960, 1024, 1151, 1152, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const wordmark = await page.getByRole("heading", { level: 1 }).boundingBox();
    const picture = await page.locator("figure.showcase svg").boundingBox();
    if (!wordmark || !picture) throw new Error("the wordmark or the picture isn't drawn");
    expect(wordmark.x, `${width}`).toBeGreaterThanOrEqual(0);
    expect(wordmark.x + wordmark.width, `${width}`).toBeLessThanOrEqual(width);
    const apart =
      wordmark.x + wordmark.width <= picture.x ||
      wordmark.y + wordmark.height <= picture.y ||
      picture.y + picture.height <= wordmark.y;
    expect(apart, `${width}`).toBe(true);
  }
});

// Review: the home page's grid also matched the game pages' Spirecrown link, which took two columns.
test("storefront: the game pages' Spirecrown link is as wide as its name", async ({ page }) => {
  for (const path of ["/play.html", "/team.html"]) {
    await page.goto(path);
    const [link, name] = await page.locator("header a.home").evaluate((home) => {
      const range = document.createRange();
      range.selectNodeContents(home);
      return [home.getBoundingClientRect().width, range.getBoundingClientRect().width];
    });
    expect(link, path).toBeLessThanOrEqual((name ?? 0) + 1);
  }
});

// Review: the home page's links had the browser's focus ring, not the game pages' 3px one.
test("storefront: the home page's links get the game pages' focus ring", async ({ page }) => {
  const ring = async (name: string) => {
    const link = page.getByRole("link", { name, exact: true });
    await link.focus();
    return link.evaluate((each) => {
      const style = getComputedStyle(each);
      return [style.outlineStyle, style.outlineWidth, style.outlineColor];
    });
  };
  await page.goto("/team.html");
  const played = await ring("Play");
  expect(played.slice(0, 2)).toEqual(["solid", "3px"]);
  await page.goto("/");
  for (const name of ["Play", "Teams", "Against the computer", "Build a team"]) {
    expect(await ring(name), name).toEqual(played);
  }
});

test.describe("on a 360 by 640 screen", () => {
  test.use({ viewport: { width: 360, height: 640 } });

  test("storefront: Play now is in view without scrolling on a 360 by 640 screen", async ({
    page,
  }) => {
    await page.goto("/");
    const box = await page.getByRole("link", { name: "Play now" }).boundingBox();
    expect(box).not.toBeNull();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect(box?.y).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(360);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(640);
  });
});

test.describe("with JavaScript off", () => {
  test.use({ javaScriptEnabled: false });

  test("storefront: the home page works without JavaScript", async ({ page }) => {
    await page.goto("/");
    const links = [
      ["Play now", "/play.html?opponent=computer&level=easy&side=south&start"],
      ["Against the computer", "/play.html?opponent=computer"],
      ["Two players at one screen", "/play.html?opponent=human"],
      ["A friend online", "/play.html?opponent=online"],
    ] as const;
    for (const [name, href] of links) {
      await expect(page.getByRole("link", { name })).toHaveAttribute("href", href);
    }
    await expect(
      page.getByRole("img", { name: "A Spirecrown board in the middle of a game" }),
    ).toBeVisible();
  });
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`in ${colorScheme}`, () => {
    test.use({ colorScheme });

    test(`storefront: the home page has no axe-core violations at WCAG 2.2 AA, in ${colorScheme}`, async ({
      page,
    }) => {
      await page.goto("/");
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const results = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
      expect(results.violations).toEqual([]);
    });
  });
}

test("storefront: robots.txt, sitemap.xml, and the share image are served with their types", async ({
  request,
}) => {
  const files = [
    ["/robots.txt", /^text\/plain/],
    ["/sitemap.xml", /^(application|text)\/xml/],
    ["/spirecrown-share.png", /^image\/png/],
  ] as const;
  for (const [path, type] of files) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()["content-type"], path).toMatch(type);
  }
});
