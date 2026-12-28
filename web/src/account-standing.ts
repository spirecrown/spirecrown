// What the moderators have done to the signed-in player's account, on the account page: the
// notice that stands and why, the form for a new name after a reset, the older notices, and the
// player's own reports. The page loads it once someone is signed in, so a first visit doesn't.
import { nameProblem } from "@spirecrown/protocol/sign-up";
import { TERM_NAMES } from "@spirecrown/protocol/moderation-views";
import type {
  Notice,
  ReportReason,
  SentReport,
  Standing,
} from "@spirecrown/protocol/moderation-views";
import {
  checkName,
  NAME_PROBLEMS,
  PROBLEMS,
  rename,
  sentReports,
  wireNameField,
} from "./account-api";
import type { AccountView, Problem } from "./account-api";
import { beside, find, html, setText } from "./dom";
import { count, day } from "@spirecrown/protocol/words";

const DAY_MS = 24 * 60 * 60 * 1000;

/** What a report was for, as "you reported keltz for …" ends. */
const REPORTED_FOR: Record<ReportReason, string> = {
  name: "their name",
  cheating: "cheating",
  conduct: "their conduct",
  other: "something else",
};

const OUTCOMES: Record<NonNullable<SentReport["outcome"]> | "open", string> = {
  open: "Waiting for a moderator.",
  acted: "A moderator acted on this report.",
  dismissed: "A moderator looked at this report and took no action.",
};

/** What a moderator did, as "a moderator …" goes on: "closed your account under the terms' rule on Conduct". */
function deed(doc: Document, notice: Notice): (Node | string)[] {
  const rule = notice.term
    ? [
        " under the terms' rule on ",
        html(doc, "a", { href: `/terms#${notice.term}` }, TERM_NAMES[notice.term]),
      ]
    : [];
  switch (notice.action) {
    case "close":
      return ["closed your account", ...rule];
    case "mute": {
      const days = Math.round(((notice.endsAt ?? notice.at) - notice.at) / DAY_MS);
      return [`muted your phrases for ${count(days, "day")}`, ...rule];
    }
    case "rename":
      return [`reset your name, ${notice.oldName},`, ...rule];
    case "reset-rating":
      return ["reset your rating to 1500,", ...rule];
    case "reopen":
      return ["reopened your account"];
    case "unmute":
      return ["lifted the mute on your phrases"];
  }
}

/** "They wrote: “…”", the moderator's words as they wrote them. */
function wrote(notice: Notice): string {
  return `. They wrote: “${notice.reason}”`;
}

/**
 * The paragraph every notice ends with: who decided, and how to appeal. Appeals go to the address
 * in the footer, from the contact partial, the one place the site keeps it.
 */
function redress(doc: Document): HTMLParagraphElement {
  return html(
    doc,
    "p",
    {},
    "A person made this decision, not a program. If you think it's wrong, write to ",
    find(doc, 'footer a[href^="mailto:"]').cloneNode(true),
    " within six months and it will be looked at again. The law where you live may give you other ways to challenge it.",
  );
}

/** What the account page lends this part: its one request at a time, its problems, and its status line. */
export interface Page {
  act(run: () => Promise<void>): () => void;
  failed(problem: Problem): void;
  say(words: string): void;
  showSignedIn(shown: AccountView): Promise<void>;
}

/**
 * Builds the moderators' part of the signed-in section, after its heading, and wires the form for
 * a new name, which takes sign-up's hint and live check.
 */
export function createStanding(doc: Document, signedIn: HTMLElement, page: Page) {
  const standingHeading = html(doc, "h3", { id: "standing-heading", tabindex: -1 });
  const standingText = html(doc, "div", { class: "standing-text" });
  const standing = html(
    doc,
    "section",
    { class: "standing", "aria-labelledby": "standing-heading", hidden: "" },
    standingHeading,
    standingText,
  );
  const newName = html(doc, "input", {
    id: "new-name",
    type: "text",
    autocomplete: "username",
    autocapitalize: "none",
    spellcheck: "false",
    maxlength: 64,
    "aria-describedby": "new-name-hint new-name-check",
  });
  const newNameCheck = html(doc, "p", {
    id: "new-name-check",
    class: "name-check",
    role: "status",
  });
  const renameForm = html(
    doc,
    "form",
    { class: "rename", novalidate: "", hidden: "" },
    html(doc, "label", { for: "new-name" }, "New name"),
    html(
      doc,
      "p",
      { id: "new-name-hint", class: "hint" },
      find(doc, "#name-hint").textContent ?? "",
    ),
    newName,
    newNameCheck,
    html(doc, "button", { type: "submit", class: "primary" }, "Use this name"),
  );
  const notices = html(
    doc,
    "section",
    { class: "notices", "aria-labelledby": "notices-heading", hidden: "" },
    html(doc, "h3", { id: "notices-heading" }, "Notices from the moderators"),
    html(doc, "ol"),
    html(doc, "div", { class: "notices-redress" }),
  );
  const sentSection = html(
    doc,
    "section",
    { class: "sent-reports", "aria-labelledby": "sent-reports-heading", hidden: "" },
    html(doc, "h3", { id: "sent-reports-heading" }, "Your reports"),
    html(doc, "ul"),
  );
  const modLink = html(
    doc,
    "p",
    { class: "mod-link", hidden: "" },
    html(doc, "a", { href: "/mod" }, "Moderation"),
  );
  find(signedIn, "h2").after(standing, renameForm, notices, sentSection, modLink);

  const dropNameCheck = wireNameField(newName, newNameCheck, checkName);
  renameForm.addEventListener("submit", (event) => {
    event.preventDefault();
    page.act(async () => {
      const name = newName.value;
      const broken = nameProblem(name);
      if (broken) return beside(newName, newNameCheck, PROBLEMS[broken]);
      dropNameCheck();
      const renamed = await rename(name);
      if (!renamed.ok && NAME_PROBLEMS.includes(renamed.problem)) {
        return beside(newName, newNameCheck, PROBLEMS[renamed.problem]);
      }
      if (!renamed.ok) return page.failed(renamed.problem);
      newName.value = "";
      beside(newName, newNameCheck, "", null);
      await page.showSignedIn(renamed.data);
      // The form goes with the button that held focus, so focus moves to the account's heading.
      find<HTMLElement>(signedIn, "#signed-in-heading").focus();
      page.say(`Your name is now ${renamed.data.name}.`);
    })();
  });

  return {
    /**
     * Shows what the moderators have done: the notice that stands now (closed, a name to choose,
     * or muted), with the rename form for a reset name, and the older notices below. A closed
     * account shows its notice and only signing out and deleting. Whether a notice stands.
     */
    show({ closed, renameDue, mutedUntil, moderator, notices: all }: Standing): boolean {
      const latest = (action: Notice["action"]) => all.find((each) => each.action === action);
      const current = closed
        ? latest("close")
        : renameDue
          ? latest("rename")
          : mutedUntil !== null
            ? latest("mute")
            : undefined;
      const heading = closed
        ? "Your account is closed"
        : renameDue
          ? "Choose a new name"
          : mutedUntil !== null
            ? `Your phrases are muted until ${day(mutedUntil)}`
            : "";
      setText(standingHeading, heading);
      const said: (Node | string)[] = current
        ? [`On ${day(current.at)} a moderator `, ...deed(doc, current), wrote(current)]
        : [];
      if (current?.action === "rename") {
        said.push(
          ` Other players see you as ${current.newName ?? ""} until you choose a new name.`,
        );
      }
      standingText.replaceChildren(
        ...(said.length > 0 ? [html(doc, "p", {}, ...said)] : []),
        ...(closed
          ? [
              html(
                doc,
                "p",
                {},
                "Your name can't be used in games, but you can still play as a guest. You can delete this account below.",
              ),
            ]
          : []),
        redress(doc),
      );
      standing.hidden = !heading;
      renameForm.hidden = closed || !renameDue;

      const older = all.filter((each) => each !== current);
      find(notices, "ol").replaceChildren(
        ...older.map((each) =>
          html(doc, "li", {}, `${day(each.at)}: a moderator `, ...deed(doc, each), wrote(each)),
        ),
      );
      // The notice that stands says how to appeal; without one, the older notices say it.
      find(notices, ".notices-redress").replaceChildren(...(heading ? [] : [redress(doc)]));
      notices.hidden = closed || older.length === 0;
      modLink.hidden = closed || !moderator;
      for (const element of signedIn.querySelectorAll<HTMLElement>(".open-only")) {
        element.hidden = closed;
      }
      if (closed) sentSection.hidden = true;
      return !!heading;
    },

    /** Moves focus to the notice that stands. */
    focus(): void {
      standingHeading.focus();
    },

    /** Lists the player's reports, each with its state in words; nothing if they can't be read. */
    async showReports(): Promise<void> {
      const read = await sentReports();
      const reports = read.ok ? read.data : [];
      find(sentSection, "ul").replaceChildren(
        ...reports.map(({ at, reportedName, reason, outcome }) =>
          html(
            doc,
            "li",
            {},
            `${day(at)}: you reported ${reportedName} for ${REPORTED_FOR[reason]}. ${OUTCOMES[outcome ?? "open"]}`,
          ),
        ),
      );
      sentSection.hidden = reports.length === 0;
    },
  };
}

export type Moderated = ReturnType<typeof createStanding>;
