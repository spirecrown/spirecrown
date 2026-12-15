// Reporting an opponent after an online game: the result dialog's Report button and the report
// dialog it opens. The report proves the player sat in the game with the seat token this page
// drew, and needs an account, which it asks a signed-out player to sign in to first. The apps
// can't sign in yet (see account-link.ts), so they have no Report button.
import { otherSide } from "@spirecrown/engine";
import { NOTE_MAX, TERM_NAMES, TERMS } from "@spirecrown/protocol";
import type { ReportReason } from "@spirecrown/protocol";
import { signedInName } from "./account-link";
import { api, PROBLEMS } from "./api";
import type { Problem } from "./api";
import { announce, beside, find, html, setText } from "./dom";
import type { OnlineGame } from "./online";
import { inApp } from "./site";
import type { SiteStore } from "./storage";

const REASON_WORDS: Record<ReportReason, string> = {
  name: "Their name is offensive or pretends to be someone else",
  cheating: "They had help from a program or another person",
  conduct: "They stalled or spoiled the game on purpose",
  other: "Something else",
};

const THANKS =
  "Thanks. Your report reached the moderators. Your account page will say when one has looked at it.";

/** The words for a refused report, where they differ from the account page's. */
function refusalText(problem: Problem, name: string): string {
  switch (problem) {
    case "reported":
      return `You've already reported ${name} for this game.`;
    case "not-found":
      return `${name} deleted their account, so they can't be reported.`;
    case "closed":
      return "Your account is closed, so it can't send reports.";
    case "signed-out":
      return "You were signed out. Sign in again, then come back to report.";
    case "state":
      return "A rematch has begun, so the last game can't be reported any more.";
    default:
      return PROBLEMS[problem];
  }
}

/** The report dialog's form, and the words it shows a player who isn't signed in. */
function reportDialog(doc: Document) {
  const radios = Object.entries(REASON_WORDS).map(([reason, words]) =>
    html(
      doc,
      "label",
      {},
      html(doc, "input", { type: "radio", name: "report-reason", value: reason }),
      words,
    ),
  );
  const reasons = html(
    doc,
    "fieldset",
    { role: "radiogroup", "aria-describedby": "report-reason-error" },
    html(doc, "legend", {}, "What happened?"),
    ...radios,
    html(doc, "p", { id: "report-reason-error", class: "field-error" }),
  );
  const note = html(doc, "textarea", {
    id: "report-note",
    maxlength: NOTE_MAX,
    rows: 3,
    "aria-describedby": "report-note-hint report-note-error",
  });
  const form = html(
    doc,
    "form",
    { class: "report-form", novalidate: "" },
    html(doc, "p", { class: "report-intro" }),
    html(
      doc,
      "p",
      { class: "hint" },
      "You can report a player who broke the terms' rules on ",
      ...TERMS.flatMap((term, index) => [
        index === 0 ? "" : index === TERMS.length - 1 ? ", or " : ", ",
        html(
          doc,
          "a",
          { href: `/terms#${term}`, target: "_blank", rel: "noopener" },
          TERM_NAMES[term],
        ),
      ]),
      ". Each link opens in a new tab.",
    ),
    reasons,
    html(doc, "label", { for: "report-note" }, "Details"),
    html(
      doc,
      "p",
      { id: "report-note-hint", class: "hint" },
      `Optional, and needed for Something else. Up to ${NOTE_MAX} characters. Only moderators read it.`,
    ),
    note,
    html(doc, "p", { id: "report-note-error", class: "field-error" }),
    html(
      doc,
      "p",
      { class: "dialog-actions" },
      html(doc, "button", { type: "submit", class: "primary" }, "Send report"),
      html(doc, "button", { type: "button", class: "cancel" }, "Cancel"),
    ),
    html(doc, "p", { class: "report-status", role: "status" }),
  );
  const signIn = html(
    doc,
    "div",
    { class: "report-sign-in", hidden: "" },
    html(
      doc,
      "p",
      {},
      "To report a player, sign in or make an account, then come back to this game. Moderators tell the player who reported what they decided, so a report needs an account.",
    ),
    html(
      doc,
      "p",
      {},
      html(
        doc,
        "a",
        { href: "/account", target: "_blank", rel: "noopener" },
        "Sign in (opens in a new tab)",
      ),
    ),
    html(
      doc,
      "p",
      { class: "dialog-actions" },
      html(doc, "button", { type: "button", class: "cancel" }, "Close"),
    ),
  );
  const dialog = html(
    doc,
    "dialog",
    { class: "report form-dialog", "aria-labelledby": "report-heading" },
    html(doc, "h2", { id: "report-heading" }),
    form,
    signIn,
  );
  return { dialog, form, signIn, reasons, note };
}

/**
 * Fills the result dialog's `.result-report` with a Report button for a player, not a spectator,
 * after a game whose opponent's seat has a name, outside the apps. `update` draws it for the game
 * as it is now, and closes the report dialog once a rematch has replaced the game it was opened
 * on; `leave` takes it away.
 */
export function createReport(
  doc: Document,
  game: OnlineGame,
  storage: SiteStore,
  dialog: HTMLDialogElement,
  app = inApp(),
): { update(): void; leave(): void } {
  const slot = find<HTMLElement>(dialog, ".result-report");
  const said = find(dialog, ".result-said");
  const button = html(doc, "button", { type: "button" });
  slot.replaceChildren(button);

  const view = reportDialog(doc);
  doc.body.append(view.dialog);
  const heading = find(view.dialog, "#report-heading");
  const intro = find(view.form, ".report-intro");
  const reasonError = find(view.reasons, "#report-reason-error");
  const noteError = find(view.form, "#report-note-error");
  const status = find(view.form, ".report-status");

  let sent = false;
  let sending = false;
  /** The opponent's name when the button was last drawn. */
  let name = "";

  function radios(): HTMLInputElement[] {
    return [...view.reasons.querySelectorAll<HTMLInputElement>("input")];
  }

  button.addEventListener("click", () => {
    if (sent) return;
    const signedIn = signedInName(storage) !== null;
    setText(heading, `Report ${name}`);
    setText(intro, `Moderators read every report. ${name} won't learn who sent it.`);
    view.form.hidden = !signedIn;
    view.signIn.hidden = signedIn;
    view.form.reset();
    beside(view.reasons, reasonError, "");
    beside(view.note, noteError, "");
    setText(status, "");
    view.dialog.showModal();
    (signedIn ? radios()[0] : find<HTMLElement>(view.signIn, "a"))?.focus();
  });

  for (const cancel of view.dialog.querySelectorAll(".cancel")) {
    cancel.addEventListener("click", () => view.dialog.close());
  }
  view.dialog.addEventListener("close", () => button.focus());

  view.form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (sending) return;
    const reason = radios().find((radio) => radio.checked)?.value as ReportReason | undefined;
    const note = view.note.value;
    beside(view.reasons, reasonError, "");
    beside(view.note, noteError, "");
    if (!reason) return beside(view.reasons, reasonError, "Choose what happened.", radios()[0]);
    if (reason === "other" && !note.trim()) {
      return beside(view.note, noteError, "Say what happened.");
    }
    sending = true;
    const body = { room: game.room, token: game.seatToken, reason, note };
    void api<{ reportedName: string }>("/api/reports", { body }).then((answer) => {
      sending = false;
      if (!answer.ok) return announce(status, refusalText(answer.problem, name));
      sent = true;
      view.dialog.close();
      update();
      announce(said, THANKS);
    });
  });

  function update(): void {
    const { side } = game;
    const opponent = side && game.names[otherSide(side)];
    const ended = (game.match?.state.result ?? null) !== null;
    if (!ended) view.dialog.close();
    slot.hidden = !(!app && dialog.open && ended && game.role !== "watcher" && opponent);
    if (opponent) name = opponent;
    setText(button, sent ? "Reported" : `Report ${name}`);
    if (sent) button.setAttribute("aria-disabled", "true");
  }

  function leave(): void {
    slot.hidden = true;
    slot.replaceChildren();
    view.dialog.remove();
  }

  return { update, leave };
}
