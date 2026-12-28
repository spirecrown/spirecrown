// A player's profile, /@/<name>: the account the address names, shown by profile-view.ts; or a
// closed account's one line; or No such player; or the problem that kept it from loading, with a
// way to try again. It imports only the protocol's modules that load neither Zod nor the rules
// engine, as the account page does, and the open profile's code only once there is one to show.
import { profileName } from "@spirecrown/protocol/profiles";
import { nameProblem } from "@spirecrown/protocol/sign-up";
import { profile } from "./api";
import { find, setText } from "./dom";
import { loadedPage } from "./loaded-page";
import { inApp } from "./site";
import type { SiteStore } from "./storage";

/** Loads the profile the address names and shows it, No such player, or why it couldn't load. */
export async function showProfile(
  doc: Document,
  storage: SiteStore,
  address: Pick<Location, "pathname">,
  app = inApp(),
): Promise<void> {
  const article = find<HTMLElement>(doc, ".profile");
  const missing = find<HTMLElement>(doc, ".profile-missing");
  const { reveal, fail } = loadedPage(doc, {
    shown: article,
    missing,
    failed: find<HTMLElement>(doc, ".profile-failed"),
  });

  async function load(name: string): Promise<void> {
    const answer = await profile(name);
    if (!answer.ok) {
      if (answer.problem === "not-found") return reveal(missing, "No such player");
      return fail(answer.problem, () => load(name));
    }
    const shown = answer.data;
    setText(find(article, "h1"), shown.name);
    const open = shown.kind === "open";
    for (const selector of [".profile-joined", ".profile-open"]) {
      find<HTMLElement>(article, selector).hidden = !open;
    }
    find<HTMLElement>(article, ".profile-closed").hidden = open;
    if (open) {
      const { showOpen } = await import("./profile-view");
      showOpen(doc, article, storage, shown, name, app);
    }
    reveal(article, shown.name);
  }

  const name = profileName(address.pathname);
  if (!name || nameProblem(name) !== null) return reveal(missing, "No such player");
  await load(name);
}
