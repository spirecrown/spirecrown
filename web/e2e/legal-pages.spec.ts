import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fontsReady, noViolations } from "./axe";
import { closeSetup } from "./setup";

const PAGES = ["/", "/play", "/team", "/privacy", "/terms"];
const LEGAL = ["/privacy", "/terms"];

/** Opens a page and waits until its footer can be used: the play page's new-game dialog is modal. */
async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  if (path === "/play") await closeSetup(page);
}

test("legal pages: the footer's Privacy and Terms open their pages from every page", async ({
  page,
}) => {
  const footer = page.locator("footer");
  for (const path of PAGES) {
    await open(page, path);
    await footer.getByRole("link", { name: "Privacy" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy");
    await open(page, path);
    await footer.getByRole("link", { name: "Terms" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Terms of service");
  }
});

// The legal pages load only style.css, which once split board.css into a chunk of its own that the
// build linked last, after play.css and team.css, though the pages list it before them.
test("legal pages: the built play and team pages apply style.css, board.css, play.css, then team.css", async ({
  page,
}) => {
  const sheets = ["style", "board", "play", "team"].map((name) =>
    readFileSync(`${import.meta.dirname}/../src/${name}.css`, "utf8"),
  );
  for (const [path, count] of [
    ["/play", 3],
    ["/team", 4],
  ] as const) {
    await page.goto(path);
    // Where each source file's rules start on the page: its first selector no other file has.
    const starts = await page.evaluate(
      (sources) => {
        const selectors = (rules: Iterable<CSSRule>) =>
          [...rules].flatMap((rule) => (rule instanceof CSSStyleRule ? [rule.selectorText] : []));
        const own = sources.map((text) => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(text);
          return selectors(sheet.cssRules);
        });
        const applied = selectors(
          [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]),
        );
        return own.map((mine, index) => {
          const others = new Set(own.filter((_, other) => other !== index).flat());
          return applied.indexOf(mine.find((selector) => !others.has(selector)) ?? "");
        });
      },
      sheets.slice(0, count),
    );
    expect(
      starts.every((start) => start >= 0),
      `${path}: ${starts}`,
    ).toBe(true);
    expect(starts, path).toEqual([...starts].sort((a, b) => a - b));
  }
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`in ${colorScheme}`, () => {
    test.use({ colorScheme });

    for (const [name, path] of [
      ["privacy", "/privacy"],
      ["terms", "/terms"],
    ] as const) {
      test(`legal pages: ${name} has no axe-core violations at WCAG 2.2 AA, in ${colorScheme}`, async ({
        page,
      }) => {
        await page.goto(path);
        await noViolations(page);
      });
    }
  });
}

test.describe("in dark", () => {
  test.use({ colorScheme: "dark" });

  test("legal pages: the footer adds no axe-core violations to the play and team pages", async ({
    page,
  }) => {
    for (const path of ["/play", "/team"]) {
      await open(page, path);
      await noViolations(page, "footer");
    }
  });
});

test.describe("on a 320 by 640 screen", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("legal pages: every footer link is at least 44 by 44 pixels", async ({ page }) => {
    for (const path of PAGES) {
      await open(page, path);
      await fontsReady(page);
      for (const link of await page.locator("footer a").all()) {
        const box = await link.boundingBox();
        const name = `${path}: ${await link.textContent()}`;
        expect(box?.width, name).toBeGreaterThanOrEqual(44);
        expect(box?.height, name).toBeGreaterThanOrEqual(44);
      }
    }
  });

  test("legal pages: signed in, every header shows only the name, and screen readers alone hear the rest", async ({
    page,
  }) => {
    await page.addInitScript(() => localStorage.setItem("spirecrown.account", "keltz"));
    // No session stands behind the name here, and a sync answered signed-out would forget it, so
    // the sync finds the server out of reach and leaves the name as it is.
    await page.route("**/api/sync*", (route) => route.abort());
    for (const path of PAGES) {
      await open(page, path);
      const link = page.locator("header .account-link");
      await expect(link, path).toHaveAccessibleName("Your account, keltz");
      const hidden = await link.locator(".visually-hidden").boundingBox();
      expect(hidden?.width, path).toBeLessThanOrEqual(1);
    }
  });

  test("legal pages: on a 320-pixel screen the privacy page doesn't scroll sideways", async ({
    page,
  }) => {
    for (const path of LEGAL) {
      await page.goto(path);
      await fontsReady(page);
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(width, path).toBeLessThanOrEqual(320);
    }
  });
});

test.describe("with JavaScript off", () => {
  test.use({ javaScriptEnabled: false });

  test("legal pages: with JavaScript off, both pages read in full", async ({ page }) => {
    await page.goto("/privacy");
    await expect(page.getByRole("heading", { level: 2 })).toHaveCount(11);
    // Ten rows since the offline copy of the game's files and its service worker joined the table,
    // eleven since My games, twelve since the sync of teams and settings, and thirteen since the
    // notifications in the browser.
    await expect(page.locator("main table tbody tr")).toHaveCount(13);
    await expect(page.locator("footer")).toContainText("© 2026 Spirecrown");
    await page.goto("/terms");
    await expect(page.getByRole("heading", { level: 2 })).toHaveCount(10);
  });
});

// On a phone, where the board has its Larger board toggle.
test.describe("on a 360 by 640 screen", () => {
  test.use({ viewport: { width: 360, height: 640 } });

  test("legal pages: after playing, the browser holds only what the policy lists, and nothing left the site", async ({
    page,
    context,
    baseURL,
  }) => {
    const origins = new Set<string>();
    context.on("request", (request) => origins.add(new URL(request.url()).origin));

    await page.goto("/");
    await page.getByRole("link", { name: "Play now" }).click();
    await expect(page.locator(".panel .turn")).toHaveText("South to move", { timeout: 30_000 });
    await page.getByRole("button", { name: "Larger board" }).click();
    await page.goto("/team");
    await page.getByRole("button", { name: "Save to my teams" }).click();
    await expect(page.locator("#saved-list [data-id]")).toHaveCount(1);

    await page.goto("/privacy");
    const listed = await page.locator("main table tbody tr code").allTextContents();
    const held = await page.evaluate(async () => ({
      keys: [...Object.keys(localStorage), ...Object.keys(sessionStorage)],
      databases: (await indexedDB.databases()).map((database) => database.name ?? ""),
      cookie: document.cookie,
    }));
    expect(held.keys.length).toBeGreaterThan(0);
    for (const key of [...held.keys, ...held.databases]) {
      expect(key).toMatch(/^spirecrown\./);
      expect(listed).toContain(key);
    }
    expect(held.cookie).toBe("");
    expect(await context.cookies()).toEqual([]);
    expect([...origins]).toEqual([new URL(baseURL ?? "").origin]);
  });
});
