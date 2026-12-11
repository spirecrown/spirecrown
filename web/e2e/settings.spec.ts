import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { noViolations } from "./axe";
import { closeSetup } from "./setup";

const settingsDialog = (page: Page) => page.locator("dialog.settings");
const settingsButton = (page: Page) => page.getByRole("button", { name: "Settings" });
const radio = (page: Page, name: string, value: string) =>
  settingsDialog(page).locator(`input[name="${name}"][value="${value}"]`);

/** The play page with the new-game dialog closed by Escape, so the board is in front. */
async function board(page: Page): Promise<void> {
  await page.goto("/play.html");
  await closeSetup(page);
}

test("settings: the dialog has no axe-core violations, in light and in dark", async ({ page }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await board(page);
    await settingsButton(page).click();
    await expect(settingsDialog(page)).toHaveAttribute("open");
    await noViolations(page);
  }
});

test("settings: the dialog works from the keyboard alone", async ({ page }) => {
  await board(page);
  await settingsButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(radio(page, "scheme", "device")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(radio(page, "scheme", "light")).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "light");
  await page.keyboard.press("Tab");
  await expect(radio(page, "motion", "device")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(settingsDialog(page)).not.toHaveAttribute("open");
  await expect(settingsButton(page)).toBeFocused();
});

test("settings: a stored scheme is drawn before the page's modules run", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await board(page);
  await settingsButton(page).click();
  await radio(page, "scheme", "light").check();
  // Every script the page builds is held, so what shows is the work of appearance.js and CSS alone.
  await page.route("**/assets/*.js", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await route.continue();
  });
  await page.reload({ waitUntil: "commit" });
  // The stylesheet doesn't hold the page's reading, so the color is awaited, then the modules are
  // shown not to have run yet.
  await expect(page.locator("body")).toHaveCSS("color", "rgb(59, 15, 107)");
  expect(await page.locator("button.settings-open").count()).toBe(0);
});

// The home page used to fetch the device's logo first, and the chosen one only once it was read.
for (const [device, chosen, logo] of [
  ["dark", "light", "/spirecrown-mark-light.svg"],
  ["light", "dark", "/spirecrown-mark.svg"],
] as const) {
  test(`settings: with ${chosen} chosen on a ${device} device, the home page fetches only the ${chosen} logo`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: device });
    await page.addInitScript(
      (scheme) => localStorage.setItem("spirecrown.settings", JSON.stringify({ scheme })),
      chosen,
    );
    const logos: string[] = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith("/spirecrown-mark")) logos.push(pathname);
    });
    await page.goto("/", { waitUntil: "networkidle" });
    expect(logos).toEqual([logo]);
  });
}

test("settings: every setting survives a reload", async ({ page }) => {
  const chosen = {
    scheme: "dark",
    motion: "off",
    orientation: "fixed",
    size: "larger",
    moves: "confirm",
  };
  await board(page);
  await settingsButton(page).click();
  for (const [name, value] of Object.entries(chosen)) await radio(page, name, value).check();
  await page.reload();
  await closeSetup(page);
  await settingsButton(page).click();
  for (const [name, value] of Object.entries(chosen)) {
    await expect(radio(page, name, value), name).toBeChecked();
  }
});

test("settings: with no time limit against the computer, the game never times out", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/play.html");
  const setup = page.locator("dialog#setup");
  await setup.locator('input[name="opponent"][value="computer"]').check();
  await expect(setup.locator('input[name="turn-time"][value="off"]')).toBeChecked();
  await setup.getByRole("button", { name: "Start" }).click();
  await expect(setup).not.toHaveAttribute("open");
  await page.clock.runFor("20:00");
  await expect(page.locator("dialog.result")).not.toHaveAttribute("open");
  await expect(page.locator("#log")).not.toContainText("ran out of time");
  await expect(page.locator(".clock")).toBeHidden();
});
