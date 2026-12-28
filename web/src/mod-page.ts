// The moderators' page, /mod: once a moderator confirms with a passkey that checks their
// fingerprint, face, or PIN, it lists the open reports by player, opens a player's case, linked to
// their profile, with each reported game's log, takes an action on the account, and pages through
// the moderation log. The page holds nothing secret: every route it reads checks the role.
import { RULED, TERM_NAMES } from "@spirecrown/protocol/moderation-views";
import { profilePath } from "@spirecrown/protocol/profiles";
import { ratingText } from "@spirecrown/protocol/ratings";
import { count, day } from "@spirecrown/protocol/words";
import type {
  Action,
  CaseView,
  GameSnapshot,
  LogEntry,
  QueueEntry,
  ReportReason,
  ReportView,
  MUTE_DAYS,
  Term,
} from "@spirecrown/protocol/moderation-views";
import { confirmModerator, PROBLEMS } from "./account-api";
import { showAccountLink, startSync } from "./account-link";
import { api, oneAtATime } from "./api";
import type { Problem, Result } from "./api";
import { announce, beside, find, html, setText } from "./dom";
import { listOf } from "./lists";
import type { SiteStore } from "./storage";
import { writeYears } from "./year";

/** The log answers this many rows a page; fewer means there are none older. */
const LOG_PAGE = 50;

const REASONS: Record<ReportReason, string> = {
  name: "name",
  cheating: "cheating",
  conduct: "conduct",
  other: "something else",
};

const OUTCOMES: Record<NonNullable<ReportView["outcome"]> | "open", string> = {
  open: "Open.",
  acted: "Acted on.",
  dismissed: "Dismissed.",
};

/** What the find field says when no account has the name. */
const NO_PLAYER = "No player has that name.";

/** What an action did, as the history and the log name it. */
function deed(entry: LogEntry): string {
  switch (entry.action) {
    case "rename":
      return `Reset the name to ${entry.newName ?? ""}`;
    case "mute":
      return `Muted phrases until ${day(entry.endsAt ?? entry.at)}`;
    case "unmute":
      return "Lifted the mute";
    case "close":
      return "Closed the account";
    case "reopen":
      return "Reopened the account";
    case "dismiss":
      return `Dismissed ${count(entry.reports, "report")}`;
    case "reset-rating":
      return "Reset the rating";
    case "grant":
      return "Made a moderator";
    case "revoke":
      return "No longer a moderator";
  }
}

/** A log row: when, who, the player if `player`, what, under which rule, and why. */
function logRow(doc: Document, entry: LogEntry, player: boolean): HTMLTableRowElement {
  return html(
    doc,
    "tr",
    {},
    html(doc, "td", {}, day(entry.at)),
    html(doc, "td", {}, entry.moderatorName ?? "The database"),
    ...(player ? [html(doc, "td", {}, entry.accountName)] : []),
    html(doc, "td", {}, deed(entry)),
    html(doc, "td", {}, entry.term ? TERM_NAMES[entry.term] : ""),
    html(doc, "td", {}, entry.reason),
  );
}

/** The button's words for an action on `name`, which `open` open reports may resolve. */
function actionWords(action: Action, name: string, days: number, open: number): string {
  switch (action) {
    case "rename":
      return `Reset ${name}'s name`;
    case "mute":
      return `Mute ${name} for ${count(days, "day")}`;
    case "unmute":
      return `Lift ${name}'s mute`;
    case "close":
      return `Close ${name}'s account`;
    case "reopen":
      return `Reopen ${name}'s account`;
    case "dismiss":
      return `Dismiss ${count(open, "report")}`;
    case "reset-rating":
      return `Reset ${name}'s rating`;
  }
}

/** What the status line says once an action on `name` is done, and `resolved` reports with it. */
function doneWords(action: Action, name: string, after: CaseView, resolved: number): string {
  const and =
    resolved > 0
      ? `, and ${count(resolved, "report")} ${resolved === 1 ? "is" : "are"} resolved`
      : "";
  switch (action) {
    case "rename":
      return `${name}'s name is reset to ${after.account.name}${and}. They choose a new one on their account page.`;
    case "mute":
      return `${name}'s phrases are muted until ${day(after.account.mutedUntil ?? 0)}${and}.`;
    case "unmute":
      return `${name}'s phrases are no longer muted${and}.`;
    case "close":
      return `${name}'s account is closed${and}.`;
    case "reopen":
      return `${name}'s account is open again${and}.`;
    case "dismiss":
      return `${count(resolved, "report")} about ${name} ${resolved === 1 ? "is" : "are"} dismissed.`;
    case "reset-rating":
      return `${name}'s rating is reset to 1500, as a new player's${and}.`;
  }
}

/** Whether the action can be taken on the account as it is now. */
function applies(action: Action, { account, open }: CaseView): boolean {
  switch (action) {
    case "rename":
      return !account.renameDue;
    case "mute":
      return true;
    case "unmute":
      return account.mutedUntil !== null;
    case "close":
      return !account.closed;
    case "reopen":
      return account.closed;
    case "dismiss":
      return open > 0;
    case "reset-rating":
      return account.rating !== null;
  }
}

/** The account's standing in words: "Open", or what the moderators left it with. */
function standingWords({ account, log }: CaseView): string {
  const closedAt = log.find((each) => each.action === "close")?.at;
  return (
    [
      account.closed && (closedAt ? `Closed since ${day(closedAt)}` : "Closed"),
      account.mutedUntil !== null && `Phrases muted until ${day(account.mutedUntil)}`,
      account.renameDue && "Choosing a new name",
    ]
      .filter(Boolean)
      .join("; ") || "Open"
  );
}

/** Shows the moderators' page: the verify step first, when the hour has run out. */
export async function showModeration(doc: Document, storage: SiteStore): Promise<void> {
  writeYears(doc);
  showAccountLink(doc, storage);
  startSync(storage);
  const status = find(doc, ".mod-status");
  const refused = find<HTMLElement>(doc, ".refused");
  const verify = find<HTMLElement>(doc, ".verify");
  const queue = find<HTMLElement>(doc, ".queue");
  const findForm = find<HTMLFormElement>(doc, ".find");
  const findName = find<HTMLInputElement>(findForm, "#find-name");
  const findError = find(findForm, "#find-error");
  const caseView = find<HTMLElement>(doc, ".case");
  const game = find<HTMLElement>(caseView, ".game");
  const form = find<HTMLFormElement>(caseView, ".act");
  const ruleSet = find<HTMLFieldSetElement>(form, ".rule");
  const ruleError = find(form, "#rule-error");
  const days = find<HTMLElement>(form, ".days");
  const daysSelect = find<HTMLSelectElement>(days, "select");
  const reason = find<HTMLTextAreaElement>(form, "#action-reason");
  const reasonError = find(form, "#action-reason-error");
  const submit = find<HTMLButtonElement>(form, 'button[type="submit"]');
  const logSection = find<HTMLElement>(doc, ".mod-log");
  const logRows = find(logSection, ".log-rows");
  const older = find<HTMLButtonElement>(logSection, ".older");

  /** The case on show. */
  let shown: CaseView | null = null;
  /** Whether the moderator confirmed on this page, so that a later verify means the hour ran out. */
  let confirmed = false;
  /** A request on its way: buttons pressed meanwhile do nothing. */
  const act = oneAtATime();

  /** Shows the refused or verify section for a problem that bars the page, or says it in the status line. */
  function failed(problem: Problem): void {
    if (problem === "signed-out" || problem === "not-moderator") {
      for (const section of [verify, queue, findForm, caseView, logSection]) section.hidden = true;
      refused.hidden = false;
      find<HTMLElement>(refused, ".sign-in-line").hidden = problem !== "signed-out";
      // The control that had focus is hidden with its section.
      refused.focus();
      if (confirmed) announce(status, PROBLEMS[problem]);
      return;
    }
    if (problem === "verify") {
      verify.hidden = false;
      find<HTMLElement>(verify, "h2").focus();
      if (confirmed) announce(status, "It's been an hour. Confirm it's you again.");
      return;
    }
    announce(status, PROBLEMS[problem]);
  }

  /** The queue and the log, drawn afresh. Whether the moderator could read them. */
  async function showLists(): Promise<boolean> {
    const [entries, log] = await Promise.all([
      api<QueueEntry[]>("/api/mod/queue", { method: "GET" }),
      api<LogEntry[]>("/api/mod/log", { method: "GET" }),
    ]);
    if (!entries.ok) {
      failed(entries.problem);
      return false;
    }
    verify.hidden = true;
    queue.hidden = false;
    findForm.hidden = false;
    find(queue, "tbody").replaceChildren(
      ...entries.data.map((entry) => {
        const open = html(doc, "button", { type: "button" }, entry.name);
        open.addEventListener(
          "click",
          act(() => openCase(`/api/mod/accounts/${entry.id}`)),
        );
        return html(
          doc,
          "tr",
          {},
          html(doc, "th", { scope: "row" }, open),
          html(doc, "td", {}, String(entry.reports)),
          html(doc, "td", {}, String(entry.reporters)),
          html(doc, "td", {}, listOf(entry.reasons.map((each) => REASONS[each]))),
          html(doc, "td", {}, day(entry.oldest)),
        );
      }),
    );
    find<HTMLElement>(queue, ".table-scroll").hidden = entries.data.length === 0;
    find<HTMLElement>(queue, ".queue-empty").hidden = entries.data.length > 0;
    if (log.ok) showLog(log.data, false);
    return true;
  }

  function showLog(entries: LogEntry[], more: boolean): void {
    const rows = entries.map((entry) => logRow(doc, entry, true));
    if (more) logRows.append(...rows);
    else logRows.replaceChildren(...rows);
    logSection.hidden = false;
    older.hidden = entries.length < LOG_PAGE;
    older.dataset.before = String(entries.at(-1)?.id ?? "");
  }

  /** Reads a case and shows it, its heading focused; not-found goes beside the find field. */
  async function openCase(path: string): Promise<void> {
    const read = await api<CaseView>(path, { method: "GET" });
    if (!read.ok && read.problem === "not-found") {
      return beside(findName, findError, NO_PLAYER);
    }
    if (!read.ok) return failed(read.problem);
    beside(findName, findError, "");
    showCase(read.data);
  }

  /** Clears the action form's errors, as each try and each case starts with none. */
  function clearErrors(): void {
    beside(ruleSet, ruleError, "");
    beside(reason, reasonError, "");
  }

  /** Shows the case with an empty action form, its heading focused, as each new view's is. */
  function showCase(next: CaseView): void {
    shown = next;
    form.reset();
    clearErrors();
    const { account } = next;
    caseView.hidden = false;
    game.hidden = true;
    find(caseView, "h2").replaceChildren(
      html(doc, "a", { href: profilePath(account.name) }, account.name),
    );
    setText(find(caseView, ".case-made"), day(account.createdAt));
    setText(find(caseView, ".case-standing"), standingWords(next));
    setText(
      find(caseView, ".case-rating"),
      account.rating ? ratingText(account.rating) : "Not rated yet",
    );
    find(caseView, ".case-reports").replaceChildren(
      ...next.reports.map((report) => {
        const from = report.reporterName ? `from ${report.reporterName}` : "from a deleted account";
        const note = report.note ? ` “${report.note}”` : "";
        const outcome = OUTCOMES[report.outcome ?? "open"];
        // A report sent from a profile names no game, so it has none to show.
        if (report.room === null) {
          const said = `${day(report.at)}, the name, ${from}, from their profile.${note} ${outcome}`;
          return html(doc, "li", {}, said);
        }
        const show = html(doc, "button", { type: "button" }, "Show the game");
        show.addEventListener(
          "click",
          act(() => showGame(report.id)),
        );
        return html(
          doc,
          "li",
          {},
          `${day(report.at)}, ${REASONS[report.reason]}, ${from}.${note} ${outcome} `,
          show,
        );
      }),
    );
    find<HTMLElement>(caseView, ".case-no-reports").hidden = next.reports.length > 0;
    find(caseView, ".history").replaceChildren(
      ...next.log.map((entry) => logRow(doc, entry, false)),
    );
    for (const radio of form.querySelectorAll<HTMLInputElement>('input[name="action"]')) {
      const fits = applies(radio.value as Action, next);
      // Each radio sits in its label, which goes with it.
      (radio.parentElement as HTMLElement).hidden = !fits;
      if (!fits) radio.checked = false;
    }
    showChoice();
    find<HTMLElement>(caseView, "h2").focus();
  }

  async function showGame(id: string): Promise<void> {
    const read = await api<GameSnapshot>(`/api/mod/reports/${id}/game`, { method: "GET" });
    if (!read.ok) return failed(read.problem);
    const { names, reporter, setup, record, result } = read.data;
    // The rules load only for a game a moderator opens, so the page itself loads no engine.
    const [{ Match }, { SIDE_NAMES }] = await Promise.all([import("./match"), import("./names")]);
    const who = (side: "north" | "south") => `${SIDE_NAMES[side]}: ${names[side] ?? "a guest"}.`;
    setText(
      find(game, ".game-players"),
      `${who("north")} ${who("south")} Reported by ${SIDE_NAMES[reporter]}.`,
    );
    let lines: string[] | null = null;
    try {
      const match = Match.watched(setup, record);
      // Each entry carries its own draws, so changed rules can replay to an end the game didn't have.
      if (JSON.stringify(match.state.result) === JSON.stringify(result)) lines = match.log;
    } catch {
      // Rules that refuse the record: it shows as it is.
    }
    find(game, ".game-log").replaceChildren(
      ...(lines ?? []).map((line) => html(doc, "li", {}, line)),
    );
    find<HTMLElement>(game, ".game-note").hidden = lines !== null;
    const raw = find<HTMLElement>(game, ".game-record");
    raw.hidden = lines !== null;
    raw.textContent = lines === null ? JSON.stringify(read.data, null, 2) : "";
    game.hidden = false;
    game.focus();
  }

  function chosen(name: string): string | undefined {
    return form.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value;
  }

  /** Shows the days and the rule as the chosen action needs them, and names the button for it. */
  function showChoice(): void {
    const action = chosen("action") as Action | undefined;
    days.hidden = action !== "mute";
    ruleSet.hidden = !action || !RULED.includes(action);
    submit.hidden = !action || !shown;
    if (action && shown) {
      setText(
        submit,
        actionWords(action, shown.account.name, Number(daysSelect.value), shown.open),
      );
    }
  }

  form.addEventListener("change", showChoice);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    act(async () => {
      const action = chosen("action") as Action | undefined;
      if (!action || !shown) return;
      const term = chosen("rule") as Term | undefined;
      const firstRule = find<HTMLElement>(ruleSet, "input");
      clearErrors();
      if (RULED.includes(action) && !term) {
        return beside(ruleSet, ruleError, "Choose the rule it breaks.", firstRule);
      }
      if (!reason.value.trim()) {
        return beside(reason, reasonError, "Write why, in words the player will read.");
      }
      const before = shown;
      const body = {
        account: before.account.id,
        action,
        reason: reason.value,
        ...(RULED.includes(action) && { term }),
        ...(action === "mute" && { days: Number(daysSelect.value) as (typeof MUTE_DAYS)[number] }),
      };
      const done: Result<CaseView> = await api("/api/mod/actions", { body });
      const { name } = before.account;
      if (!done.ok && done.problem === "state") {
        await openCase(`/api/mod/accounts/${before.account.id}`);
        return announce(status, `${name}'s account changed since you opened it. Here it is now.`);
      }
      if (!done.ok) return failed(done.problem);
      showCase(done.data);
      announce(status, doneWords(action, name, done.data, before.open - done.data.open));
      await showLists();
    })();
  });

  findForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = findName.value.trim();
    if (!name) return beside(findName, findError, NO_PLAYER);
    act(() => openCase(`/api/mod/names/${encodeURIComponent(name)}`))();
  });

  older.addEventListener(
    "click",
    act(async () => {
      const read = await api<LogEntry[]>(`/api/mod/log?before=${older.dataset.before ?? ""}`, {
        method: "GET",
      });
      if (!read.ok) return failed(read.problem);
      showLog(read.data, true);
      // The button goes with the oldest page, so focus moves to the table it filled.
      if (older.hidden) find<HTMLElement>(logSection, ".table-scroll").focus();
    }),
  );

  find(verify, ".confirm").addEventListener(
    "click",
    act(async () => {
      const done = await confirmModerator();
      if (!done.ok && done.problem === "sign-in-cancelled") {
        return announce(status, "Confirming was cancelled or took too long. Try again.");
      }
      // A passkey that checked no fingerprint, face, or PIN: the page stays at this step.
      if (!done.ok && done.problem === "verify") return announce(status, PROBLEMS.verify);
      if (!done.ok) return failed(done.problem);
      confirmed = true;
      announce(status, "");
      if (await showLists()) find<HTMLElement>(queue, "h2").focus();
    }),
  );

  if (await showLists()) confirmed = true;
}
