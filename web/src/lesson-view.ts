// The play page's lesson section, beside the board, and the dialog that offers the lessons to a
// device that has never been offered them.
import { UNITS } from "@spirecrown/engine";
import type { UnitType } from "@spirecrown/engine";
import { find, html, setText } from "./dom";
import { loadLearning, markDone, markOffered } from "./learn-store";
import { PracticeRun } from "./lesson";
import type { More, Practice, Run } from "./lesson";
import { LESSONS, lessonHref } from "./lessons";
import { STATS, UNIT_NAMES } from "./names";
import { plainClick } from "./page-dialog";
import type { Store } from "./storage";
import { unitHref } from "./unit-guide";

const COMPLETE = "Lesson complete";
const STARTING_OVER = "Starting over.";
const HINT = "Hint:";
const LAST_NEXT = { text: "Build a team", href: "/team.html" };

/** What the lesson section says of a game's end, before the lesson's done line. */
const RESULT = {
  won: "You won.",
  lost: "North won this time. Start over to try again.",
  drawn: "The game was a draw.",
};
const FIRST_GAME_WON = "You won your first game.";
const TEAM_COUNT = "Choose your team";
const GAME_COUNT = "Your game";

/** The words for how the run's game ended, or null while it goes on or has no game. */
function resultText(run: Run): string | null {
  const result = run.match?.state.result;
  if (!result) return null;
  if (result.kind === "draw") return RESULT.drawn;
  if (result.winner === "north") return RESULT.lost;
  return run instanceof PracticeRun ? FIRST_GAME_WON : RESULT.won;
}

/**
 * The `#lesson` section: the lesson's place, the step, its hint, a practice game's team form, and
 * at the end the summary and the next lesson. `update` returns what the announcer should read,
 * only what is new.
 */
export function createLessonView(
  doc: Document,
  section: HTMLElement,
  options: {
    restart(): void;
    /** Called once a practice game's team is chosen and its match exists. */
    begin(): void;
    openRules(part: string): void;
    announce(words: string): void;
    storage: Store;
  },
): {
  /** Shows the run's lesson in the section, at its first step or its team form. */
  show(run: Run): void;
  /** Brings the section up to the run and returns what the announcer should read, in order. */
  update(run: Run): string[];
} {
  const heading = find<HTMLElement>(section, "h2");
  const count = find<HTMLElement>(section, ".lesson-count");
  const say = find<HTMLElement>(section, ".lesson-say");
  const hint = find<HTMLElement>(section, ".lesson-hint");
  const form = find<HTMLFormElement>(section, ".lesson-team");
  const legend = find<HTMLElement>(form, "legend");
  const choices = find<HTMLElement>(form, ".team-choices");
  const error = find<HTMLElement>(form, ".team-error");
  const next = find<HTMLAnchorElement>(section, ".next");
  const more = find<HTMLElement>(section, ".more");
  const main = section.closest("main");

  /** What the section shows of which run: its step, the hints read, and whether it has ended. */
  let shown: { run: Run; step: number; hints: number; ended: boolean } | null = null;
  /** The words that open the lesson, read at the next update. */
  let opening: string[] = [];

  find(section, ".restart").addEventListener("click", () => options.restart());
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const run = shown?.run;
    if (!(run instanceof PracticeRun)) return;
    const boxes = form.querySelectorAll<HTMLInputElement>("input:checked");
    const refused = run.choose([...boxes].map(({ value }) => value as UnitType));
    setText(error, refused ?? "");
    error.hidden = !refused;
    if (refused) options.announce(refused);
    else options.begin();
  });

  /** "Read more in How to play: Moving", or the units in the unit guide, each a link. */
  function showMore(where: More): void {
    if ("part" in where) {
      const link = html(doc, "a", { href: `/rules.html#${where.part}` }, where.name);
      link.addEventListener("click", (event) => {
        if (!plainClick(event)) return;
        event.preventDefault();
        // Safari doesn't focus a link that is clicked, and the focus comes back to it on close.
        link.focus();
        options.openRules(where.part);
      });
      more.replaceChildren("Read more in How to play: ", link);
      return;
    }
    // The unit guide's own listener opens a[data-unit] links in its dialog.
    const links = where.units.map((type) =>
      html(doc, "a", { href: unitHref(type), "data-unit": type }, UNIT_NAMES[type].name),
    );
    const names = links.map((link) => link.textContent ?? "");
    let index = 0;
    const parts = new Intl.ListFormat("en", { type: "conjunction" }).formatToParts(names);
    more.replaceChildren(
      "Read more in Units: ",
      ...parts.map(({ type, value }) => (type === "element" ? (links[index++] ?? value) : value)),
    );
  }

  /** Shows the team form in place of the board, the panel, and the log, or hides it. */
  function choosing(on: boolean): void {
    form.hidden = !on;
    main?.toggleAttribute("data-choosing", on);
  }

  /** The team form: a box for each unit offered, its numbers, and its entry in the unit guide. */
  function showTeam(lesson: Practice, chosen: UnitType[]): void {
    const { offer, choose, team } = lesson.game;
    setText(legend, `Choose ${choose} units for your team`);
    choices.replaceChildren(
      ...offer.map((type) => {
        const { name } = UNIT_NAMES[type];
        const numbers = `team-${type}-numbers`;
        const box = html(doc, "input", {
          type: "checkbox",
          name: "unit",
          value: type,
          "aria-describedby": numbers,
        });
        box.checked = chosen.includes(type);
        // Each number stays on one line with its name.
        const stats = STATS.flatMap(({ name: stat, text }, index) => [
          ...(index > 0 ? [" · "] : []),
          html(doc, "span", {}, `${stat} ${text(UNITS[type])}`),
        ]);
        return html(
          doc,
          "li",
          {},
          html(doc, "label", {}, box, ` ${name}`),
          html(doc, "span", { id: numbers, class: "team-numbers" }, ...stats),
          html(doc, "a", { href: unitHref(type), "data-unit": type }, `About the ${name}`),
        );
      }),
    );
    setText(error, "");
    error.hidden = true;
    choosing(true);
    setText(count, TEAM_COUNT);
    setText(say, team);
  }

  function show(run: Run): void {
    const { lesson } = run;
    const again = shown?.run.lesson === lesson;
    setText(heading, `Lesson ${LESSONS.indexOf(lesson) + 1} of ${LESSONS.length}: ${lesson.title}`);
    shown = { run, step: -1, hints: 0, ended: false };
    showMore(lesson.more);
    next.hidden = true;
    more.hidden = true;
    section.hidden = false;
    if (main) main.dataset["lesson"] = lesson.id;
    if (run instanceof PracticeRun) {
      showTeam(run.lesson, run.chosen);
      // Nothing is on the board yet, so the focus starts the lesson, and the heading is read.
      opening = [];
      heading.focus();
    } else {
      shown.hints = run.hints;
      choosing(false);
      opening = [again ? STARTING_OVER : `${heading.textContent}.`];
    }
    // Entering the board repeats the step.
    doc.querySelector('#board [role="grid"]')?.setAttribute("aria-describedby", say.id);
  }

  function end(run: Run): string[] {
    const { lesson } = run;
    const following = LESSONS[LESSONS.indexOf(lesson) + 1];
    const { text, href } = following
      ? { text: `Next lesson: ${following.title}`, href: lessonHref(following.id) }
      : LAST_NEXT;
    const result = resultText(run);
    const summary = result ? [result, lesson.done] : [lesson.done];
    setText(count, COMPLETE);
    setText(say, summary.join(" "));
    hint.hidden = true;
    setText(next, text);
    next.href = href;
    next.hidden = false;
    more.hidden = false;
    markDone(options.storage, lesson.id);
    // The board takes no more commands, so the focus goes where the player goes next.
    next.focus();
    return [`${COMPLETE}.`, ...summary];
  }

  function update(run: Run): string[] {
    if (shown?.run !== run) show(run);
    const now = shown as NonNullable<typeof shown>;
    const said = opening;
    opening = [];
    if (run.phase === "done" && !now.ended) {
      now.ended = true;
      said.push(...end(run));
    } else if (run instanceof PracticeRun) {
      if (run.phase === "game" && now.step !== run.step) {
        now.step = run.step;
        choosing(false);
        setText(count, GAME_COUNT);
        setText(say, run.lesson.game.play);
        said.push(`${GAME_COUNT}.`, run.lesson.game.play);
      }
    } else {
      const step = run.lesson.steps[run.step];
      if (run.phase === "step" && step && run.step !== now.step) {
        now.step = run.step;
        now.hints = run.hints;
        setText(count, `Step ${run.step + 1} of ${run.lesson.steps.length}`);
        setText(say, step.say);
        hint.hidden = true;
        said.push(`${count.textContent}.`, step.say);
      } else if (run.hint && run.hints !== now.hints) {
        now.hints = run.hints;
        hint.replaceChildren(html(doc, "strong", {}, HINT), ` ${run.hint}`);
        hint.hidden = false;
        said.push(`${HINT} ${run.hint}`);
      }
    }
    return said;
  }

  return { show, update };
}

/**
 * Offers the lessons once, before a first game, to a device that has never been offered them nor
 * begun one. Any answer, Escape included, records the offer; Skip and Escape then `carryOn` with
 * what the visit would have done, as a device already offered does at once.
 */
export function offerLessons(dialog: HTMLDialogElement, storage: Store, carryOn: () => void): void {
  if (loadLearning(storage).offered) {
    carryOn();
    return;
  }
  markOffered(storage);
  dialog.addEventListener("close", carryOn, { once: true });
  find(dialog, ".skip").addEventListener("click", () => dialog.close(), { once: true });
  dialog.showModal();
  find<HTMLElement>(dialog, "a.primary").focus();
}
