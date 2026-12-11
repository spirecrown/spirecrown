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
  await page.goto("/play.html");
  await page.getByRole("link", { name: "Start the lessons" }).click();
  const lesson = page.locator("section#lesson");
  await expect(lesson.getByRole("heading")).toHaveText("Lesson 1 of 3: Moving and facing");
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
