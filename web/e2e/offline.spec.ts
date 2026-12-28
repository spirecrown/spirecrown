// Installing the site and playing it offline, with service workers allowed, as they are nowhere
// else in the browser tests. The offline and update tests run against a copy of the built site on
// a server of their own, which they stop to cut the network and change to make a new version.
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { CACHE, eventsOf, keptBy, NOT_OFFLINE, offlineFiles } from "../scripts/offline";
import { noViolations } from "./axe";
import { OFFERED } from "./setup";
import { serveCopy } from "./site-copy";
import type { SiteCopy } from "./site-copy";

test.use({ serviceWorkers: "allow" });

const DIST = join(import.meta.dirname, "../dist");
const FILES = offlineFiles(DIST);
const READY = "A new version of Spirecrown is ready.";
const CELL = '[role="gridcell"]';

const turn = (page: Page) => page.locator(".panel .turn");
const bar = (page: Page) => page.locator(".update-text");

/**
 * Opens the copy's home page as a device already offered the lessons, as the suite's own origin
 * is, and waits until its service worker controls it and keeps every listed file.
 */
async function firstVisit(page: Page, site: SiteCopy): Promise<void> {
  await page.goto(`${site.url}/`);
  await page.evaluate(({ name, value }) => localStorage.setItem(name, value), OFFERED);
  await offlineReady(page);
}

/** Waits until the page's service worker controls it and keeps every listed file. */
async function offlineReady(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async (name) => {
          await navigator.serviceWorker.ready;
          const kept = await (await caches.open(name)).keys();
          return navigator.serviceWorker.controller ? kept.length : -1;
        }, CACHE),
      { timeout: 30_000 },
    )
    .toBe(FILES.length);
}

/** Asks the server for a new version, and waits until it is installed and waiting. */
async function newVersionWaits(page: Page): Promise<void> {
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());
  await expect
    .poll(
      () =>
        page.evaluate(
          async () => (await navigator.serviceWorker.getRegistration())?.waiting != null,
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
}

/** Surrenders the game on the board, which opens the result dialog. */
async function surrender(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Hold to surrender" }).click();
  await page.getByRole("button", { name: "Surrender", exact: true }).click();
  await expect(page.locator("dialog.result")).toHaveAttribute("open");
}

test("offline: Chrome finds the site installable, and its manifest has no errors", async ({
  baseURL,
}) => {
  // A profile of its own: Chrome installs nothing from an incognito context, which every other
  // test runs in.
  const profile = mkdtempSync(join(tmpdir(), "spirecrown-install-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chrome",
    baseURL: baseURL ?? "",
    serviceWorkers: "allow",
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    const policy: string[] = [];
    page.on("console", (message) => {
      if (message.text().includes("Content Security Policy")) policy.push(message.text());
    });
    await page.goto("/");
    await page.evaluate(async () => void (await navigator.serviceWorker.ready));
    // The manifest is linked once the worker serves the page, from the next visit on.
    await page.reload();
    await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
    const session = await context.newCDPSession(page);
    const { installabilityErrors } = await session.send("Page.getInstallabilityErrors");
    expect(installabilityErrors).toEqual([]);
    const manifest = await session.send("Page.getAppManifest");
    expect(manifest.errors).toEqual([]);
    expect(manifest.url).toMatch(/\/manifest\.webmanifest$/);
    expect(policy).toEqual([]);
  } finally {
    await context.close();
  }
});

test("offline: sw.js lists every built file but the skipped ones, each with its bytes' integrity", async () => {
  const listed = await keptBy(readFileSync(join(DIST, "sw.js"), "utf8"));
  const sorted = <T extends { key: string }>(list: T[]) =>
    [...list].sort((a, b) => a.key.localeCompare(b.key));
  expect(sorted(listed)).toEqual(
    sorted(FILES.map(({ paths, key, integrity }) => ({ path: paths[0], key, integrity }))),
  );
  for (const name of NOT_OFFLINE.filter((each) => !each.endsWith("/"))) {
    expect(existsSync(join(DIST, name)), name).toBe(true);
  }
});

// Notifications plan, test 31: one worker keeps the site and shows the notifications.
test("offline: sw.js is one classic script that also listens for push, clicks, and changed subscriptions", () => {
  const worker = readFileSync(join(DIST, "sw.js"), "utf8");
  expect(worker).not.toMatch(/^\s*(?:import|export)\b/m);
  expect(eventsOf(worker)).toEqual(
    expect.arrayContaining([
      "fetch",
      "install",
      "notificationclick",
      "push",
      "pushsubscriptionchange",
    ]),
  );
});

test.describe("offline: with the site's server stopped", () => {
  let site: SiteCopy;

  test.beforeEach(async ({ page }) => {
    site = await serveCopy();
    await firstVisit(page, site);
  });

  test.afterEach(async () => {
    await site.stop();
  });

  test("offline: after one visit, every page opens with the server stopped", async ({
    page,
    context,
  }) => {
    await site.stop();
    await context.setOffline(true);
    const pages = FILES.filter(({ paths }) => paths[1]?.endsWith(".html"));
    expect(pages.map(({ paths }) => paths[0])).toEqual(
      expect.arrayContaining(["/", "/play", "/team", "/privacy", "/terms"]),
    );
    for (const { paths } of pages) {
      const [path = "", file = ""] = paths;
      const heading = /<h1[^>]*>([^<]*)<\/h1>/.exec(readFileSync(join(DIST, file), "utf8"))?.[1];
      const response = await page.goto(`${site.url}${path}`);
      expect(response?.fromServiceWorker(), path).toBe(true);
      await expect(page.locator("h1"), path).toHaveText(heading ?? "");
      // With no new version, the bar shows nothing.
      await expect(page.locator(".update-actions"), path).toBeHidden();
    }
  });

  test("offline: a game against Hard plays with the server stopped", async ({ page }) => {
    test.setTimeout(180_000);
    await site.stop();
    await page.goto(`${site.url}/play?opponent=computer&level=hard&side=south&start`);
    await expect(page.getByRole("grid", { name: "Board" })).toBeVisible();
    await expect(turn(page)).toHaveText(/^(South to move|North \(computer\) is thinking)$/, {
      timeout: 30_000,
    });
    // The computer, North, plays each of its next three turns: a command, then the turn's end.
    // Corrected in the build: Hard may attack without moving, so a moved unit isn't asked for.
    const log = page.locator("#log li");
    const acted = log.filter({ hasText: /^North / });
    const ended = log.filter({ hasText: "North's turn ends." });
    for (let turns = 1; turns <= 3; turns += 1) {
      const before = await acted.count();
      if ((await turn(page).textContent()) === "South to move") {
        await page.getByRole("button", { name: "End turn" }).click();
      }
      await expect(ended).toHaveCount(turns, { timeout: 60_000 });
      expect(await acted.count()).toBeGreaterThan(before);
      await expect(turn(page)).toHaveText("South to move", { timeout: 60_000 });
    }
    await surrender(page);
  });

  test("offline: a lesson, which the board loads only when it starts, plays with the server stopped", async ({
    page,
  }) => {
    await site.stop();
    await page.goto(`${site.url}/play?lesson=moving`);
    await expect(page.locator("section#lesson").getByRole("heading")).toContainText("Lesson");
    await expect(page.locator('[data-tile="f9"]')).toHaveClass(/is-goal/);
  });

  test("offline: the team builder saves a team with the server stopped", async ({ page }) => {
    await site.stop();
    await page.goto(`${site.url}/team`);
    await page.getByRole("button", { name: "Save to my teams" }).click();
    await page.reload();
    await expect(page.locator("#saved-list li")).toHaveCount(1);
  });

  test("offline: the account and moderators' pages come from the server, and not offline", async ({
    page,
  }) => {
    for (const path of ["/account", "/mod"]) {
      const response = await page.goto(`${site.url}${path}`);
      expect(response?.fromServiceWorker(), path).toBe(false);
    }
    await site.stop();
    for (const path of ["/account", "/mod"]) {
      await expect(page.goto(`${site.url}${path}`), path).rejects.toThrow();
    }
  });

  test("offline: a friend online says it needs a connection", async ({ page, context }) => {
    await site.stop();
    await context.setOffline(true);
    await page.goto(`${site.url}/play`);
    const dialog = page.locator("dialog#setup");
    await expect(dialog).toHaveAttribute("open");
    await expect(dialog.locator("#needs-connection")).toHaveText(
      "Needs a connection. This device is offline.",
    );
    await dialog.getByLabel("A friend online").check();
    await dialog.getByRole("button", { name: "Start" }).click();
    await expect(dialog.locator("#setup-note")).toHaveText(
      "Playing a friend online needs a connection, and this device is offline. The computer and a second player at this screen play offline.",
    );
  });
});

test.describe("offline: a new version", () => {
  let site: SiteCopy;

  test.beforeEach(async ({ page }) => {
    site = await serveCopy();
    await firstVisit(page, site);
  });

  test.afterEach(async () => {
    await site.stop();
  });

  /** Changes the play page's title, as a deploy would change any file. */
  const deploy = () =>
    site.change("play.html", (text) =>
      text.replace("<title>Play Spirecrown</title>", "<title>Play Spirecrown, new</title>"),
    );

  test("offline: a new version waits during a game and applies when the player presses Update", async ({
    page,
  }) => {
    await page.goto(`${site.url}/play?opponent=human&start`);
    await expect(turn(page)).toHaveText(/^(North|South) to move$/, { timeout: 30_000 });
    const side = (await turn(page).textContent())?.split(" ")[0] ?? "";
    const units = page.locator(`${CELL}[aria-label*=": ${side} "]`);
    const moves = page.locator(`${CELL}.is-move`);
    for (const unit of await units.all()) {
      await unit.click();
      if ((await moves.count()) > 0) break;
    }
    const tile = ((await moves.last().getAttribute("aria-label")) ?? "").split(":")[0];
    await moves.last().click();
    const moved = page.locator(`${CELL}[aria-label^="${tile}:"][aria-label*=": ${side} "]`);
    await expect(moved).toHaveCount(1);
    await page.evaluate(() => Object.assign(window, { sameDocument: true }));

    deploy();
    await newVersionWaits(page);
    await expect(bar(page)).toHaveText("");
    await expect(moved).toHaveCount(1);
    expect(await page.evaluate(() => "sameDocument" in window)).toBe(true);

    await surrender(page);
    await expect(bar(page)).toHaveText(READY);
    await page.getByRole("button", { name: "Update" }).click();
    await expect(page).toHaveTitle("Play Spirecrown, new", { timeout: 15_000 });
  });

  test("offline: a new version applies on the next visit without pressing Update", async ({
    page,
    context,
  }) => {
    deploy();
    await newVersionWaits(page);
    await page.close();
    const next = await context.newPage();
    await expect(async () => {
      await next.goto(`${site.url}/play`);
      await expect(next).toHaveTitle("Play Spirecrown, new", { timeout: 1_000 });
    }).toPass({ timeout: 10_000 });
  });

  // Review: in the new-game dialog, which /play and the installed app open on, the bar sat at the
  // dialog's end, below Start, out of sight until the dialog was scrolled past it.
  test("offline: with the new-game dialog open the bar is in view at the window's foot, below the dialog", async ({
    page,
  }) => {
    await page.goto(`${site.url}/play`);
    deploy();
    await newVersionWaits(page);
    await expect(bar(page)).toHaveText(READY);
    for (const [width, height] of [
      [320, 640],
      [1280, 800],
    ] as const) {
      await page.setViewportSize({ width, height });
      const [dialog, shown] = await Promise.all([
        page.locator("dialog#setup").boundingBox(),
        page.locator(".update").boundingBox(),
      ]);
      if (!dialog || !shown) throw new Error("the dialog or the bar isn't on the page");
      expect(shown.y + shown.height, `${width} by ${height}`).toBeLessThanOrEqual(height);
      expect(dialog.y + dialog.height, `${width} by ${height}`).toBeLessThanOrEqual(shown.y);
    }
  });

  test("offline: the update bar hides no focused element and passes axe", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`${site.url}/learn`);
    deploy();
    await newVersionWaits(page);
    await expect(bar(page)).toHaveText(READY);

    const last = page.locator("footer a").last();
    for (let presses = 0; presses < 100; presses += 1) {
      if (await last.evaluate((link) => link === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(last).toBeFocused();
    const [link, shown] = await Promise.all([
      last.boundingBox(),
      page.locator(".update").boundingBox(),
    ]);
    if (!link || !shown) throw new Error("the link or the bar isn't on the page");
    expect(link.y + link.height <= shown.y || shown.y + shown.height <= link.y).toBe(true);

    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await noViolations(page);
    }
  });
});
