// @vitest-environment jsdom
//
// The moderators' page, mod.html wired by showModeration. `fetch` is the stand-in server, and the
// passkey ceremony is SimpleWebAuthn's call, mocked. A reported game is a real one, played at a
// table and copied by the server's own Room.report, so its log is the engine's.
import { startAuthentication } from "@simplewebauthn/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CaseView, LogEntry, QueueEntry, ReportView } from "@spirecrown/protocol";
import { PROBLEMS } from "../src/api";
import { showModeration } from "../src/mod-page";
import { button, isShown, polyfillDialogs, showPage, shownText } from "./dom-helpers";
import { answer, ok, refused, sent, settle, standInServer } from "./fetch-helpers";
import { memory } from "./helpers";
import { matchOf, openTable } from "./online-helpers";

vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: vi.fn(() => true),
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

const DAY_10 = Date.UTC(2026, 11, 10, 12);
const DAY_17 = Date.UTC(2026, 11, 17, 12);
const KELTZ = "0".repeat(25) + "k";
const BOB = "0".repeat(25) + "b";
const REASON = "You played moves chosen by a program in several games.";

const QUEUE: QueueEntry[] = [
  {
    id: KELTZ,
    name: "keltz",
    reports: 3,
    reporters: 2,
    reasons: ["cheating", "conduct"],
    oldest: DAY_10,
  },
  { id: BOB, name: "bob", reports: 1, reporters: 1, reasons: ["name"], oldest: DAY_10 },
];

function reportOf(id: string, change: Partial<ReportView> = {}): ReportView {
  return {
    id,
    at: DAY_10,
    reporterName: "ann",
    reason: "cheating",
    note: "Every move was instant.",
    room: "k7m2q9xr4t",
    outcome: null,
    resolvedAt: null,
    ...change,
  };
}

function entry(id: number, change: Partial<LogEntry> = {}): LogEntry {
  return {
    id,
    at: DAY_10,
    moderatorName: "wren",
    accountName: "keltz",
    action: "close",
    term: "fair-play",
    reason: REASON,
    endsAt: null,
    newName: null,
    reports: 3,
    ...change,
  };
}

function caseOf(change: Partial<CaseView["account"]> = {}, rest: Partial<CaseView> = {}): CaseView {
  const reports = rest.reports ?? [
    reportOf("r1"),
    reportOf("r2", { reason: "conduct", note: "" }),
    reportOf("r3", { reporterName: null }),
  ];
  return {
    account: {
      id: KELTZ,
      name: "keltz",
      createdAt: DAY_10,
      closed: false,
      mutedUntil: null,
      renameDue: false,
      rating: null,
      ...change,
    },
    reports,
    open: reports.filter((each) => each.outcome === null).length,
    log: [],
    ...rest,
  };
}

/** mod.html, wired, after the server answered the queue and the log. */
async function open(queue: Parameters<typeof answer>[1] = ok(QUEUE)): Promise<void> {
  showPage("mod");
  polyfillDialogs();
  answer("GET /api/mod/queue", queue);
  answer("GET /api/mod/log", ok([]));
  await showModeration(document, memory());
}

function find<E extends Element = HTMLElement>(selector: string): E {
  const found = document.querySelector<E>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
}

function text(selector: string): string {
  return find(selector).textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function status(): string {
  return text(".mod-status");
}

function shown(selector: string): boolean {
  return isShown(document.querySelector(selector));
}

function cells(row: Element): string[] {
  return [...row.children].map((cell) => cell.textContent?.trim() ?? "");
}

async function press(words: string): Promise<void> {
  const found = button(words);
  if (!found) throw new Error(`no shown button reads ${words}`);
  found.click();
  await settle();
}

/** The shown radio whose label reads these words. */
function radio(words: string): HTMLInputElement | undefined {
  return (
    [...document.querySelectorAll<HTMLLabelElement>(".act label")]
      .find((each) => isShown(each) && each.textContent?.trim() === words)
      ?.querySelector("input") ?? undefined
  );
}

function choose(words: string): void {
  const found = radio(words);
  if (!found) throw new Error(`no shown radio reads ${words}`);
  found.click();
}

/** Opens keltz's case from the queue. */
async function openKeltz(shownCase: CaseView = caseOf()): Promise<void> {
  answer(`GET /api/mod/accounts/${KELTZ}`, ok(shownCase));
  await press("keltz");
}

standInServer();

afterEach(() => {
  vi.mocked(startAuthentication).mockReset();
});

describe("mod", () => {
  it("mod: a player or a signed-out visitor sees only This page is for Spirecrown's moderators", async () => {
    for (const [problem, signIn] of [
      ["signed-out", true],
      ["not-moderator", false],
    ] as const) {
      await open(refused(problem === "signed-out" ? 401 : 403, problem));
      expect(shown(".refused"), problem).toBe(true);
      expect(text(".refused p")).toBe("This page is for Spirecrown's moderators.");
      expect(shown(".sign-in-line"), problem).toBe(signIn);
      for (const section of [".verify", ".queue", ".find", ".case", ".mod-log"]) {
        expect(shown(section), section).toBe(false);
      }
    }
    expect(find(".sign-in-line a").getAttribute("href")).toBe("/account");
  });

  // Review: a session that ended while the page was open hid the focused control and said nothing.
  it("mod: signed out while the page is open says so and moves focus to why", async () => {
    await open();
    await openKeltz();
    answer("GET /api/mod/reports/r1/game", refused(401, "signed-out"));
    button("Show the game")?.click();
    await settle();
    expect(shown(".refused")).toBe(true);
    expect(shown(".case")).toBe(false);
    expect(document.activeElement).toBe(find(".refused"));
    expect(status()).toBe(PROBLEMS["signed-out"]);
  });

  it("mod: verify asks for the passkey with user verification required, then shows the queue", async () => {
    await open(refused(403, "verify"));
    expect(shown(".verify")).toBe(true);
    expect(shown(".queue")).toBe(false);
    expect(document.activeElement).toBe(find("#verify-heading"));
    expect(status()).toBe("");

    const options = { challenge: "x", rpId: "localhost", userVerification: "required" };
    answer("POST /api/mod/confirm/options", ok({ challenge: "c".repeat(43), options }));
    vi.mocked(startAuthentication).mockRejectedValueOnce(
      Object.assign(new Error("closed"), { name: "NotAllowedError" }),
    );
    await press("Confirm with your passkey");
    expect(status()).toBe("Confirming was cancelled or took too long. Try again.");

    vi.mocked(startAuthentication).mockResolvedValue({ id: "p1" } as never);
    answer("POST /api/mod/confirm", refused(400, "verify"));
    await press("Confirm with your passkey");
    expect(status()).toBe(PROBLEMS.verify);
    expect(shown(".verify")).toBe(true);

    answer("POST /api/mod/confirm", ok({ name: "wren" }));
    answer("GET /api/mod/queue", ok(QUEUE));
    await press("Confirm with your passkey");
    expect(vi.mocked(startAuthentication).mock.calls.at(-1)?.[0].optionsJSON.userVerification).toBe(
      "required",
    );
    expect(shown(".verify")).toBe(false);
    expect(shown(".queue")).toBe(true);
    expect(document.activeElement).toBe(find("#queue-heading"));

    // An hour on, the next request brings the step back, saying why.
    answer(`GET /api/mod/accounts/${KELTZ}`, refused(403, "verify"));
    await press("keltz");
    expect(shown(".verify")).toBe(true);
    expect(document.activeElement).toBe(find("#verify-heading"));
    expect(status()).toBe("It's been an hour. Confirm it's you again.");
  });

  it("mod: the queue is a captioned table, and a player's button opens their case, focused on its heading", async () => {
    await open();
    expect(text(".queue caption")).toBe("Players with open reports, most reporters first");
    expect(cells(find(".queue thead tr"))).toEqual([
      "Player",
      "Reports",
      "Reporters",
      "Reasons",
      "Oldest",
    ]);
    const rows = [...document.querySelectorAll(".queue tbody tr")].map(cells);
    expect(rows).toEqual([
      ["keltz", "3", "2", "cheating and conduct", "10 December 2026"],
      ["bob", "1", "1", "name", "10 December 2026"],
    ]);
    expect(find(".queue .table-scroll").getAttribute("tabindex")).toBe("0");
    expect(shown(".queue-empty")).toBe(false);

    await openKeltz(
      caseOf({}, { log: [entry(1, { action: "mute", endsAt: DAY_17, term: "conduct" })] }),
    );
    expect(document.activeElement).toBe(find("#case-heading"));
    expect(text("#case-heading")).toBe("keltz");
    expect(text(".case-made")).toBe("10 December 2026");
    expect(text(".case-standing")).toBe("Open");
    expect(
      [...document.querySelectorAll(".case-reports li")].map(
        (each) => each.firstChild?.textContent,
      ),
    ).toEqual([
      "10 December 2026, cheating, from ann. “Every move was instant.” Open. ",
      "10 December 2026, conduct, from ann. Open. ",
      "10 December 2026, cheating, from a deleted account. “Every move was instant.” Open. ",
    ]);
    expect(cells(find(".history tr"))).toEqual([
      "10 December 2026",
      "wren",
      "Muted phrases until 17 December 2026",
      "Conduct",
      REASON,
    ]);

    // Found by name, and a name no player has.
    answer("GET /api/mod/names/nobody", refused(404, "not-found"));
    find<HTMLInputElement>("#find-name").value = "nobody";
    await press("Find");
    expect(text("#find-error")).toBe("No player has that name.");
    expect(find("#find-name").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(find("#find-name"));
    answer("GET /api/mod/names/KELTZ", ok(caseOf({ closed: true }, { log: [entry(2)] })));
    find<HTMLInputElement>("#find-name").value = "KELTZ";
    await press("Find");
    expect(find("#find-name").hasAttribute("aria-invalid")).toBe(false);
    expect(text(".case-standing")).toBe("Closed since 10 December 2026");
    expect(document.activeElement).toBe(find("#case-heading"));

    // An empty queue says so.
    await open(ok([]));
    expect(shown(".queue table")).toBe(false);
    expect(text(".queue-empty")).toBe("No reports are open.");
  });

  it("mod: Show the game lists the replayed log, ending with how the game ended", async () => {
    const table = openTable();
    const host = table.player({ role: "host" });
    host.wire.account = { id: KELTZ, name: "keltz" };
    host.wire.open();
    table.settle();
    const guest = table.player({ role: "guest" });
    guest.wire.account = { id: BOB, name: "ann" };
    guest.wire.open();
    table.settle();
    guest.game.join();
    table.settle();
    matchOf(host).surrender();
    table.settle();
    const reported = table.room.report(guest.wire.token ?? "");
    if (typeof reported === "string") throw new Error(reported);

    await open();
    await openKeltz();
    answer("GET /api/mod/reports/r1/game", ok(reported.game));
    button("Show the game")?.click();
    await settle();
    expect(shown(".game")).toBe(true);
    expect(document.activeElement).toBe(find(".game"));
    expect(text(".game-players")).toBe("North: keltz. South: ann. Reported by South.");
    const lines = [...document.querySelectorAll(".game-log li")].map((each) => each.textContent);
    expect(lines).toEqual(matchOf(guest).log);
    expect(lines.at(-1)).toBe("South wins: North surrendered.");
    expect(shown(".game-note")).toBe(false);
    // Review: the log scrolls in its own box, so a keyboard must reach it, as the record's must.
    for (const box of [".game-log", ".game-record"]) {
      expect(find(box).getAttribute("tabindex"), box).toBe("0");
      expect(find(box).getAttribute("aria-label"), box).toMatch(/^Game /);
    }

    // Review: a replay that ends otherwise than the game did isn't shown as its log.
    const otherEnd = { ...reported.game, result: { kind: "draw", by: "passes" } };
    answer("GET /api/mod/reports/r1/game", ok(otherEnd));
    button("Show the game")?.click();
    await settle();
    expect(shown(".game-note")).toBe(true);
    expect(document.querySelectorAll(".game-log li")).toHaveLength(0);
    expect(JSON.parse(text(".game-record"))).toEqual(otherEnd);

    // A record this engine can't replay shows as it is.
    answer("GET /api/mod/reports/r1/game", ok({ ...reported.game, setup: { broken: true } }));
    button("Show the game")?.click();
    await settle();
    expect(text(".game-note")).toBe(
      "This game can't be replayed by this version of the rules. Its record is below.",
    );
    expect(document.querySelectorAll(".game-log li")).toHaveLength(0);
    expect(JSON.parse(text(".game-record"))).toEqual({ ...reported.game, setup: { broken: true } });

    // A report deleted since the case opened.
    answer("GET /api/mod/reports/r1/game", refused(404, "not-found"));
    button("Show the game")?.click();
    await settle();
    expect(status()).toBe("That player or report no longer exists.");
  });

  // Profiles plan, test 45. A report sent from a profile names no game, so it has none to show.
  it("a report from a profile says so and offers no game", async () => {
    const named = reportOf("r1", { reason: "name", reporterName: "mira", note: "", room: null });
    await open();
    await openKeltz(caseOf({}, { reports: [named] }));
    const reports = () => [...document.querySelectorAll(".case-reports li")];
    expect(reports()).toHaveLength(1);
    expect(reports()[0]?.textContent).toContain(
      "10 December 2026, the name, from mira, from their profile.",
    );
    expect(reports()[0]?.textContent).toContain("Open.");
    expect(button("Show the game")).toBeUndefined();

    const link = find<HTMLAnchorElement>("#case-heading a");
    expect(link.getAttribute("href")).toBe("/@/keltz");
    expect(text("#case-heading")).toBe("keltz");
    expect(document.activeElement).toBe(find("#case-heading"));

    // Beside a game's report, which keeps its words and its button.
    await openKeltz(caseOf({}, { reports: [named, reportOf("r2")] }));
    expect(reports().map((each) => each.querySelectorAll("button").length)).toEqual([0, 1]);
    expect(reports()[1]?.firstChild?.textContent).toBe(
      "10 December 2026, cheating, from ann. “Every move was instant.” Open. ",
    );
  });

  it("mod: the action form shows only what applies, names its button for the action, and needs a rule and a reason", async () => {
    await open();
    await openKeltz(caseOf({ closed: true }));
    const offered = () =>
      [...document.querySelectorAll(".act .actions-choice label")]
        .filter((each) => isShown(each))
        .map((each) => each.textContent?.trim());
    expect(offered()).toEqual([
      "Reset the name",
      "Mute phrases",
      "Reopen the account",
      "Dismiss the reports",
    ]);
    expect(shown('.act button[type="submit"]')).toBe(false);

    await openKeltz(caseOf({ mutedUntil: DAY_17, renameDue: true }, { reports: [] }));
    expect(offered()).toEqual(["Mute phrases", "Lift the mute", "Close the account"]);
    expect(text(".case-standing")).toBe(
      "Phrases muted until 17 December 2026; Choosing a new name",
    );

    await openKeltz();
    expect(shown(".days")).toBe(false);
    expect(shown(".rule")).toBe(false);
    choose("Mute phrases");
    expect(shown(".days")).toBe(true);
    expect(shown(".rule")).toBe(true);
    expect(button("Mute keltz for 1 day")).toBeDefined();
    const days = find<HTMLSelectElement>("#mute-days");
    days.value = "7";
    days.dispatchEvent(new Event("change", { bubbles: true }));
    expect(button("Mute keltz for 7 days")).toBeDefined();

    await press("Mute keltz for 7 days");
    expect(text("#rule-error")).toBe("Choose the rule it breaks.");
    expect(find(".rule").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(find('.rule input[value="fair-play"]'));
    find<HTMLInputElement>('.rule input[value="conduct"]').click();
    find<HTMLTextAreaElement>("#action-reason").value = "  ";
    await press("Mute keltz for 7 days");
    expect(find(".rule").hasAttribute("aria-invalid")).toBe(false);
    expect(text("#action-reason-error")).toBe("Write why, in words the player will read.");
    expect(find("#action-reason").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(find("#action-reason"));
    expect(sent.some(({ key }) => key === "POST /api/mod/actions")).toBe(false);

    // Dismissing takes no rule, and its button counts the open reports.
    choose("Dismiss the reports");
    expect(shown(".rule")).toBe(false);
    expect(shown(".days")).toBe(false);
    expect(button("Dismiss 3 reports")).toBeDefined();
    for (const [words, named] of [
      ["Reset the name", "Reset keltz's name"],
      ["Close the account", "Close keltz's account"],
    ] as const) {
      choose(words);
      expect(button(named), named).toBeDefined();
    }
  });

  // Review: a rule or reason error stayed, marked invalid, on the next case's untouched form.
  it("mod: a case opens with no error left from the case before", async () => {
    await open();
    await openKeltz();
    choose("Close the account");
    await press("Close keltz's account");
    expect(find(".rule").getAttribute("aria-invalid")).toBe("true");
    await openKeltz();
    expect(text("#rule-error")).toBe("");
    expect(find(".rule").hasAttribute("aria-invalid")).toBe(false);

    choose("Close the account");
    find<HTMLInputElement>('.rule input[value="conduct"]').click();
    await press("Close keltz's account");
    expect(find("#action-reason").getAttribute("aria-invalid")).toBe("true");
    await openKeltz();
    expect(text("#action-reason-error")).toBe("");
    expect(find("#action-reason").hasAttribute("aria-invalid")).toBe(false);
  });

  it("mod: an action shows its status and the new history row", async () => {
    await open();
    await openKeltz();
    const closed = caseOf(
      { closed: true },
      {
        reports: caseOf().reports.map((each) => ({ ...each, outcome: "acted" as const })),
        log: [entry(7)],
      },
    );
    answer("POST /api/mod/actions", ok(closed));
    answer("GET /api/mod/log", ok([entry(7)]));
    choose("Close the account");
    find<HTMLInputElement>('.rule input[value="fair-play"]').click();
    find<HTMLTextAreaElement>("#action-reason").value = REASON;
    await press("Close keltz's account");
    await settle();
    // The button went with the form's choice, so focus moves to the case's heading.
    expect(document.activeElement).toBe(find("#case-heading"));
    expect(sent.find(({ key }) => key === "POST /api/mod/actions")?.body).toEqual({
      account: KELTZ,
      action: "close",
      term: "fair-play",
      reason: REASON,
    });
    expect(status()).toBe("keltz's account is closed, and 3 reports are resolved.");
    expect(cells(find(".history tr"))).toEqual([
      "10 December 2026",
      "wren",
      "Closed the account",
      "Fair play",
      REASON,
    ]);
    expect(cells(find(".log-rows tr"))).toEqual([
      "10 December 2026",
      "wren",
      "keltz",
      "Closed the account",
      "Fair play",
      REASON,
    ]);
    expect(find<HTMLTextAreaElement>("#action-reason").value).toBe("");

    // The other actions' words.
    const actions: [string, string, CaseView, string, Record<string, unknown>][] = [
      [
        "Reset the name",
        "Reset keltz's name",
        caseOf({ name: "Player-7KQ2MX", renameDue: true }, { reports: [] }),
        "keltz's name is reset to Player-7KQ2MX, and 3 reports are resolved. They choose a new one on their account page.",
        { term: "accounts" },
      ],
      [
        "Mute phrases",
        "Mute keltz for 1 day",
        caseOf({ mutedUntil: DAY_17 }),
        "keltz's phrases are muted until 17 December 2026.",
        { term: "conduct", days: 1 },
      ],
      [
        "Dismiss the reports",
        "Dismiss 3 reports",
        caseOf({}, { reports: [] }),
        "3 reports about keltz are dismissed.",
        {},
      ],
    ];
    for (const [choice, words, after, said, extra] of actions) {
      await openKeltz();
      answer("POST /api/mod/actions", ok(after));
      choose(choice);
      const term = extra.term as string | undefined;
      if (term) find<HTMLInputElement>(`.rule input[value="${term}"]`).click();
      find<HTMLTextAreaElement>("#action-reason").value = REASON;
      await press(words);
      await settle();
      expect(status(), words).toBe(said);
      const posted = sent.filter(({ key }) => key === "POST /api/mod/actions").at(-1);
      expect(posted?.body, words).toMatchObject({ reason: REASON, ...extra });
    }
    await openKeltz(caseOf({ mutedUntil: DAY_17, closed: true }));
    for (const [choice, words, said] of [
      ["Lift the mute", "Lift keltz's mute", "keltz's phrases are no longer muted."],
      ["Reopen the account", "Reopen keltz's account", "keltz's account is open again."],
    ] as const) {
      answer("POST /api/mod/actions", ok(caseOf({ mutedUntil: DAY_17, closed: true })));
      choose(choice);
      find<HTMLTextAreaElement>("#action-reason").value = REASON;
      await press(words);
      await settle();
      expect(status(), words).toBe(said);
    }
  });

  it("mod: dismissing counts every open report, beyond the 50 the case lists", async () => {
    await open();
    await openKeltz(caseOf({}, { open: 60 }));
    choose("Dismiss the reports");
    answer("POST /api/mod/actions", ok(caseOf({}, { reports: [], open: 0 })));
    find<HTMLTextAreaElement>("#action-reason").value = REASON;
    await press("Dismiss 60 reports");
    await settle();
    expect(status()).toBe("60 reports about keltz are dismissed.");
    expect(radio("Dismiss the reports")).toBeUndefined();
  });

  it("mod: a state conflict reloads the case and says so", async () => {
    await open();
    await openKeltz();
    answer("POST /api/mod/actions", refused(409, "state"));
    answer(`GET /api/mod/accounts/${KELTZ}`, ok(caseOf({ closed: true })));
    choose("Close the account");
    find<HTMLInputElement>('.rule input[value="fair-play"]').click();
    find<HTMLTextAreaElement>("#action-reason").value = REASON;
    await press("Close keltz's account");
    await settle();
    expect(status()).toBe("keltz's account changed since you opened it. Here it is now.");
    expect(text(".case-standing")).toBe("Closed");
    expect(radio("Close the account")).toBeUndefined();
    expect(radio("Reopen the account")).toBeDefined();

    // Acting on one's own account.
    answer("POST /api/mod/actions", refused(403, "self"));
    choose("Reopen the account");
    find<HTMLTextAreaElement>("#action-reason").value = REASON;
    await press("Reopen keltz's account");
    expect(status()).toBe("You can't act on your own account.");
  });

  // Ratings plan, test 57. A rating that was never rated has nothing to reset.
  it("Reset the rating: its words, when it applies, and what the case says", async () => {
    const offers = () => radio("Reset the rating") !== undefined;
    const facts = () => shownText(find(".case-facts"));
    await open();
    await openKeltz();
    expect(facts()).toContain("Not rated yet");
    expect(offers()).toBe(false);
    await openKeltz(caseOf({ rating: { rating: 1540, provisional: true } }));
    expect(facts()).toMatch(/Rating:? 1540\?/);
    expect(offers()).toBe(true);

    await openKeltz(caseOf({ rating: { rating: 1612, provisional: false } }));
    expect(facts()).toMatch(/Rating:? 1612(?!\?)/);
    expect(facts()).not.toContain("Not rated yet");
    choose("Reset the rating");
    expect(shown(".rule")).toBe(true);
    expect(shown(".days")).toBe(false);
    expect(button("Reset keltz's rating")).toBeDefined();

    const reset = caseOf(
      {},
      {
        reports: caseOf().reports.map((each) => ({ ...each, outcome: "acted" as const })),
        log: [entry(8, { action: "reset-rating" })],
      },
    );
    answer("POST /api/mod/actions", ok(reset));
    find<HTMLInputElement>('.rule input[value="fair-play"]').click();
    find<HTMLTextAreaElement>("#action-reason").value = REASON;
    await press("Reset keltz's rating");
    await settle();
    expect(sent.filter(({ key }) => key === "POST /api/mod/actions").at(-1)?.body).toEqual({
      account: KELTZ,
      action: "reset-rating",
      term: "fair-play",
      reason: REASON,
    });
    expect(status()).toBe(
      "keltz's rating is reset to 1500, as a new player's, and 3 reports are resolved.",
    );
    expect(cells(find(".history tr"))).toEqual([
      "10 December 2026",
      "wren",
      "Reset the rating",
      "Fair play",
      REASON,
    ]);
    expect(facts()).toContain("Not rated yet");
    expect(offers()).toBe(false);
  });

  it("mod: the log pages back with Older entries", async () => {
    const page = Array.from({ length: 50 }, (_v, index) => entry(100 - index));
    showPage("mod");
    answer("GET /api/mod/queue", ok(QUEUE));
    answer("GET /api/mod/log", ok(page));
    await showModeration(document, memory());
    expect(text("#log-heading")).toBe("Moderation log");
    expect(text(".mod-log caption")).toBe("Every action and change of moderators, newest first");
    expect(document.querySelectorAll(".log-rows tr")).toHaveLength(50);
    expect(shown(".older")).toBe(true);

    answer(
      "GET /api/mod/log?before=51",
      ok([
        entry(50, {
          action: "grant",
          moderatorName: null,
          term: null,
          reason: "Made a moderator in the database.",
        }),
      ]),
    );
    await press("Older entries");
    expect(sent.at(-1)?.key).toBe("GET /api/mod/log?before=51");
    expect(document.querySelectorAll(".log-rows tr")).toHaveLength(51);
    expect(cells(find(".log-rows tr:last-child"))).toEqual([
      "10 December 2026",
      "The database",
      "keltz",
      "Made a moderator",
      "",
      "Made a moderator in the database.",
    ]);
    expect(shown(".older")).toBe(false);
    expect(document.activeElement).toBe(find(".mod-log .table-scroll"));
  });
});
