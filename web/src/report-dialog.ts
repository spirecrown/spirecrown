// The report dialog, which the result dialog's report of an opponent (report-view.ts) and a
// profile's report of a name share, and the name's report itself. A report needs an account,
// which the dialog asks a signed-out player to sign in to first. It loads neither Zod nor the rules
// engine, so a profile can offer a report without them.
import { NOTE_MAX, TERM_NAMES, TERMS } from "@spirecrown/protocol/moderation-views";
import type { ReportReason } from "@spirecrown/protocol/moderation-views";
import { signedInName } from "./account-link";
import { api, PROBLEMS } from "./api";
import type { Problem } from "./api";
import { announce, beside, find, html, setText } from "./dom";
import type { SiteStore } from "./storage";

const REASON_WORDS: Record<ReportReason, string> = {
  name: "Their name is offensive or pretends to be someone else",
  cheating: "They had help from a program or another person",
  conduct: "They stalled or spoiled the game on purpose",
  other: "Something else",
};

const THANKS =
  "Thanks. Your report reached the moderators. Your account page will say when one has looked at it.";

/** What a report dialog says and sends, as it opens. */
export interface ReportWords {
  heading: string;
  intro: string;
  /** Where a signed-out player comes back to once signed in: "this game". */
  comeBackTo: string;
  body(reason: ReportReason, note: string): object;
  refusal(problem: Problem): string;
}

/** The words for a refused report, where they differ from the account page's. */
export function refusalText(problem: Problem, name: string): string {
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

/**
 * A radio for each reason, in a fieldset with its error line; null for one reason, where there is
 * nothing to choose.
 */
function reasonChoice(doc: Document, reasons: readonly ReportReason[]) {
  if (reasons.length < 2) return null;
  const labels = reasons.map((reason) =>
    html(
      doc,
      "label",
      {},
      html(doc, "input", { type: "radio", name: "report-reason", value: reason }),
      REASON_WORDS[reason],
    ),
  );
  const error = html(doc, "p", { id: "report-reason-error", class: "field-error" });
  const fieldset = html(
    doc,
    "fieldset",
    { role: "radiogroup", "aria-describedby": "report-reason-error" },
    html(doc, "legend", {}, "What happened?"),
    ...labels,
    error,
  );
  const radios = labels.map((label) => find<HTMLInputElement>(label, "input"));
  return { fieldset, radios, error };
}

/** The report dialog's form, offering these reasons, and the words it shows a signed-out player. */
export function reportDialog(doc: Document, reasons: readonly ReportReason[]) {
  const choice = reasonChoice(doc, reasons);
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
    ...(choice ? [choice.fieldset] : []),
    html(doc, "label", { for: "report-note" }, "Details"),
    html(
      doc,
      "p",
      { id: "report-note-hint", class: "hint" },
      `${reasons.includes("other") ? "Optional, and needed for Something else." : "Optional."} Up to ${NOTE_MAX} characters. Only moderators read it.`,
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
    html(doc, "p", {}),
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
  return { dialog, form, signIn, choice, note, reasons };
}

/**
 * Wires a report dialog to the button that opens it, with the words `words` gives as it opens:
 * the form for a signed-in player, the sign-in words for another, and Send report, which shows a
 * refusal in the dialog's status line. Once the report is sent, the button reads Reported and does
 * nothing, and `said` says the thanks. Whether it has been sent.
 */
export function openReport(
  storage: SiteStore,
  view: ReturnType<typeof reportDialog>,
  opener: HTMLButtonElement,
  said: Element,
  words: () => ReportWords,
): () => boolean {
  const { choice } = view;
  const heading = find(view.dialog, "#report-heading");
  const intro = find(view.form, ".report-intro");
  const noteError = find(view.form, "#report-note-error");
  const status = find(view.form, ".report-status");
  let sent = false;
  let sending = false;
  /** The words of the dialog as it was last opened. */
  let shown = words();

  function clearErrors(): void {
    if (choice) beside(choice.fieldset, choice.error, "");
    beside(view.note, noteError, "");
  }

  /** The reason chosen, or with one reason that one. */
  function chosen(): ReportReason | undefined {
    if (!choice) return view.reasons[0];
    return choice.radios.find((radio) => radio.checked)?.value as ReportReason | undefined;
  }

  opener.addEventListener("click", () => {
    if (sent) return;
    shown = words();
    const signedIn = signedInName(storage) !== null;
    setText(heading, shown.heading);
    setText(intro, shown.intro);
    setText(
      find(view.signIn, "p"),
      `To report a player, sign in or make an account, then come back to ${shown.comeBackTo}. Moderators tell the player who reported what they decided, so a report needs an account.`,
    );
    view.form.hidden = !signedIn;
    view.signIn.hidden = signedIn;
    view.form.reset();
    clearErrors();
    setText(status, "");
    view.dialog.showModal();
    (signedIn ? (choice?.radios[0] ?? view.note) : find<HTMLElement>(view.signIn, "a")).focus();
  });

  for (const cancel of view.dialog.querySelectorAll(".cancel")) {
    cancel.addEventListener("click", () => view.dialog.close());
  }
  view.dialog.addEventListener("close", () => opener.focus());

  view.form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (sending) return;
    const reason = chosen();
    const note = view.note.value;
    clearErrors();
    if (!reason) {
      if (choice) beside(choice.fieldset, choice.error, "Choose what happened.", choice.radios[0]);
      return;
    }
    if (reason === "other" && !note.trim()) {
      return beside(view.note, noteError, "Say what happened.");
    }
    sending = true;
    const body = shown.body(reason, note);
    void api<{ reportedName: string }>("/api/reports", { body }).then((answer) => {
      sending = false;
      if (!answer.ok) return announce(status, shown.refusal(answer.problem));
      sent = true;
      view.dialog.close();
      setText(opener, "Reported");
      opener.setAttribute("aria-disabled", "true");
      announce(said, THANKS);
    });
  });

  return () => sent;
}

/**
 * Wires a profile's Report button to a report of the player's name, which names no game: the
 * only thing a profile shows of a player is their name. `said` says the thanks.
 */
export function createNameReport(
  doc: Document,
  storage: SiteStore,
  name: string,
  button: HTMLButtonElement,
  said: Element,
): void {
  setText(button, `Report ${name}'s name`);
  const view = reportDialog(doc, ["name"]);
  doc.body.append(view.dialog);
  openReport(storage, view, button, said, () => ({
    heading: `Report ${name}'s name`,
    intro: `Report a name that is offensive or pretends to be someone else. Moderators read every report, and ${name} won't learn who sent it. To report how someone played, use Report on that game's result.`,
    comeBackTo: "this profile",
    body: (reason, note) => ({ name, reason, note }),
    refusal: (problem) => {
      switch (problem) {
        case "reported":
          return `You've already reported ${name}'s name. A moderator will look at it.`;
        case "self":
          return "You can't report your own name.";
        default:
          return refusalText(problem, name);
      }
    },
  }));
}
