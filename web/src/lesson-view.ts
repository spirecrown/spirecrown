// The play page's lesson section, beside the board, and the dialog that offers the lessons to a
// device that has never been offered them.
import { find, html, setText } from "./dom";
import { loadLearning, markDone, markOffered } from "./learn-store";
import type { LessonRun } from "./lesson";
import { LESSONS, lessonHref } from "./lessons";
import { plainClick } from "./page-dialog";
import type { Store } from "./storage";

const COMPLETE = "Lesson complete";
const STARTING_OVER = "Starting over.";
const HINT = "Hint:";
const LAST_NEXT = { text: "Play the computer", href: "/play.html" };

/**
 * The `#lesson` section: the lesson's place, the step, its hint, and at the end the summary and
 * the next lesson. `update` returns what the announcer should read, only what is new.
 */
export function createLessonView(
  doc: Document,
  section: HTMLElement,
  options: { restart(): void; openRules(part: string): void; storage: Store },
): {
  /** Shows the run's lesson in the section, at its first step. */
  show(run: LessonRun): void;
  /** Brings the section up to the run and returns what the announcer should read, in order. */
  update(run: LessonRun): string[];
} {
  const heading = find<HTMLElement>(section, "h2");
  const count = find<HTMLElement>(section, ".lesson-count");
  const say = find<HTMLElement>(section, ".lesson-say");
  const hint = find<HTMLElement>(section, ".lesson-hint");
  const next = find<HTMLAnchorElement>(section, ".next");
  const more = find<HTMLAnchorElement>(section, ".more");

  /** What the section shows of which run: its step, the hints read, and whether it has ended. */
  let shown: { run: LessonRun; step: number; hints: number; ended: boolean } | null = null;
  /** The words that open the lesson, read at the next update. */
  let opening: string[] = [];

  find(section, ".restart").addEventListener("click", () => options.restart());
  more.addEventListener("click", (event) => {
    if (!shown || !plainClick(event)) return;
    event.preventDefault();
    // Safari doesn't focus a link that is clicked, and the focus comes back to it on close.
    more.focus();
    options.openRules(shown.run.lesson.more.part);
  });

  function show(run: LessonRun): void {
    const { lesson } = run;
    const again = shown?.run.lesson === lesson;
    setText(heading, `Lesson ${LESSONS.indexOf(lesson) + 1} of ${LESSONS.length}: ${lesson.title}`);
    opening = [again ? STARTING_OVER : `${heading.textContent}.`];
    shown = { run, step: -1, hints: run.hints, ended: false };
    more.href = `/rules.html#${lesson.more.part}`;
    setText(more, `Read more in How to play: ${lesson.more.name}`);
    next.hidden = true;
    more.hidden = true;
    section.hidden = false;
    const main = section.closest("main");
    if (main) main.dataset["lesson"] = lesson.id;
    // Entering the board repeats the step.
    doc.querySelector('#board [role="grid"]')?.setAttribute("aria-describedby", say.id);
  }

  function end(run: LessonRun): string[] {
    const { lesson } = run;
    const following = LESSONS[LESSONS.indexOf(lesson) + 1];
    const { text, href } = following
      ? { text: `Next lesson: ${following.title}`, href: lessonHref(following.id) }
      : LAST_NEXT;
    setText(count, COMPLETE);
    setText(say, lesson.done);
    hint.hidden = true;
    setText(next, text);
    next.href = href;
    next.hidden = false;
    more.hidden = false;
    markDone(options.storage, lesson.id);
    // The board takes no more commands, so the focus goes where the player goes next.
    next.focus();
    return [`${COMPLETE}.`, lesson.done];
  }

  function update(run: LessonRun): string[] {
    if (shown?.run !== run) show(run);
    const now = shown as NonNullable<typeof shown>;
    const said = opening;
    opening = [];
    const step = run.lesson.steps[run.step];
    if (run.phase === "done" && !now.ended) {
      now.ended = true;
      said.push(...end(run));
    } else if (run.phase === "step" && step && run.step !== now.step) {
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
