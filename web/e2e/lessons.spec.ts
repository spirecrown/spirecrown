import { expect, test } from "@playwright/test";
import { noViolations } from "./axe";

// A device never offered the lessons.
test.use({ storageState: { cookies: [], origins: [] } });

const offer = "dialog#welcome";

test("lessons: a first Play now offers the lessons once, and Skip starts its game", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Play now" }).click();
  await expect(page.locator(offer)).toHaveAttribute("open");
  await expect(page.getByRole("link", { name: "Start the lessons" })).toBeFocused();
  await noViolations(page);
  await page.getByRole("button", { name: "Skip to a game" }).click();
  await expect(page.locator(offer)).not.toHaveAttribute("open");
  await expect(page.locator("dialog#setup")).not.toHaveAttribute("open");
  await expect(page.locator(".panel .turn")).toHaveText("South to move", { timeout: 30_000 });
  await page.reload();
  await expect(page.locator("dialog#setup")).toHaveAttribute("open");
  await expect(page.locator(offer)).not.toHaveAttribute("open");
});

test("lessons: Start the lessons runs the first lesson on the board, step by step", async ({
  page,
}) => {
  await page.goto("/play");
  await page.getByRole("link", { name: "Start the lessons" }).click();
  const lesson = page.locator("section#lesson");
  await expect(lesson.getByRole("heading")).toHaveText("Lesson 1 of 10: Moving and facing");
  await expect(lesson.locator(".lesson-count")).toHaveText("Step 1 of 4");
  await expect(page.locator('[data-tile="f9"]')).toHaveClass(/is-goal/);
  await expect(page.locator('[data-tile="f9"] .goal-mark')).toBeVisible();
  await noViolations(page);
  await page.locator('[data-tile="f9"]').click();
  await expect(lesson.locator(".lesson-count")).toHaveText("Step 2 of 4");
  await expect(page.locator('[data-tile="f6"]')).toHaveClass(/is-goal/);
  await page.locator('[data-tile="e9"]').click();
  await expect(lesson.locator(".lesson-hint")).toContainText("Move the Vanguard to f6");
  await expect(lesson.locator(".lesson-count")).toHaveText("Step 2 of 4");
});

test("lessons: the first game hides the board until a team of 4 is chosen, then starts it", async ({
  page,
}) => {
  await page.goto("/play?lesson=first-game");
  const lesson = page.locator("section#lesson");
  await expect(lesson.getByRole("heading")).toHaveText("Lesson 10 of 10: Your first game");
  await expect(page.locator("#board")).toBeHidden();
  await noViolations(page);
  const team = lesson.getByRole("group", { name: "Choose 4 units for your team" });
  const start = lesson.getByRole("button", { name: "Start the game" });
  for (const name of ["Vanguard", "Shade"]) await team.getByRole("checkbox", { name }).check();
  await start.click();
  await expect(lesson.locator(".team-error")).toHaveText(
    "Choose 4 units to start; you have chosen 2.",
  );
  await expect(page.locator("#board")).toBeHidden();
  await noViolations(page);
  for (const name of ["Longbow", "Mender"]) await team.getByRole("checkbox", { name }).check();
  await start.click();
  await expect(page.locator("#board")).toBeVisible();
  await expect(lesson.locator(".lesson-count")).toHaveText("Your game");
  await expect(page.locator(".panel .turn")).toHaveText("South to move");
});

// Review: on a narrow screen the play page keeps a screen's height while the board loads, and a
// lesson gave what its content left of it to the panel, whose box stretched to fill it.
test("lessons: on a narrow screen the panel is only as tall as what it holds, however tall the screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 823 });
  await page.goto("/play?lesson=moving");
  await expect(page.locator('[data-tile="f9"]')).toHaveClass(/is-goal/);
  const panel = page.locator("#panel");
  const height = (await panel.boundingBox())?.height;
  await page.setViewportSize({ width: 412, height: 2400 });
  await expect.poll(async () => (await panel.boundingBox())?.height).toBe(height);
});
