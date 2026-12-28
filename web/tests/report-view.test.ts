// @vitest-environment jsdom
//
// Reporting an opponent from the result dialog, from the moderation plan's interface
// (web/src/report-view.ts): createReport(doc, game, storage, dialog, app). Two real games sit at one
// table, keltz's North and ann's South, as in phrases-view.test.ts; the view is over ann's page and
// is drawn on every change after the panel, as play.ts draws it. `fetch` is the stand-in server.
import { beforeEach, describe, expect, it } from "vitest";
import type { Account } from "../../server/src/room";
import { ACCOUNT_KEY } from "../src/account-link";
import { PROBLEMS } from "../src/api";
import type { OnlineGame } from "../src/online";
import { createPanel } from "../src/panel";
import { createNameReport } from "../src/report-dialog";
import { createReport } from "../src/report-view";
import { button, isShown, polyfillDialogs, showPage } from "./dom-helpers";
import { answer, refused, sent, settle, standInServer } from "./fetch-helpers";
import type { Reply } from "./fetch-helpers";
import { fakeStorage } from "./helpers";
import { matchOf, openTable } from "./online-helpers";

const CHEATING = "They had help from a program or another person";
const THANKS =
  "Thanks. Your report reached the moderators. Your account page will say when one has looked at it.";

function find<E extends Element = HTMLElement>(selector: string, root: ParentNode = document): E {
  const found = root.querySelector<E>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
}

/** The result dialog and the report's view over this game, drawn on every change. */
function viewOf(game: OnlineGame, signedIn = true, app = false) {
  const panel = createPanel(
    document,
    () => undefined,
    () => undefined,
  );
  document.body.append(panel.dialog);
  const storage = fakeStorage();
  if (signedIn) storage.setItem(ACCOUNT_KEY, "ann");
  const report = createReport(document, game, storage, panel.dialog, app);
  const render = () => {
    if (game.match) panel.update(game.match, game);
    report.update();
  };
  game.onChange(render);
  render();
  return { dialog: panel.dialog };
}

/** keltz hosts North and ann joins South, or a guest does when `south` is null. */
function seated(south: Account | null = { id: "b", name: "ann" }) {
  const table = openTable();
  const host = table.player({ role: "host" });
  host.wire.account = { id: "a", name: "keltz" };
  host.wire.open();
  table.settle();
  const guest = table.player({ role: "guest" });
  guest.wire.account = south;
  guest.wire.open();
  table.settle();
  guest.game.join();
  table.settle();
  return { table, host, guest };
}

/** A finished game, keltz having surrendered, with the view over ann's page. */
function ended(signedIn = true) {
  const seats = seated();
  const view = viewOf(seats.guest.game, signedIn);
  matchOf(seats.host).surrender();
  seats.table.settle();
  return { ...seats, ...view };
}

function report(): HTMLDialogElement {
  return find<HTMLDialogElement>("dialog.report");
}

function radio(words: string): HTMLInputElement {
  const label = [...report().querySelectorAll("label")].find(
    (each) => each.textContent?.trim() === words,
  );
  const input = label?.querySelector("input");
  if (!input) throw new Error(`no radio reads ${words}`);
  return input;
}

async function sendReport(reply: Reply, note = "Every move was instant."): Promise<void> {
  answer("POST /api/reports", reply);
  button("Report keltz")?.click();
  radio(CHEATING).checked = true;
  find<HTMLTextAreaElement>("#report-note").value = note;
  button("Send report")?.click();
  await settle();
}

standInServer();

beforeEach(() => {
  showPage("play");
  polyfillDialogs();
});

describe("report", () => {
  it("report: the button shows to a player after a game against a named opponent, and not to a spectator or against a guest", () => {
    const { table, host, guest, dialog } = (() => {
      const seats = seated();
      return { ...seats, ...viewOf(seats.guest.game) };
    })();
    // In play, the result dialog is closed and the slot hidden.
    expect(isShown(find(".result-report", dialog))).toBe(false);
    matchOf(host).surrender();
    table.settle();
    expect(dialog.open).toBe(true);
    const slot = find(".result-report", dialog);
    expect(isShown(slot)).toBe(true);
    expect(slot.nextElementSibling?.matches(".result-actions")).toBe(true);
    expect(button("Report keltz")).toBeDefined();
    expect(guest.game.seatToken).toBe(table.room.record.seats.south?.token);

    showPage("play");
    const watched = seated();
    const watcher = watched.table.watcher();
    const spectator = viewOf(watcher.game);
    matchOf(watched.host).surrender();
    watched.table.settle();
    expect(spectator.dialog.open).toBe(true);
    expect(isShown(find(".result-report", spectator.dialog))).toBe(false);

    // keltz's page, against a guest.
    showPage("play");
    const guests = seated(null);
    const against = viewOf(guests.host.game);
    matchOf(guests.guest).surrender();
    guests.table.settle();
    expect(against.dialog.open).toBe(true);
    expect(isShown(find(".result-report", against.dialog))).toBe(false);
  });

  it("report: the dialog opens on the first reason, and Cancel returns focus to the button", () => {
    ended();
    const opener = button("Report keltz");
    opener?.click();
    expect(report().open).toBe(true);
    expect(find("#report-heading").textContent).toBe("Report keltz");
    expect(find(".report-intro").textContent).toBe(
      "Moderators read every report. keltz won't learn who sent it.",
    );
    const rules = find(".report-intro + .hint", report());
    expect(rules.textContent).toBe(
      "You can report a player who broke the terms' rules on Fair play, Conduct, or Accounts. Each link opens in a new tab.",
    );
    expect([...rules.querySelectorAll("a")].map((each) => each.getAttribute("href"))).toEqual([
      "/terms#fair-play",
      "/terms#conduct",
      "/terms#accounts",
    ]);
    const reasons = find("fieldset", report());
    expect(reasons.getAttribute("role")).toBe("radiogroup");
    expect(find("legend", reasons).textContent).toBe("What happened?");
    expect([...reasons.querySelectorAll("label")].map((each) => each.textContent)).toEqual([
      "Their name is offensive or pretends to be someone else",
      CHEATING,
      "They stalled or spoiled the game on purpose",
      "Something else",
    ]);
    expect(find("#report-note-hint").textContent).toBe(
      "Optional, and needed for Something else. Up to 500 characters. Only moderators read it.",
    );
    expect(document.activeElement).toBe(
      radio("Their name is offensive or pretends to be someone else"),
    );
    expect(find("#report-note").getAttribute("aria-describedby")).toBe(
      "report-note-hint report-note-error",
    );
    button("Cancel")?.click();
    expect(report().open).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(sent).toEqual([]);
  });

  it("report: sending without a reason, or Something else without details, shows the error beside it with focus moved there", () => {
    ended();
    button("Report keltz")?.click();
    button("Send report")?.click();
    const reasons = find("fieldset", report());
    expect(find("#report-reason-error").textContent).toBe("Choose what happened.");
    expect(reasons.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(
      radio("Their name is offensive or pretends to be someone else"),
    );

    radio("Something else").checked = true;
    find<HTMLTextAreaElement>("#report-note").value = "   ";
    button("Send report")?.click();
    expect(reasons.hasAttribute("aria-invalid")).toBe(false);
    expect(find("#report-note-error").textContent).toBe("Say what happened.");
    expect(find("#report-note").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(find("#report-note"));
    expect(sent).toEqual([]);
  });

  it("report: a sent report closes the dialog, marks the button Reported, and thanks in the status line", async () => {
    const { table, guest, dialog } = ended();
    await sendReport({ status: 201, body: { reportedName: "keltz" } });
    expect(sent).toEqual([
      {
        key: "POST /api/reports",
        body: {
          room: table.room.record.id,
          token: guest.game.seatToken,
          reason: "cheating",
          note: "Every move was instant.",
        },
      },
    ]);
    expect(report().open).toBe(false);
    const done = button("Reported");
    expect(done?.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(done);
    expect(find(".result-said", dialog).textContent).toBe(THANKS);
    // Pressed again, it does nothing.
    done?.click();
    expect(report().open).toBe(false);
  });

  it("report: each refusal shows its words", async () => {
    const cases: [Reply, string][] = [
      [refused(409, "reported"), "You've already reported keltz for this game."],
      [refused(429, "reports-today"), "You've sent 10 reports today. You can send more tomorrow."],
      [refused(410, "gone"), "This game's room has closed, so it can't be reported from here."],
      [refused(403, "no-seat"), "This browser didn't play in this game, so it can't report it."],
      [refused(403, "closed"), "Your account is closed, so it can't send reports."],
      [refused(404, "not-found"), "keltz deleted their account, so they can't be reported."],
      [refused(401, "signed-out"), "You were signed out. Sign in again, then come back to report."],
      [refused(409, "state"), "A rematch has begun, so the last game can't be reported any more."],
      [{ status: 429 }, PROBLEMS.rate],
      ["offline", PROBLEMS.network],
    ];
    ended();
    for (const [reply, words] of cases) {
      await sendReport(reply);
      expect(report().open, words).toBe(true);
      expect(find(".report-status").textContent?.trim(), words).toBe(words);
      button("Cancel")?.click();
    }
    expect(button("Report keltz")).toBeDefined();
  });

  it("report: signed out, the dialog says to sign in, with a link that opens a new tab", () => {
    ended(false);
    button("Report keltz")?.click();
    expect(report().open).toBe(true);
    expect(isShown(find(".report-form"))).toBe(false);
    expect(find(".report-sign-in p").textContent).toBe(
      "To report a player, sign in or make an account, then come back to this game. Moderators tell the player who reported what they decided, so a report needs an account.",
    );
    const link = find<HTMLAnchorElement>(".report-sign-in a");
    expect(link.textContent).toBe("Sign in (opens in a new tab)");
    expect(link.getAttribute("href")).toBe("/account");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(document.activeElement).toBe(link);
    button("Close")?.click();
    expect(report().open).toBe(false);
    expect(document.activeElement).toBe(button("Report keltz"));
  });

  it("report: in the apps, which can't sign in, there is no Report button", () => {
    const seats = seated();
    const { dialog } = viewOf(seats.guest.game, true, true);
    matchOf(seats.host).surrender();
    seats.table.settle();
    expect(dialog.open).toBe(true);
    expect(isShown(find(".result-report", dialog))).toBe(false);
  });

  it("report: a rematch that begins while the dialog is open closes it", () => {
    const { table, host, guest } = ended();
    button("Report keltz")?.click();
    expect(report().open).toBe(true);
    guest.game.rematch();
    host.game.rematch();
    table.settle();
    expect(guest.game.match?.state.result).toBeNull();
    expect(report().open).toBe(false);
  });
});

// Reporting a name from a profile, from the profiles plan's interface:
// createNameReport(doc, storage, name, button, said), on profile.html's own Report button, saying
// its thanks in the profile's status line.
describe("name report", () => {
  const INTRO =
    "Report a name that is offensive or pretends to be someone else. Moderators read every report, and keltz won't learn who sent it. To report how someone played, use Report on that game's result.";
  const NOTE = "It copies another player's name.";

  /** profile.html with its profile shown, and keltz's name report on its button; mira's device. */
  function profileOf(signedInAs: string | null = "mira"): HTMLButtonElement {
    showPage("profile");
    polyfillDialogs();
    find(".profile").hidden = false;
    const storage = fakeStorage();
    if (signedInAs) storage.setItem(ACCOUNT_KEY, signedInAs);
    const opener = find<HTMLButtonElement>(".profile-report button");
    createNameReport(document, storage, "keltz", opener, find(".report-said"));
    return opener;
  }

  async function sendName(opener: HTMLButtonElement, reply: Reply): Promise<void> {
    answer("POST /api/reports", reply);
    opener.click();
    find<HTMLTextAreaElement>("#report-note").value = NOTE;
    button("Send report")?.click();
    await settle();
  }

  // Profiles plan, test 43. Only the name is on show on a profile, so the dialog offers no
  // reasons: the report's reason is always the name.
  it("a name report from a profile: its words, its body, and its answers", async () => {
    const opener = profileOf();
    opener.click();
    expect(report().open).toBe(true);
    expect(find("#report-heading").textContent).toBe("Report keltz's name");
    expect(report().getAttribute("aria-labelledby")).toBe("report-heading");
    expect(find(".report-intro").textContent).toBe(INTRO);
    expect(report().querySelector("fieldset")).toBeNull();
    expect(report().querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect(find('label[for="report-note"]').textContent).toBe("Details");
    expect(find("#report-note-hint").textContent).toBe(
      "Optional. Up to 500 characters. Only moderators read it.",
    );
    button("Cancel")?.click();
    expect(report().open).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(sent).toEqual([]);

    const refusals: [Reply, string][] = [
      [
        refused(409, "reported"),
        "You've already reported keltz's name. A moderator will look at it.",
      ],
      [refused(422, "self"), "You can't report your own name."],
      [refused(429, "reports-today"), "You've sent 10 reports today. You can send more tomorrow."],
      [refused(404, "not-found"), "keltz deleted their account, so they can't be reported."],
      ["offline", PROBLEMS.network],
    ];
    for (const [reply, words] of refusals) {
      await sendName(opener, reply);
      expect(report().open, words).toBe(true);
      expect(find(".report-status").textContent?.trim(), words).toBe(words);
      button("Cancel")?.click();
    }

    sent.length = 0;
    await sendName(opener, { status: 201, body: { reportedName: "keltz" } });
    expect(sent).toEqual([
      { key: "POST /api/reports", body: { name: "keltz", reason: "name", note: NOTE } },
    ]);
    expect(report().open).toBe(false);
    expect(opener.textContent).toBe("Reported");
    expect(opener.getAttribute("aria-disabled")).toBe("true");
    // The thanks is said on the page, in a status line a screen reader announces.
    const said = [...document.querySelectorAll('[role="status"]')]
      .filter((line) => isShown(line))
      .map((line) => line.textContent?.replace(/\s+/g, " ").trim());
    expect(said).toContain(THANKS);
    // Pressed again, it does nothing.
    opener.click();
    expect(report().open).toBe(false);
    expect(sent).toHaveLength(1);

    const signedOut = profileOf(null);
    signedOut.click();
    expect(report().open).toBe(true);
    expect(find("#report-heading").textContent).toBe("Report keltz's name");
    expect(isShown(find(".report-form"))).toBe(false);
    expect(find(".report-sign-in p").textContent).toBe(
      "To report a player, sign in or make an account, then come back to this profile. Moderators tell the player who reported what they decided, so a report needs an account.",
    );
    const link = find<HTMLAnchorElement>(".report-sign-in a");
    expect(link.textContent).toBe("Sign in (opens in a new tab)");
    expect(link.getAttribute("href")).toBe("/account");
    expect(link.getAttribute("target")).toBe("_blank");
    button("Close")?.click();
    expect(report().open).toBe(false);
    expect(document.activeElement).toBe(signedOut);
  });

  // With no reason to choose, the dialog opens on the note, the first thing to fill in, and an
  // empty note sends the report.
  it("a name report opens with focus on the note, and sends with none", async () => {
    const opener = profileOf();
    opener.click();
    expect(document.activeElement).toBe(find("#report-note"));
    answer("POST /api/reports", { status: 201, body: { reportedName: "keltz" } });
    button("Send report")?.click();
    await settle();
    expect(sent).toEqual([
      { key: "POST /api/reports", body: { name: "keltz", reason: "name", note: "" } },
    ]);
  });
});
