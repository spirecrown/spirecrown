import { otherSide, SIDES } from "@spirecrown/engine";
import type { Side } from "@spirecrown/engine";
import { PHRASES } from "@spirecrown/protocol";
import type { Phrase } from "@spirecrown/protocol";
import { announce, find, html, setText } from "./dom";
import { SIDE_NAMES } from "./names";
import type { OnlineGame, PhraseProblem, Said } from "./online";
import { swatch } from "./panel";

export const PHRASE_WORDS: Record<Phrase, string> = {
  "good-luck": "Good luck",
  "well-played": "Well played",
  "good-game": "Good game",
  thanks: "Thanks",
  oops: "Oops",
  "one-moment": "One moment",
};

/** A phrase is marked fresh this long, then settles; its words stay (a guess). */
const FRESH_MS = 4000;

const MUTED = "Your opponent's phrases are muted.";
const UNMUTED = "Your opponent's phrases are shown again.";

interface Bubble {
  element: HTMLElement;
  /** The count of the phrase it shows: 0 for none, SHOWN_MUTED for the muted line. */
  n: number;
  fresh: ReturnType<typeof setTimeout> | undefined;
}

const SHOWN_MUTED = -1;

/** The bubble's words: "South: Good luck", or "You: Good luck" for the player's own. */
export function saidText(side: Side, you: boolean, phrase: Phrase): string {
  return `${you ? "You" : SIDE_NAMES[side]}: ${PHRASE_WORDS[phrase]}`;
}

/** What a screen reader hears: "South says: Good luck." or "You said: Good luck." */
export function toldText(side: Side, you: boolean, phrase: Phrase): string {
  return `${you ? "You said" : `${SIDE_NAMES[side]} says`}: ${PHRASE_WORDS[phrase]}.`;
}

/** The six phrase buttons and the mute toggle, for the online bar's list or the result dialog. */
function phraseRow(doc: Document, say: (phrase: Phrase) => void, mute: () => void) {
  const phrases = PHRASES.map((phrase) => {
    const button = html(doc, "button", { type: "button" }, PHRASE_WORDS[phrase]);
    button.addEventListener("click", () => say(phrase));
    return button;
  });
  const toggle = html(
    doc,
    "button",
    { type: "button", class: "mute", "aria-pressed": "false" },
    "Mute your opponent's phrases",
  );
  toggle.addEventListener("click", mute);
  return { buttons: [...phrases, toggle], toggle };
}

/**
 * The phrases of an online game in play.html: the Phrases button and its list in the online bar,
 * the bubbles above and below the board, the news line, and the same six and the mute toggle in
 * the result dialog. A spectator has only the bubbles, North's above the board and South's below,
 * and the news. `update` draws the game as it is now; `leave` unwires it.
 */
export function createPhrases(
  doc: Document,
  game: OnlineGame,
  dialog: HTMLDialogElement,
  timers: Pick<typeof globalThis, "setTimeout" | "clearTimeout"> = globalThis,
): { update(): void; leave(): void } {
  const bar = find<HTMLElement>(doc, "#online .phrases");
  const opener = find<HTMLButtonElement>(bar, ".phrases-toggle");
  const list = find<HTMLElement>(bar, "#phrase-list");
  const status = find(bar, ".phrase-status");
  const news = find(doc, "#phrase-news");
  const inDialog = find<HTMLElement>(dialog, ".result-phrases");
  const dialogLine = find(dialog, ".result-said");
  const bubble = (selector: string): Bubble => ({
    element: find<HTMLElement>(doc, selector),
    n: 0,
    fresh: undefined,
  });
  const bubbles = { far: bubble(".said-far"), near: bubble(".said-near") };

  /** Says the words in the dialog's line while it is open, and in the page's otherwise. */
  const tell = (words: string) => announce(dialog.open ? dialogLine : news, words);
  const mute = () => {
    game.mute(!game.muted);
    tell(game.muted ? MUTED : UNMUTED);
  };
  const open = (opened: boolean) => {
    list.hidden = !opened;
    opener.setAttribute("aria-expanded", String(opened));
  };
  const close = () => {
    open(false);
    opener.focus();
  };

  const barRow = phraseRow(
    doc,
    (phrase) => {
      game.say(phrase);
      close();
    },
    mute,
  );
  const dialogRow = phraseRow(doc, (phrase) => game.say(phrase), mute);
  list.replaceChildren(...barRow.buttons);
  inDialog.replaceChildren(...dialogRow.buttons);

  const wiring = new AbortController();
  const { signal } = wiring;
  opener.addEventListener("click", () => open(opener.getAttribute("aria-expanded") !== "true"), {
    signal,
  });
  // On the whole bar, so that Escape closes the list from Phrases too, where opening it leaves focus.
  bar.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || list.hidden) return;
      event.preventDefault();
      close();
    },
    { signal },
  );

  /** The newest phrase told; what was said before this view was made is not told again. */
  let told = newest(game);
  let problem: PhraseProblem | null = null;

  /** Puts these words in the bubble, marked fresh for FRESH_MS when they are news. */
  function show(bubble: Bubble, words: (Node | string)[], fresh: boolean): void {
    bubble.element.replaceChildren(...words);
    timers.clearTimeout(bubble.fresh);
    bubble.element.classList.toggle("is-fresh", fresh);
    if (fresh) {
      bubble.fresh = timers.setTimeout(() => bubble.element.classList.remove("is-fresh"), FRESH_MS);
    }
  }

  /** Shows the side's last phrase in its bubble, after the side's mark, if it changed. */
  function draw(bubble: Bubble, side: Side, said: Said | null): void {
    const n = said?.n ?? 0;
    if (n === bubble.n) return;
    bubble.n = n;
    const you = side === game.side;
    show(bubble, said ? [swatch(doc, side), saidText(side, you, said.phrase)] : [], n > told);
  }

  function update(): void {
    const { side, screen, said, muted } = game;
    const watching = game.role === "watcher";
    const board =
      (side !== null || watching) && (screen.kind === "playing" || screen.kind === "over");
    bar.hidden = !board || watching;
    bubbles.far.element.hidden = !board;
    bubbles.near.element.hidden = !board;
    inDialog.hidden = !board || !dialog.open || watching;
    // The dialog's line is news from the game it ended; the next game's dialog starts empty.
    if (!dialog.open) setText(dialogLine, "");
    if (!board) open(false);
    for (const toggle of [barRow.toggle, dialogRow.toggle]) {
      toggle.setAttribute("aria-pressed", String(muted));
    }
    if (!side && !watching) return;
    // A spectator's near side is the one at the bottom of the board as drawn: South's, until they
    // flip the board.
    const near = side ?? game.match?.seat ?? "south";

    draw(bubbles.near, near, said[near]);
    if (!muted) {
      draw(bubbles.far, otherSide(near), said[otherSide(near)]);
    } else if (bubbles.far.n !== SHOWN_MUTED) {
      bubbles.far.n = SHOWN_MUTED;
      show(bubbles.far, [MUTED], false);
    }

    const heard = SIDES.flatMap((by) => {
      const each = said[by];
      return each && each.n > told ? [{ by, ...each }] : [];
    });
    for (const { by, phrase } of heard.sort((a, b) => a.n - b.n)) {
      tell(toldText(by, by === side, phrase));
    }
    told = Math.max(told, newest(game));

    const { phraseProblem } = game;
    if (phraseProblem?.n !== problem?.n) {
      if (phraseProblem) {
        // Each problem is read, though its words are the last one's.
        announce(status, phraseProblem.words);
        if (dialog.open) announce(dialogLine, phraseProblem.words);
      } else {
        setText(status, "");
        // The dialog's line stops saying a problem that no longer holds, unless news replaced it.
        if (dialogLine.textContent?.trim() === problem?.words) setText(dialogLine, "");
      }
      problem = phraseProblem;
    }
  }

  function leave(): void {
    wiring.abort();
    open(false);
    for (const bubble of Object.values(bubbles)) {
      timers.clearTimeout(bubble.fresh);
      bubble.element.hidden = true;
      bubble.element.classList.remove("is-fresh");
      bubble.element.replaceChildren();
    }
    bar.hidden = true;
    inDialog.hidden = true;
    list.replaceChildren();
    inDialog.replaceChildren();
    for (const line of [status, news, dialogLine]) line.textContent = "";
  }

  return { update, leave };
}

/** The count of the last phrase the game heard, or 0. */
function newest(game: OnlineGame): number {
  return Math.max(0, ...SIDES.map((side) => game.said[side]?.n ?? 0));
}
