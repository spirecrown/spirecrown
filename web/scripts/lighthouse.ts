// Runs Lighthouse CI on every address in lighthouserc.json and checks each page against its
// budgets. Each run is a first visit, in a browser of its own, except at an address that starts a
// game at once, as Play now's does: a first visit there offers the lessons, as one to /play does,
// so it is measured as a device that was offered them on an earlier visit sees it, with the game
// started and the computer's worker loading. Every run slows the CPU to the same phone's, by this
// machine's measured speed (phone-cpu.ts). The reports are kept in .lighthouseci whether or not
// the budgets pass.
//
//   pnpm build && pnpm --filter @spirecrown/web lighthouse
import { spawnSync } from "node:child_process";
import puppeteer from "puppeteer-core";
import { config } from "./budgets.ts";
import { measureSlowdown } from "./phone-cpu.ts";

/** Whether the address starts a game at once, which a first visit puts behind the lessons' offer. */
export const startsAGame = (url: string) => new URL(url).searchParams.has("start");

/** Runs an LHCI command and gives its exit status. */
function lhci(...args: string[]): number {
  return spawnSync("lhci", args, { stdio: "inherit" }).status ?? 1;
}

if (import.meta.main) {
  // The installed Google Chrome, which every run uses, as the browser tests do.
  const chrome = `--chromePath=${await puppeteer.executablePath("chrome")}`;
  const throttling = `--settings.throttling.cpuSlowdownMultiplier=${await measureSlowdown()}`;
  const urls = (starting: boolean) =>
    config.ci.collect.url
      .filter((url) => startsAGame(url) === starting)
      .map((url) => `--url=${url}`);
  const collected =
    lhci("collect", chrome, throttling, ...urls(false)) === 0 &&
    lhci(
      "collect",
      "--additive",
      chrome,
      throttling,
      "--puppeteerScript=scripts/played-before.cjs",
      ...urls(true),
    ) === 0;
  if (collected) {
    const asserted = lhci("assert");
    lhci("upload");
    process.exitCode = asserted;
  } else {
    process.exitCode = 1;
  }
}
