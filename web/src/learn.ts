// The lessons' list, /learn. It needs no WebAssembly, so the page loads this module itself
// rather than start.ts: it reports the page's errors to the server, registers the service worker
// that keeps the game offline, writes the footer's year and the header's account link, and lists
// the lessons.
import { showAccountLink } from "./account-link";
import { html } from "./dom";
import { loadLearning } from "./learn-store";
import { LESSONS, lessonHref } from "./lessons";
import { startOffline } from "./offline";
import { reportErrors } from "./reports";
import { siteStorage } from "./storage";
import { writeYears } from "./year";

/** Lists the lessons in order, each linking to its lesson, with "Done" beside each one finished. */
export function showLessons(root: HTMLElement, storage: Pick<Storage, "getItem">): void {
  const doc = root.ownerDocument;
  const { done } = loadLearning(storage);
  root.replaceChildren(
    ...LESSONS.map(({ id, title, about }) =>
      html(
        doc,
        "li",
        {},
        html(doc, "a", { href: lessonHref(id) }, title),
        ...(done.includes(id) ? [" ", html(doc, "span", { class: "lesson-done" }, "Done")] : []),
        html(doc, "p", {}, about),
      ),
    ),
  );
}

reportErrors(window);
startOffline(window);
writeYears(document);
showAccountLink(document);
const list = document.querySelector<HTMLElement>("#lessons");
if (list) {
  showLessons(list, siteStorage());
  // Back from a lesson shows the page from the browser's cache, which doesn't run this again.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) showLessons(list, siteStorage());
  });
}
