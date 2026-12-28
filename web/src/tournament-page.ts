// A tournament's page, /t/<id>: its name, its clock, the player's own status with Join and Pause,
// the standings, and the games in play. A tournament that isn't over is drawn from its socket; a
// finished one is read once from the API, a page of its standings at a time.
import type {
  Entry,
  PlayingView,
  StandingsPage,
  TournamentClientMessage,
  TournamentInfo,
  TournamentPage,
  TournamentServerMessage,
} from "@spirecrown/protocol";
import {
  endsAt,
  PAIRINGS_CLOSE_MS,
  STANDINGS_PAGE,
  tournamentFacts,
} from "@spirecrown/protocol/tournament-words";
import { playerName, timeLeftText } from "@spirecrown/protocol/words";
import { signedInName } from "./account-link";
import { cancelTournament, PROBLEMS } from "./api";
import type { Result } from "./api";
import { connectionText } from "./connection";
import type { ConnectionOptions } from "./connection";
import { drawRows, find, html, keepFocus, pressable, setLine, setText } from "./dom";
import type { Link } from "./dom";
import { NOT_SENT, watchLink } from "./online";
import { outdatedText } from "./rooms";
import { offeredTeams, offerTeams } from "./setup";
import { playPath } from "./site";
import { createStandingsView } from "./standings-view";
import type { Store } from "./storage";
import { findTeam } from "./team-code";
import { loadTeams } from "./team-store";
import { refusalText, TournamentClient } from "./tournament-client";
import type { TournamentConnection, TournamentRefused } from "./tournament-client";
import { openNow, PAIRED_PAGE_MS, pairedText, wonText } from "./tournament-lines";

const SECOND = 1000;

const JOINED =
  "You're in. You'll be paired when it starts. You can leave this page; if notifications are on, you'll be told when it begins.";
const WAITING = "Waiting for an opponent; you're paired as soon as one is free.";
const BEGUN = `It has begun. ${WAITING}`;
const PLAYING = "Your game is in play.";
const PAUSED = "Paused. Press Resume to be paired again.";
const ABSENT =
  "You were paused because you didn't open your game in time. Press Resume to be paired again.";
const CANCELLED = "This tournament was cancelled.";
const MISSING = "There's no tournament at this address.";

/** The player's own line: its words, and a link after them. */
interface Said {
  words: string;
  link?: Link;
}

export interface TournamentPageOptions {
  id: string;
  read: (id: string, page?: number) => Promise<Result<TournamentPage>>;
  connect: (
    options: ConnectionOptions<TournamentClientMessage, TournamentServerMessage>,
  ) => TournamentConnection;
  now: () => number;
  storage: Store;
  /** Leaves for another page. */
  go: (url: string) => void;
}

/**
 * Wires tournament.html: reads the tournament, then draws it from its socket, or, once finished,
 * from what the API reads. The status line says only the player's own changes; the standings and
 * the clock change without a word.
 */
export function createTournamentPage(doc: Document, options: TournamentPageOptions): void {
  const { id, read, connect, now, storage, go } = options;
  const heading = find<HTMLElement>(doc, ".tournament-name");
  const facts = find(doc, ".tournament-facts");
  const time = find(doc, ".tournament-clock time");
  const connection = find<HTMLElement>(doc, ".tournament-connection");
  const status = find(doc, ".tournament-status");
  const actions = find<HTMLElement>(doc, ".tournament-actions");
  const select = find<HTMLSelectElement>(actions, "#tournament-team");
  const join = find<HTMLButtonElement>(actions, ".join");
  const pause = find<HTMLButtonElement>(actions, ".pause");
  const cancel = find<HTMLButtonElement>(actions, ".cancel-tournament");
  const signIn = find<HTMLElement>(doc, ".tournament-sign-in");
  const pages = find<HTMLElement>(doc, ".standings-pages");
  const previous = find<HTMLButtonElement>(pages, ".previous");
  const next = find<HTMLButtonElement>(pages, ".next");
  const mine = find<HTMLButtonElement>(pages, ".mine");
  const pageOf = find(pages, ".page-of");
  const standingsHeading = find<HTMLElement>(doc, "#standings-heading");
  const games = find<HTMLElement>(doc, ".tournament-games");
  const gamesHeading = find<HTMLElement>(doc, "#games-heading");
  const dialog = find<HTMLDialogElement>(doc, ".cancel-dialog");
  const drawStandings = createStandingsView(find(doc, "table.standings tbody"));
  const drawnGames = new Map<string, HTMLLIElement>();

  const own = signedInName(storage);
  const offered = offeredTeams(loadTeams(storage), null);
  offerTeams(select, offered, "default");
  const team = () => findTeam(select.value, offered);

  let info: TournamentInfo | null = null;
  let standings: StandingsPage | null = null;
  let client: TournamentClient | null = null;
  /** What the player was told that their entry doesn't say, such as a refusal, until it changes. */
  let told: Said | null = null;
  /** The creator cancelled the tournament from this page. */
  let cancelled = false;
  /** The player was joined before the start on this page, so the start is news. */
  let sawJoined = false;

  const entry = (): Entry | null => client?.entry ?? null;

  /** While a pause can't be ended yet, the time it can; null otherwise. */
  function resumeAt(): number | null {
    const at = entry()?.resumeAt ?? null;
    return at !== null && at > now() ? at : null;
  }

  function clockText(shown: TournamentInfo): [string, number | null] {
    if (shown.status === "finished") return ["Finished", null];
    if (shown.status === "created") {
      return [`Starts in ${timeLeftText(shown.startsAt - now())}`, shown.startsAt];
    }
    const end = endsAt(shown);
    return [`Ends in ${timeLeftText(end - now())}`, end];
  }

  /** The player's line, from what they were told, or else from their entry. */
  function ownLine(shown: TournamentInfo): Said | null {
    if (cancelled || client?.cancelled) return { words: CANCELLED };
    if (shown.status === "finished") return { words: wonText(shown) };
    if (client?.status.connection === "outdated") return { words: outdatedText() };
    const paired = client?.paired;
    if (paired) return { words: pairedText(paired.opponent), link: openNow(paired.room) };
    if (told) return told;
    const current = entry();
    if (!own || !current) return null;
    switch (current.state) {
      case "joined":
        return { words: JOINED };
      case "playing":
        return current.room ? { words: PLAYING, link: openNow(current.room) } : { words: PLAYING };
      case "paused":
        return { words: current.absent ? ABSENT : PAUSED };
      case "waiting": {
        const left = endsAt(shown) - now();
        if (left <= PAIRINGS_CLOSE_MS) {
          return {
            words: `No more games are paired; the tournament ends in ${timeLeftText(left)}.`,
          };
        }
        return { words: sawJoined ? BEGUN : WAITING };
      }
    }
  }

  function drawStatus(line: Said | null): void {
    setLine(status, line?.words ?? "", line?.link);
  }

  /**
   * Join or Resume, and Pause, each shown while it can be used: the one pressed gives way to the
   * other, which takes the focus, and the heading takes it once there is nothing to press.
   */
  function drawActions(shown: TournamentInfo): void {
    const focused = doc.activeElement;
    const current = entry();
    const over = shown.status === "finished" || cancelled || !!client?.cancelled;
    signIn.hidden = !!own || over;
    actions.hidden = !own || over;
    const paused = current?.state === "paused";
    join.hidden = current !== null && !paused;
    setText(join, paused ? "Resume" : "Join");
    join.setAttribute("aria-disabled", String(resumeAt() !== null));
    pause.hidden = current === null || paused;
    cancel.hidden = shown.creator === null || shown.creator !== own || shown.status !== "created";
    keepFocus(focused, join, pause, heading);
  }

  function drawPages(): void {
    const { page, pages: count } = standings ?? { page: 1, pages: 1 };
    pages.hidden = count <= 1;
    setText(pageOf, `Page ${page} of ${count}`);
    previous.setAttribute("aria-disabled", String(page <= 1));
    next.setAttribute("aria-disabled", String(page >= count));
    const yours = yourPage();
    mine.hidden = yours === null;
    mine.setAttribute("aria-disabled", String(yours === null || yours === page));
  }

  function yourPage(): number | null {
    const rank = entry()?.rank;
    return rank === undefined ? null : Math.ceil(rank / STANDINGS_PAGE);
  }

  function gameRow({ north, south, room }: PlayingView): HTMLLIElement {
    const [first, second] = [north, south].map((name) =>
      playerName(name === null ? { kind: "deleted" } : { kind: "account", name }),
    );
    return html(
      doc,
      "li",
      {},
      html(doc, "a", { href: watchLink(room) }, `Watch ${first} against ${second}`),
    );
  }

  function draw(): void {
    if (!info) return;
    setText(heading, info.name);
    setText(facts, tournamentFacts(info));
    const [clock, at] = clockText(info);
    setText(time, clock);
    if (at === null) time.removeAttribute("datetime");
    else time.setAttribute("datetime", new Date(at).toISOString());
    // A finished tournament has no socket, and so no connection to show.
    connection.hidden = !client;
    const { connection: state, attempt } = client?.status ?? { connection: "closed", attempt: 0 };
    setText(connection, client ? connectionText(state, attempt) : "");
    drawStatus(ownLine(info));
    drawActions(info);
    // A focused link whose row or game goes gives the focus to its list's heading.
    if (drawStandings(standings?.rows ?? [], own)) standingsHeading.focus();
    drawPages();
    if (drawRows(games, drawnGames, client?.games ?? [], ({ room }) => room, gameRow)) {
      gamesHeading.focus();
    }
  }

  /** Tells the player, until their entry changes. */
  function tell(line: Said): void {
    told = line;
    draw();
  }

  async function showPage(n: number): Promise<void> {
    if (client) return client.page(n);
    const answer = await read(id, n);
    if (!answer.ok) return drawStatus({ words: PROBLEMS[answer.problem] });
    ({ info, standings } = answer.data);
    draw();
  }

  function onPaired(room: string): void {
    setTimeout(() => go(playPath("room", room)), PAIRED_PAGE_MS);
  }

  function onRefused(refused: TournamentRefused): void {
    tell({ words: refusalText(refused, info, resumeAt(), now()) });
  }

  function open(): void {
    const opened = new TournamentClient({ id, connect, onPaired });
    client = opened;
    let state: Entry["state"] | null = null;
    opened.onChange(() => {
      const current = opened.entry?.state ?? null;
      // The player's own change ends what they were told before it.
      if (current !== state) {
        sawJoined = current === "joined" || (sawJoined && current === "waiting");
        told = null;
        state = current;
      }
      info = opened.info ?? info;
      standings = opened.standings ?? standings;
      draw();
    });
    opened.onRefused(onRefused);
  }

  join.addEventListener("click", () => {
    const later = resumeAt();
    if (later !== null) {
      return tell({
        words: refusalText({ type: "refused", reason: "resume-later" }, info, later, now()),
      });
    }
    if (!client?.join(team())) tell({ words: NOT_SENT });
  });
  pause.addEventListener("click", () => {
    if (!client?.pause()) tell({ words: NOT_SENT });
  });
  select.addEventListener("change", () => {
    if (entry()) client?.team(team());
  });
  previous.addEventListener("click", () => {
    if (pressable(previous) && standings) void showPage(standings.page - 1);
  });
  next.addEventListener("click", () => {
    if (pressable(next) && standings) void showPage(standings.page + 1);
  });
  mine.addEventListener("click", () => {
    const yours = yourPage();
    if (pressable(mine) && yours !== null) void showPage(yours);
  });
  cancel.addEventListener("click", () => dialog.showModal());
  find(dialog, ".keep").addEventListener("click", () => dialog.close());
  find(dialog, ".confirm-cancel").addEventListener("click", () => {
    dialog.close();
    void cancelTournament(id).then((answer) => {
      if (!answer.ok) return tell({ words: PROBLEMS[answer.problem] });
      cancelled = true;
      client?.close();
      draw();
    });
  });

  void read(id).then((answer) => {
    if (!answer.ok) {
      actions.hidden = true;
      const missing = answer.problem === "not-found";
      return drawStatus(
        missing
          ? { words: MISSING, link: { href: "/tournaments", text: "See the tournaments" } }
          : { words: PROBLEMS[answer.problem] },
      );
    }
    ({ info, standings } = answer.data);
    if (info.status !== "finished") {
      open();
      // The clock is for the eye: it follows the time, and no live region holds it.
      setInterval(draw, SECOND);
    }
    draw();
  });
}
