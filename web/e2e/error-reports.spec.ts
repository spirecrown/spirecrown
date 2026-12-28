import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Request } from "@playwright/test";
import { MAPS } from "../scripts/source-maps.ts";

const isReport = (request: Request) => new URL(request.url()).pathname === "/api/errors";

// Each report here must be accepted, so they don't share the other pages' address, whose reports
// could use up its limit.
test.use({ extraHTTPHeaders: { "cf-connecting-ip": "198.51.100.2" } });

// One page for each script a page loads: footer.ts, rules.ts, learn.ts, start.ts, main.ts, and
// account.ts.
for (const [address, path] of [
  ["/privacy", /^\/privacy$/],
  ["/rules", /^\/rules$/],
  ["/learn", /^\/learn$/],
  ["/units", /^\/units$/],
  ["/", /^\/$/],
  ["/account", /^\/account$/],
] as const) {
  test(`error reports: an error thrown on ${address} is posted to /api/errors and accepted`, async ({
    page,
  }) => {
    await page.goto(address);
    const [request] = await Promise.all([
      page.waitForRequest(isReport),
      page.evaluate(() => {
        setTimeout(() => {
          throw new Error("e2e trial");
        });
      }),
    ]);
    const report = request.postDataJSON() as Record<string, string>;
    expect(report["kind"]).toBe("error");
    expect(report["message"]).toContain("e2e trial");
    expect(report["page"]).toMatch(path);
    expect(report["build"]).toMatch(/^([0-9a-f]{12}(-dirty)?|unknown)$/);
    expect((await request.response())?.status()).toBe(204);
  });
}

test("error reports: the game page reports a rejection, with no query from its address", async ({
  page,
}) => {
  await page.goto("/play?speed=1");
  await expect(page.locator("dialog#setup")).toHaveAttribute("open");
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog#setup")).not.toHaveAttribute("open");
  const [request] = await Promise.all([
    page.waitForRequest(isReport),
    page.evaluate(() => {
      void Promise.reject(new Error("e2e rejection"));
    }),
  ]);
  const report = request.postDataJSON() as Record<string, string>;
  expect(report["kind"]).toBe("rejection");
  expect(report["page"]).toBe("/play");
  for (const value of Object.values(report)) expect(value).not.toContain("speed");
  expect((await request.response())?.status()).toBe(204);
});

test("error reports: a clean session sends none", async ({ page }) => {
  const reports: string[] = [];
  page.on("request", (request) => {
    if (isReport(request)) reports.push(request.postData() ?? "");
  });
  await page.goto("/");
  await page.getByRole("link", { name: "Play now" }).click();
  await expect(page.locator(".panel .turn")).toHaveText("South to move", { timeout: 30_000 });
  await page.goto("/team");
  await expect(page.getByRole("button", { name: "Save to my teams" })).toBeVisible();
  expect(reports).toEqual([]);
});

test("error reports: the built site serves no source map, and dist-maps has them", async ({
  page,
  request,
}) => {
  const scripts = new Map<string, string>();
  page.on("response", async (response) => {
    const { pathname } = new URL(response.url());
    if (/^\/assets\/.+\.js$/.test(pathname)) scripts.set(pathname, await response.text());
  });
  await page.goto("/play");
  await expect(page.locator("dialog#setup")).toHaveAttribute("open");
  await page.waitForLoadState("networkidle");
  expect(scripts.size).toBeGreaterThan(0);

  expect(existsSync(`${MAPS}/build.txt`)).toBe(true);
  for (const [path, code] of scripts) {
    expect(code, path).not.toContain("sourceMappingURL");
    expect((await request.get(`${path}.map`)).status(), path).toBe(404);
    // Vite's preload helper is its own code, with no source of the game's to map back to.
    if (!path.startsWith("/assets/preload-helper-")) {
      expect(existsSync(`${MAPS}${path}.map`), path).toBe(true);
    }
  }
});
