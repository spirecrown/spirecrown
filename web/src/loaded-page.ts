// A page that shows one thing it loads from the API, as a game's page and a profile do: the thing,
// a section saying there is no such thing, or the alert saying why it couldn't load, with a way to
// try again.
import { oneAtATime, PROBLEMS } from "./api";
import type { Problem } from "./api";
import { find } from "./dom";

/** The page's three states, each of which hides the other two. */
export function loadedPage(
  doc: Document,
  { shown, missing, failed }: { shown: HTMLElement; missing: HTMLElement; failed: HTMLElement },
) {
  let retry = () => Promise.resolve();
  // A second press while a try is under way does nothing, so the page is shown once.
  find(failed, "button").addEventListener(
    "click",
    oneAtATime()(() => retry()),
  );

  function only(section: HTMLElement): void {
    for (const state of [shown, missing, failed]) state.hidden = state !== section;
  }

  /** Shows the section, its heading focused, and names the page after it. */
  function reveal(section: HTMLElement, title: string): void {
    only(section);
    doc.title = `${title} | Spirecrown`;
    find<HTMLElement>(section, "h1").focus();
  }

  /**
   * Shows why the load failed, with Try again running `again`. The alert reads the words; the
   * focus stays where it was, on Try again after a retry.
   */
  function fail(problem: Problem, again: () => Promise<void>): void {
    find(failed, "p").textContent = PROBLEMS[problem];
    retry = again;
    only(failed);
  }

  return { only, reveal, fail };
}
