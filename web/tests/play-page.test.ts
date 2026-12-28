import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { createBoard } from "../src/board-view";
import { builtPage, keptRoom, links, PAGES, read, words } from "./dom-helpers";

const html = read("play.html");
const doc = builtPage("play.html");

function attr(selector: string, name: string): string | null | undefined {
  return doc.querySelector(selector)?.getAttribute(name);
}

/** The links of the header's "Pages" nav, in order: each one's words and where it goes. */
function pagesNav(page: Document): [string, string | null][] {
  return links(page.querySelectorAll('header.play-header nav[aria-label="Pages"] a'));
}

describe("play.html", () => {
  it("play.html: the document has lang, a title naming Spirecrown, a description, and a viewport", () => {
    expect(doc.documentElement.getAttribute("lang")).toBe("en");
    expect(doc.title).toMatch(/Spirecrown/);
    expect(attr('meta[name="description"]', "content")?.trim()).toBeTruthy();
    expect(attr('meta[name="viewport"]', "content")).toBeTruthy();
    expect(attr('meta[name="color-scheme"]', "content")).toBe("dark light");
  });

  it("play.html: a noscript line says Spirecrown needs JavaScript to play", () => {
    const text = words(doc.querySelector("noscript"));
    expect(text).toContain("Spirecrown needs JavaScript to play.");
  });

  it("play.html: the header links home", () => {
    expect(doc.querySelector('header a[href="/"]')).not.toBeNull();
  });

  // Plan: play.html loads /src/start.ts, with data-page; start.ts imports the page's own module.
  it("play.html: the page loads start.ts alone, names itself play in data-page, and loads play.css", () => {
    const scripts = [...doc.querySelectorAll('script[type="module"]')];
    expect(scripts.map((s) => s.getAttribute("src"))).toEqual(["/src/start.ts"]);
    expect(doc.querySelectorAll("[data-page]")).toHaveLength(1);
    expect(attr("[data-page]", "data-page")).toBe("play");
    const styles = [...doc.querySelectorAll('link[rel="stylesheet"]')];
    expect(styles.some((s) => /src\/play\.css$/.test(s.getAttribute("href") ?? ""))).toBe(true);
  });

  // Plan: the loading line beside the <noscript>; start.ts shows "Loading the game…" in it
  // (role="status"), so without JavaScript only the noscript line shows, as today.
  it("play.html: a status line for start.ts sits beside the noscript line, empty until start.ts fills it", () => {
    const line = doc.querySelector('[role="status"]');
    expect(line).not.toBeNull();
    expect(line?.parentElement).toBe(doc.querySelector("noscript")?.parentElement);
    expect(line?.textContent?.trim()).toBe("");
  });

  // Plan: a new-game dialog asks for the opponent, the level, and the side.
  // Performance budgets: start.ts waits for the browser to report the lessons offer painted, which
  // it reports only for an element marked to be timed. Unmarked, every first visit waits a second.
  it("play.html: the lessons offer's note is marked for the browser to report its paint", () => {
    expect(doc.querySelector("#welcome #welcome-note")?.hasAttribute("elementtiming")).toBe(true);
  });

  it("play.html: the new-game dialog asks for the opponent, the level, and the side by radio groups", () => {
    const choices = [...doc.querySelectorAll("dialog#setup form fieldset")].filter((fieldset) =>
      fieldset.querySelector('input[type="radio"]'),
    );
    const groups = choices.map((fieldset) => ({
      legend: fieldset.querySelector("legend")?.textContent,
      values: [...fieldset.querySelectorAll('input[type="radio"]')].map((input) =>
        input.getAttribute("value"),
      ),
    }));
    // The online row adds a third opponent and may add groups of its own, checked below.
    const values = (legend: string) => groups.find((group) => group.legend === legend)?.values;
    expect(values("Opponent")?.slice(0, 2)).toEqual(["computer", "human"]);
    expect(values("Level")).toEqual(["beginner", "easy", "normal", "hard"]);
    expect(values("Your side")).toEqual(["north", "south", "random"]);
    expect(
      doc.querySelector('dialog#setup form[method="dialog"] button[type="submit"]'),
    ).not.toBeNull();
  });

  // Online plan, tests (row 2), play-page: "the dialog offers "A friend online" and the two
  // turn-time choices." Decision, Long turns: "Standard turns ... or Long turns".
  it('play.html: the new-game dialog offers "A friend online" and the two turn-time choices', () => {
    /** The radio button or the option with these words on it. */
    const choice = (label: string): Element | null => {
      const named = [...doc.querySelectorAll("dialog#setup label, dialog#setup option")].find(
        (each) => words(each).includes(label),
      );
      if (!named || named.tagName === "OPTION") return named ?? null;
      return named.querySelector("input") ?? doc.getElementById(named.getAttribute("for") ?? "");
    };
    /** What makes two choices one question: the radio buttons' name, or the options' select. */
    const question = (control: Element | null) =>
      control?.closest("select") ?? control?.getAttribute("name");

    const online = choice("A friend online");
    expect(online?.getAttribute("type")).toBe("radio");
    expect(online?.getAttribute("name")).toBe("opponent");
    const opponents = [...doc.querySelectorAll('dialog#setup input[name="opponent"]')];
    expect(opponents).toHaveLength(3);

    const standard = choice("Standard turns");
    const long = choice("Long turns");
    expect(standard).not.toBeNull();
    expect(long).not.toBeNull();
    expect(long).not.toBe(standard);
    expect(question(standard)).toBeTruthy();
    expect(question(long)).toBe(question(standard));
  });

  // Settings plan: the turn time is chosen per game, and only at this screen can it be none. The
  // daily games plan adds its two turn times, online only.
  it("play.html: the new-game dialog offers the turn times, No time limit not online and the daily ones only online", () => {
    const radios = [...doc.querySelectorAll('dialog#setup input[name="turn-time"]')];
    expect(radios.map((radio) => radio.getAttribute("value"))).toEqual([
      "standard",
      "long",
      "day",
      "three-days",
      "off",
    ]);
    const day = doc.querySelector('dialog#setup input[name="turn-time"][value="day"]');
    expect(day?.closest("[data-opponent]")?.getAttribute("data-opponent")).toBe("online");
    const off = doc.querySelector('dialog#setup input[name="turn-time"][value="off"]');
    expect(off?.closest("label")?.getAttribute("data-opponent")).toBe("human computer");
    expect(off?.closest("label")?.textContent?.trim()).toBe("No time limit");
    expect(off?.closest("fieldset")?.hasAttribute("data-for")).toBe(false);
  });

  // Plan: the new-game dialog gains two team choices, each with the default team, and "Edit teams".
  // Corrected for computer-teams: the computer's team has a select of its own, a third.
  it("play.html: the new-game dialog has the three team choices and a link to /team", () => {
    const selects = [...doc.querySelectorAll("dialog#setup form select")];
    expect(selects.map((select) => select.id)).toEqual([
      "first-team",
      "second-team",
      "computer-team",
    ]);
    for (const select of selects) {
      const options = [...select.querySelectorAll("option")];
      expect(
        options.find((option) => option.getAttribute("value") === "default")?.textContent,
      ).toBe("Default team (rule 2.7)");
    }
    const text = words(doc.querySelector("dialog#setup"));
    for (const label of ["North's team", "South's team", "Your team", "The computer's team"]) {
      expect(text, label).toContain(label);
    }
    const link = doc.querySelector('dialog#setup a[href="/team"]');
    expect(link?.textContent?.trim()).toBe("Edit teams");
  });

  it("play.html: the header has a Teams link to /team", () => {
    expect(doc.querySelector('header a[href="/team"]')?.textContent?.trim()).toBe("Teams");
  });

  // How-to-play plan: the header nav gains How to play after Teams. The unit guide: then Units.
  // Arenas plan: Arenas after Teams. The tutorial: Learn after Play's place, first here, since the
  // page leaves out itself. Accounts plan: the account link last. Replays plan: My games after
  // Teams. Leaderboard plan, test 19: Leaderboard just before the account link. Tournaments plan:
  // Tournaments after Arenas.
  it("play.html: the header links to Learn, Teams, My games, Arenas, Tournaments, How to play, Units, Leaderboard, and the account, in that order", () => {
    const links = [...doc.querySelectorAll("header nav a")].map((link) => [
      link.textContent?.trim(),
      link.getAttribute("href"),
    ]);
    expect(links).toEqual([
      ["Learn", "/learn"],
      ["Teams", "/team"],
      ["My games", "/games"],
      ["Arenas", "/play?arenas"],
      ["Tournaments", "/tournaments"],
      ["How to play", "/rules"],
      ["Units", "/units"],
      ["Leaderboard", "/leaderboard"],
      ["Sign in", "/account"],
    ]);
  });

  // Arenas plan, web/play.html: the arenas section, hidden until play.ts shows it.
  it("play.html: the arenas section has its heading, a labelled team choice, the turn-time group, Quick game, an ordered list, a polite news line, and starts hidden", () => {
    const arenas = doc.querySelector("section#arenas[hidden]");
    expect(arenas?.getAttribute("aria-labelledby")).toBe("arenas-heading");
    const heading = doc.querySelector("#arenas-heading");
    expect(heading?.tagName).toBe("H2");
    expect(heading?.textContent).toBe("Arenas");
    expect(heading?.getAttribute("tabindex")).toBe("-1");
    expect(arenas?.nextElementSibling?.id).toBe("online");
    expect(doc.querySelector('#arenas label[for="arenas-team"]')?.textContent?.trim()).toBe(
      "Your team",
    );
    expect(doc.querySelector("#arenas select#arenas-team")).not.toBeNull();
    const group = doc.querySelector("#arenas .arenas-start fieldset");
    expect(group?.querySelector("legend")?.textContent).toBe("Game");
    const radios = [...(group?.querySelectorAll('input[name="arenas-game"]') ?? [])];
    // Corrected in the build: the daily games plan adds the two daily games after these.
    expect(radios.map((radio) => radio.getAttribute("value"))).toEqual([
      "rated",
      "standard",
      "long",
      "day",
      "three-days",
    ]);
    expect(doc.querySelector("#arenas button.quick")?.textContent?.trim()).toBe("Quick game");
    expect(doc.querySelector("#arenas ol.arenas-list")).not.toBeNull();
    expect(attr("#arenas .arenas-news", "role")).toBe("status");
    expect(doc.querySelector("#arenas .arenas-news")?.classList.contains("visually-hidden")).toBe(
      true,
    );
    expect(attr("#arenas .connection", "role")).toBe("status");
    const waiting = doc.querySelector("#arenas .arenas-waiting[hidden]");
    expect(waiting?.querySelector("h3")?.getAttribute("tabindex")).toBe("-1");
    expect(doc.querySelector("#lobby .lobby-arriving[hidden] .spinner")).not.toBeNull();
  });

  // Quick-phrases plan, web/play.html: Phrases and its list in the online bar, a bubble above
  // and below the board, and a polite news line.
  it("play.html: the online bar has Phrases, a hidden list it controls, and a status line; the board has a bubble above and below; the page has a polite phrase news line", () => {
    const phrases = doc.querySelector("#online .phrases[hidden]");
    // Corrected for spectating: the spectators' line and the delay line now come between the
    // opponent's line and Phrases.
    expect(phrases?.previousElementSibling?.matches(".flip")).toBe(true);
    const toggle = phrases?.querySelector("button.phrases-toggle");
    expect(toggle?.textContent?.trim()).toBe("Phrases");
    expect(toggle?.getAttribute("type")).toBe("button");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(toggle?.getAttribute("aria-controls")).toBe("phrase-list");
    const list = doc.querySelector("#phrase-list[hidden]");
    expect(list?.parentElement).toBe(phrases);
    expect(list?.getAttribute("role")).toBe("group");
    expect(list?.getAttribute("aria-label")).toBe("Phrases");
    expect(attr("#online .phrase-status", "role")).toBe("status");

    const board = doc.querySelector("#board .board-scroll");
    expect(board?.previousElementSibling?.matches(".said.said-far[hidden]")).toBe(true);
    expect(board?.nextElementSibling?.matches(".said.said-near[hidden]")).toBe(true);
    expect(attr("#phrase-news", "role")).toBe("status");
    expect(doc.querySelector("#phrase-news")?.classList.contains("visually-hidden")).toBe(true);
    expect(doc.querySelector("#announcer")?.nextElementSibling?.id).toBe("phrase-news");
  });

  it("play.css: the phrases' buttons are at least 44 pixels, and a fresh bubble fades only with motion allowed", () => {
    const css = read("src/play.css");
    const [still, moving] = css.split(':root:is([data-motion="normal"], [data-motion="fast"]) {');
    expect(still).toMatch(
      /\.phrases button,\s*\.result-phrases button\s*\{[^}]*min-width: 2\.75rem;[^}]*min-height: 2\.75rem;/,
    );
    expect(still).toMatch(/\.said\.is-fresh\s*\{[^}]*var\(--accent\)/);
    expect(still).not.toMatch(/\.said\s*\{[^}]*transition/);
    expect(moving).toMatch(/\.said\s*\{[^}]*transition/);
  });

  // Review: the result dialog's phrase line grew with its first words and moved the buttons.
  it("play.css: under the phrases, the result dialog's phrase line keeps room for two lines", () => {
    expect(read("src/play.css")).toMatch(
      /\.result-phrases:not\(\[hidden\]\) \+ \.result-said\s*\{[^}]*min-height: 3em;[^}]*line-height: 1\.5;/,
    );
  });

  // The board's notice and the lobby's share the class notice; only the board's is drawn text.
  it("play.css: the board's notice text is styled, and the lobby's notice is not", () => {
    const page = builtPage("play.html");
    const style = page.createElement("style");
    style.textContent = read("src/play.css");
    page.head.append(style);
    const overlay = page.createElementNS("http://www.w3.org/2000/svg", "g");
    overlay.classList.add("overlay");
    const text = page.createElementNS("http://www.w3.org/2000/svg", "text");
    text.classList.add("notice");
    overlay.append(text);
    page.body.append(overlay);
    const size = (element: Element | null) =>
      page.defaultView?.getComputedStyle(element as Element).getPropertyValue("font-size");
    expect(size(text)).toBe("28px");
    expect(size(page.querySelector("div.notice"))).not.toBe("28px");
  });

  // Spectate plan, web/play.html.
  it("play.html: the online bar has a spectators line, a delay line, and Flip board, the lobby a watch-waiting panel and the two watch links, and the arenas a Live games heading, list, and empty line", () => {
    const watchers = doc.querySelector("#online #watchers.watchers:not([hidden])");
    expect(watchers?.previousElementSibling?.id).toBe("opponent");
    expect(watchers?.getAttribute("role")).toBeNull();
    expect(watchers?.nextElementSibling?.matches(".delay[hidden]")).toBe(true);
    const flip = watchers?.nextElementSibling?.nextElementSibling;
    expect(flip?.matches('button.flip[type="button"][aria-pressed="false"][hidden]')).toBe(true);
    expect(flip?.textContent?.trim()).toBe("Flip board");
    expect(flip?.getAttribute("aria-keyshortcuts")).toBe("F");

    const waiting = doc.querySelector("#lobby .lobby-watch-waiting[hidden]");
    expect(waiting?.previousElementSibling?.classList.contains("lobby-join")).toBe(true);
    expect(waiting?.querySelector(".spinner")?.getAttribute("aria-hidden")).toBe("true");
    expect(waiting?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "It shows here as soon as both players are in.",
    );

    const actions = doc.querySelector("#lobby .notice-actions");
    const watchGame = actions?.querySelector("a.watch-game[hidden]");
    expect(watchGame?.textContent).toBe("Watch this game");
    const others = actions?.querySelector("a.watch-others[hidden]");
    expect(others?.textContent).toBe("Watch other games");
    expect(others?.getAttribute("href")).toBe("/play?arenas");

    const heading = doc.querySelector("#arenas h3#live-heading");
    expect(heading?.textContent).toBe("Live games");
    expect(heading?.getAttribute("tabindex")).toBe("-1");
    expect(heading?.previousElementSibling?.classList.contains("arenas-empty")).toBe(true);
    const list = doc.querySelector("#arenas ol.live-list");
    expect(list?.getAttribute("aria-labelledby")).toBe("live-heading");
    expect(list?.nextElementSibling?.textContent).toBe(
      "No arena games are being played right now.",
    );
    expect(doc.querySelector(".arenas-intro")?.textContent?.replace(/\s+/g, " ").trim()).toMatch(
      /You can also watch any game in play\.$/,
    );
    expect(attr('meta[name="description"]', "content")).toContain("or watch a game");
  });

  // Spectate review: spectators read the board's keys too, and M and A do nothing for them.
  it("play.html: the board's keys say M and A switch modes only on the player's turn", () => {
    const keys = doc.querySelector("#board .keys")?.textContent?.replace(/\s+/g, " ").trim();
    expect(keys).toMatch(/Enter or Space chooses a tile, and Escape clears\./);
    expect(keys).toMatch(/On your turn, M and A switch between Move and Attack\.$/);
  });

  it("play.css: a watch link in Live games is at least 44 pixels, with the focus ring, and Live games takes the open arenas' list rules", () => {
    const css = read("src/play.css");
    expect(css).toMatch(/\.arenas-list:not\(\[hidden\]\),\s*\.live-list:not\(\[hidden\]\)\s*\{/);
    // A watch link takes the rule every link in the arenas does.
    expect(css).toMatch(/\.arenas a \{[^}]*min-height: 2\.75rem;/);
    expect(css).toMatch(/\.arenas a:focus-visible,/);
  });

  // Found in the browser walk-through: a spectator waiting for the game saw an empty board and
  // the players' controls beside the lobby.
  // A guest's Rated choice is hidden by its attribute, which a display rule would undo.
  it("play.css: the arenas' game choices are laid out only while shown", () => {
    const css = read("src/play.css");
    expect(css).toMatch(/\.arenas fieldset label:not\(\[hidden\]\)\s*\{[^}]*display:\s*flex/);
  });

  it("play.css: before the game, a spectator's waiting screen and the crowded notice show no board", () => {
    const css = read("src/play.css");
    const noBoard = [...css.matchAll(/\.play-main:is\(([^)]*)\)\s*(?::is\([^)]*\)\s*)?\{/g)]
      .map(([, screens]) => screens ?? "")
      .filter((screens) => screens.includes('"waiting"'));
    expect(noBoard).toHaveLength(2);
    for (const screens of noBoard) {
      expect(screens).toContain('[data-screen="watch-waiting"]');
      expect(screens).toContain('[data-screen="crowded"]');
    }
  });

  it("play.html: the new-game dialog links to the arenas", () => {
    const link = doc.querySelector('dialog#setup a[href="/play?arenas"]');
    expect(link?.textContent?.trim()).toBe("Find an opponent online in the arenas");
  });

  // Second review: the arenas had no way to the other games but Back.
  it("play.html: the arenas link to the other games", () => {
    const link = doc.querySelector('#arenas a[href="/play"]');
    expect(link?.textContent?.trim()).toBe("Play the computer or a friend instead");
  });

  // Second review: WebKit drops the semantics of a list without markers, and this order matters.
  it("play.html: the open arenas are a list to VoiceOver as well", () => {
    expect(attr("#arenas ol.arenas-list", "role")).toBe("list");
  });

  // Tutorial plan: in main, before #board, a hidden section labelled by its heading, holding the
  // step, the hint, and the actions.
  it("play.html: the lesson section is hidden, labelled by its heading, and holds the step, the hint, and the actions", () => {
    const section = doc.querySelector("main section#lesson");
    expect(section?.hasAttribute("hidden")).toBe(true);
    expect(section?.nextElementSibling?.id).toBe("board");
    const heading = doc.getElementById(section?.getAttribute("aria-labelledby") ?? "");
    expect(heading?.tagName).toBe("H2");
    expect(heading?.parentElement).toBe(section);
    expect(section?.querySelector("#lesson-say.lesson-say")).not.toBeNull();
    expect(section?.querySelector(".lesson-count")).not.toBeNull();
    expect(section?.querySelector(".lesson-hint")?.hasAttribute("hidden")).toBe(true);
    const actions = [...(section?.querySelectorAll(".lesson-actions > *") ?? [])].map((each) => [
      each.tagName,
      each.className,
      each.textContent?.trim(),
      each.getAttribute("href"),
      each.hasAttribute("hidden"),
    ]);
    expect(actions).toEqual([
      ["A", "next primary", "", null, true],
      ["BUTTON", "restart", "Start over", null, false],
      ["A", "", "All lessons", "/learn", false],
    ]);
  });

  // Lessons plan: the more line holds a link to How to play, or one to each unit in the guide.
  it("play.html: the lesson's Read more is a paragraph, so it can hold several links", () => {
    const more = doc.querySelector("#lesson .more");
    expect(more?.tagName).toBe("P");
    expect(more?.hasAttribute("hidden")).toBe(true);
    expect(more?.nextElementSibling?.className).toBe("lesson-actions");
  });

  // Lessons plan: after the hint, a hidden form for the first game's team.
  it("play.html: the lesson section holds the team form: a fieldset with its legend and error, and Start the game", () => {
    const form = doc.querySelector("#lesson form.lesson-team");
    expect(form?.previousElementSibling?.className).toBe("lesson-hint");
    expect(form?.hasAttribute("hidden")).toBe(true);
    expect(form?.hasAttribute("novalidate")).toBe(true);
    const fieldset = form?.querySelector("fieldset");
    expect(fieldset?.firstElementChild?.tagName).toBe("LEGEND");
    expect(fieldset?.querySelector("legend")?.textContent).toBe("Choose 4 units for your team");
    expect(fieldset?.querySelector("ul.team-choices")).not.toBeNull();
    const error = doc.getElementById(fieldset?.getAttribute("aria-describedby") ?? "");
    expect([error?.tagName, error?.className, error?.hasAttribute("hidden")]).toEqual([
      "P",
      "team-error",
      true,
    ]);
    expect(error?.parentElement).toBe(fieldset);
    const start = form?.querySelector("button");
    expect([start?.getAttribute("type"), start?.className, start?.textContent]).toEqual([
      "submit",
      "primary",
      "Start the game",
    ]);
  });

  it("play.html: the description offers ten short lessons", () => {
    expect(attr('meta[name="description"]', "content")).toContain("and ten short lessons");
  });

  // Tutorial plan: after #setup, the dialog that offers the lessons.
  it("play.html: the offer dialog is labelled, described, and offers Start the lessons before Skip to a game", () => {
    const dialog = doc.querySelector("dialog#welcome");
    expect(dialog?.previousElementSibling?.id).toBe("setup");
    expect(words(doc.getElementById(dialog?.getAttribute("aria-labelledby") ?? ""))).toBe(
      "New to Spirecrown?",
    );
    expect(words(doc.getElementById(dialog?.getAttribute("aria-describedby") ?? ""))).toBe(
      "Ten short lessons teach the game on its own board, from moving a unit to a first game against the computer. You can come back to them at any time from Learn.",
    );
    const choices = [...(dialog?.querySelectorAll(".welcome-actions > *") ?? [])].map((each) => [
      each.tagName,
      words(each),
      each.getAttribute("href"),
    ]);
    expect(choices).toEqual([
      ["A", "Start the lessons", "/play?lesson=moving"],
      ["BUTTON", "Skip to a game", null],
    ]);
  });

  it("play.html: the page never mentions Tactics Arena", () => {
    expect(html.toLowerCase()).not.toContain("tactics arena");
  });
});

describe("games.html", () => {
  const games = builtPage("games.html");
  const content = (name: string) =>
    games.querySelector(`meta[name="${name}"]`)?.getAttribute("content");

  // Replays plan, test 52. "`web/games.html` (new): the same head as `team.html` (title "My
  // Spirecrown games", description "The Spirecrown games kept in this browser, to replay,
  // download, or share.", `noindex`, `appearance.js`, `style.css`, `replay.css`, `games.css`,
  // `start.ts`), `body class="games" data-page="games"`, the header with Home and a "Pages" nav
  // of Play and Teams". The head is the shared partial, and the nav, as every page's since, links
  // every other page.
  it("games.html: the header links every other page, and the page loads start.ts", () => {
    expect(games.querySelector('header.play-header a[href="/"]')).not.toBeNull();
    expect(pagesNav(games)).toEqual([
      ["Play", "/play"],
      ["Learn", "/learn"],
      ["Teams", "/team"],
      ["Arenas", "/play?arenas"],
      ["Tournaments", "/tournaments"],
      ["How to play", "/rules"],
      ["Units", "/units"],
      ["Leaderboard", "/leaderboard"],
      ["Sign in", "/account"],
    ]);

    const scripts = [...games.querySelectorAll('script[type="module"]')];
    expect(scripts.map((script) => script.getAttribute("src"))).toEqual(["/src/start.ts"]);
    expect(games.querySelector('head script[src="/appearance.js"]:not([type])')).not.toBeNull();
    expect(games.querySelectorAll("[data-page]")).toHaveLength(1);
    expect(games.body.getAttribute("data-page")).toBe("games");
    expect(games.body.classList.contains("games")).toBe(true);
    const styles = [...games.querySelectorAll('link[rel="stylesheet"]')].map((style) =>
      style.getAttribute("href"),
    );
    for (const sheet of ["/src/style.css", "/src/replay.css", "/src/games.css"]) {
      expect(styles, sheet).toContain(sheet);
    }

    expect(games.documentElement.getAttribute("lang")).toBe("en");
    expect(games.title).toBe("My Spirecrown games");
    expect(content("description")).toBe(
      "The Spirecrown games kept in this browser, to replay, download, or share.",
    );
    expect(content("robots")).toBe("noindex");
    expect(content("viewport")).toBeTruthy();
    expect(content("color-scheme")).toBe("dark light");
  });

  // The other pages link My games after Teams, as Play and Teams do. The account page keeps its
  // own link, and the moderators' page, which no nav links, lists every page.
  it("account.html and mod.html: the header links every page, My games after Teams", () => {
    for (const page of ["account.html", "mod.html"]) {
      expect(pagesNav(builtPage(page)), page).toEqual([
        ["Play", "/play"],
        ["Learn", "/learn"],
        ["Teams", "/team"],
        ["My games", "/games"],
        ["Arenas", "/play?arenas"],
        ["Tournaments", "/tournaments"],
        ["How to play", "/rules"],
        ["Units", "/units"],
        ["Leaderboard", "/leaderboard"],
        ["Sign in", "/account"],
      ]);
    }
  });

  // "`<noscript>` says "Spirecrown needs JavaScript to show your games."" start.ts fills and then
  // removes the page's first status line, so that line is the loading line, beside the noscript
  // line as on the other pages, and it comes before the page's own status lines.
  it("games.html: a noscript line says what JavaScript is for, with the loading line beside it", () => {
    const noscript = games.querySelector("noscript");
    expect(noscript?.textContent?.replace(/\s+/g, " ").trim()).toContain(
      "Spirecrown needs JavaScript to show your games.",
    );
    const line = games.querySelector('[role="status"]');
    expect(line?.parentElement).toBe(noscript?.parentElement);
    expect(line?.textContent?.trim()).toBe("");
  });

  // "`main` with the list section, the replay section, and the dialog": the page's heading is there
  // before any script runs, and the delete dialog is closed.
  it("games.html: the page has its heading, and its dialog is closed", () => {
    expect(games.querySelectorAll("h1")).toHaveLength(1);
    expect(games.querySelector("main h1")?.textContent?.trim()).toBe("My games");
    const dialog = games.querySelector("main dialog");
    expect(dialog).not.toBeNull();
    expect(dialog?.hasAttribute("open")).toBe(false);
  });

  it("games.html: the page never mentions Tactics Arena", () => {
    expect(read("games.html").toLowerCase()).not.toContain("tactics arena");
  });
});

describe("what changes, file by file", () => {
  it("web/package.json: the web package depends on the engine through the workspace", () => {
    const pkg = JSON.parse(read("package.json")) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.["@spirecrown/engine"]).toBe("workspace:*");
  });

  // Storefront plan: the home page links the game pages; merging it is the release.
  it("decisions: the home page links /play and /team", () => {
    const home = builtPage("index.html");
    const paths = [...home.querySelectorAll("a[href]")].map(
      (link) => new URL(link.getAttribute("href") ?? "", "https://spirecrown.com").pathname,
    );
    expect(paths).toContain("/play");
    expect(paths).toContain("/team");
  });

  // Storefront plan: one copy of how the board is drawn, in board.css, before what playing adds.
  // Review: play.css imports board.css, and team.css imports play.css, since the build linked a
  // page's own sheet before a sheet it shares with other pages; the browser test checks the order.
  it("play.html, rules.html, team.html, units.html, and learn.html: load style.css, then their own sheet, which imports the board's first", () => {
    for (const [file, own] of [
      ["play.html", "play"],
      ["rules.html", "play"],
      ["team.html", "team"],
      ["units.html", "play"],
      ["learn.html", "play"],
    ] as const) {
      const sheets = [...builtPage(file).querySelectorAll('link[rel="stylesheet"]')]
        .map((link) => link.getAttribute("href"))
        .filter((href) => /\/src\/(style|board|play|team)\.css$/.test(href ?? ""));
      expect(sheets, file).toEqual(["/src/style.css", `/src/${own}.css`]);
    }
    expect(read("src/play.css")).toMatch(/^(\/\*[^*]*\*\/\s*)?@import "\.\/board\.css";/);
    expect(read("src/team.css")).toMatch(/^(\/\*[^*]*\*\/\s*)?@import "\.\/play\.css";/);
  });
});

describe("play.html: accessibility review", () => {
  // Review: Start fell below the fold; it sits in a row kept at the dialog's foot.
  it("play.html: Start sits in a row that play.css keeps in view at the dialog's foot", () => {
    expect(doc.querySelector("dialog#setup .dialog-foot button[type=submit]")).not.toBeNull();
    const css = read("src/play.css");
    // Corrected in review: the row sits flush with the dialog's edge, its padding undone, and the
    // dialog scrolls a focused control clear of it (WCAG 2.4.11). Settings plan: the rules are
    // shared by every form dialog, the Settings dialog's Done row included.
    expect(css).toMatch(
      /\.form-dialog \.dialog-foot\s*\{[^}]*position:\s*sticky;[^}]*bottom:\s*-1\.5rem/,
    );
    expect(css).toMatch(/\.form-dialog\s*\{[^}]*scroll-padding-bottom:\s*5rem/);
  });

  // Review (2.5.8): a phone gets a toggle for a board large enough to tap.
  it("play.html: the board has a zoom toggle before it and a box that scrolls", () => {
    const toggle = doc.querySelector("#board > button#zoom-board[aria-pressed]");
    expect(toggle?.textContent?.trim()).toBe("Larger board");
    // Corrected for quick phrases: the opponent's bubble sits between the toggle and the board.
    const board = doc.querySelector("#board > .board-scroll");
    expect(toggle?.nextElementSibling?.nextElementSibling).toBe(board);
  });

  // Settings plan: motion is gated by data-motion, which appearance.js always sets, so that Off
  // stops it whatever the device says (WCAG 2.3.3).
  it("play.html: motion runs only when data-motion allows it", () => {
    const css = read("src/play.css");
    expect(css).not.toMatch(/prefers-reduced-motion/);
    const gate = ':root:is([data-motion="normal"], [data-motion="fast"]) {';
    const [still = "", rest = ""] = css.split(gate);
    // The gate's block ends at the first line that closes it.
    const [moving = ""] = rest.split("\n}\n");
    expect(doc.querySelector("#lobby .spinner")).not.toBeNull();
    expect(still).not.toMatch(/\.spinner\s*\{[^}]*animation:/);
    expect(moving).toMatch(/\.spinner\s*\{[^}]*animation:/);
    expect(still).not.toMatch(/\.hold\.is-holding::after\s*\{[^}]*transition:/);
    expect(moving).toMatch(
      /\.hold\.is-holding::after\s*\{\s*transition: transform 1s linear;\s*\}/,
    );
    // Animation plan: the board's animation is run by stage.ts, so its old CSS goes, and nothing
    // the stage draws takes a click.
    for (const gone of [".is-arriving", ".is-hit", "@keyframes arrive", "@keyframes struck"]) {
      expect(css, gone).not.toContain(gone);
    }
    expect(css).toMatch(/\.stage,\s*\.overlay\s*\{\s*pointer-events: none;\s*\}/);
  });

  // Online plan, Decision, Accessibility: "The invite link is a labelled read-only field".
  it("play.html: the invite link is a labelled read-only field, and the join panel's team choice is labelled", () => {
    const invite = doc.querySelector<HTMLInputElement>("#lobby input#invite");
    expect(invite?.readOnly).toBe(true);
    expect(doc.querySelector('label[for="invite"]')?.textContent?.trim()).toBeTruthy();
    expect(doc.querySelector('#lobby label[for="join-team"]')?.textContent?.trim()).toBe(
      "Your team",
    );
  });
});

describe("accounts", () => {
  // Ratings plan, test 60: the intro says what a rated game does, where it said there were no
  // ratings.
  it("play.html: the online bar has a players line, and the arenas intro no longer promises no names", () => {
    expect(doc.querySelector("#online #players")).not.toBeNull();
    const intro = doc.querySelector(".arenas-intro")?.textContent?.replace(/\s+/g, " ") ?? "";
    expect(intro).toContain("Rated games change both players' ratings");
    expect(intro).not.toContain("no ratings");
    expect(intro).not.toContain("no names");
  });
});

describe("play.html: performance budgets", () => {
  // Performance budgets plan, decision 9: the board's room is kept, so nothing below it moves.
  it("play.html: before the board is drawn its room is kept at the ratio of the board's viewBox", () => {
    const board = createBoard(new JSDOM("").window.document, () => {});
    const [kept, drawn] = keptRoom(read("src/play.css"), ".board-scroll", board.element);
    expect(kept).toHaveLength(2);
    expect(kept).toEqual(drawn);
  });

  // Review: a Larger board chosen earlier in the visit drew the board taller than the room kept
  // for it, so the panel and the log moved down when it arrived.
  it("play.html: a Larger board keeps a room as wide as the larger board", () => {
    expect(read("src/play.css")).toMatch(
      /\.board-wrap\.is-zoomed \.board,\s*\.board-wrap\.is-zoomed \.board-scroll:empty::before\s*\{[^}]*width:\s*calc\(44px \* 600 \/ 32\)/,
    );
  });

  // Review: the alert shared the board's grid area and was drawn under the board's box, which
  // took the clicks and taps meant for its Reload button. e2e/start.spec.ts clicks it.
  it("play.html: the loading line sits in the board's grid area, drawn above the board's box", () => {
    expect(read("src/play.css")).toMatch(
      /\.play-main > \.loading\s*\{[^}]*grid-area:\s*board;[^}]*z-index:\s*1;/,
    );
  });

  // Review: without JavaScript the room was blank space above the line saying why no board came.
  it("play.html: the board's room is kept only when scripts run", () => {
    expect(read("src/play.css")).toMatch(
      /@media \(scripting: enabled\)\s*\{\s*\.board-scroll:empty::before\s*\{[^}]*aspect-ratio/,
    );
  });

  // start.ts adds Settings after the first paint; on a phone it wrapped the header to another
  // line and moved the page down.
  it("play.css: the header keeps Settings' room, styled as Settings, until start.ts adds it, only when scripts run", () => {
    const room = "[data-page] > .play-header::after";
    expect(read("src/play.css")).toMatch(
      /@media \(scripting: enabled\)\s*\{\s*\[data-page\] > \.play-header:not\(:has\(> \.settings-open\)\)::after\s*\{\s*content: "Settings";\s*visibility: hidden;/,
    );
    // Every rule that sizes Settings sizes its room too.
    for (const sheet of ["src/style.css", "src/play.css"]) {
      const css = read(sheet).replace(/\/\*[^]*?\*\//g, "");
      const selectors = [...css.matchAll(/([^{}]*)\{/g)].map(([, list = ""]) =>
        list.split(",").map((each) => each.trim()),
      );
      const settings = selectors.filter((list) => list.includes(".settings-open"));
      expect(settings.length, sheet).toBeGreaterThan(0);
      for (const list of settings) expect(list, sheet).toContain(room);
    }
  });
});

describe("moderation", () => {
  it("pages: mod.html has the header nav ending with the account link, noindex, and the footer", () => {
    const mod = builtPage("mod.html");
    expect(mod.title).toBe("Moderation: Spirecrown");
    expect(mod.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex");
    const last = mod.querySelector("header nav")?.lastElementChild;
    expect(last?.classList.contains("account-link")).toBe(true);
    expect(last?.getAttribute("href")).toBe("/account");
    expect(mod.querySelector("footer [data-year]")).not.toBeNull();
    expect(mod.querySelector("main.mod-main h1")?.textContent).toBe("Moderation");
    // Each table scrolls in a box a keyboard can reach, named by the table's caption.
    for (const box of mod.querySelectorAll(".table-scroll")) {
      expect(box.getAttribute("tabindex")).toBe("0");
      const caption = mod.getElementById(box.getAttribute("aria-labelledby") ?? "");
      expect(box.querySelector("caption")).toBe(caption);
    }
    expect(read("vite.config.ts")).toMatch(/mod: page\("mod\.html"\)/);
  });
});

describe("leaderboard", () => {
  // Leaderboard plan, test 20. Navigation repeated across pages keeps its order (WCAG 2.2 SC
  // 3.2.3), and a page leaves its own link out, as play.html has no Play link.
  it("pages: every header nav links Leaderboard just before the account link", () => {
    for (const file of PAGES.filter((file) => file !== "leaderboard.html")) {
      const link = builtPage(file).querySelector('header nav[aria-label="Pages"]')?.lastElementChild
        ?.previousElementSibling;
      expect(link?.getAttribute("href"), file).toBe("/leaderboard");
      expect(link?.textContent?.trim(), file).toBe("Leaderboard");
    }
    expect(pagesNav(builtPage("leaderboard.html"))).toEqual([
      ["Play", "/play"],
      ["Learn", "/learn"],
      ["Teams", "/team"],
      ["My games", "/games"],
      ["Arenas", "/play?arenas"],
      ["Tournaments", "/tournaments"],
      ["How to play", "/rules"],
      ["Units", "/units"],
      ["Sign in", "/account"],
    ]);
  });

  // Leaderboard plan, test 21. The home page's line closes its Ways to play, and the arenas' line
  // follows their way to the other games.
  it("index.html and the arenas link the leaderboard with the same sentence", () => {
    const lines = [
      builtPage("index.html").querySelector(".ways a[href='/leaderboard']")?.parentElement,
      doc.querySelector("#arenas .arenas-other + .arenas-leaderboard"),
    ];
    for (const line of lines) {
      expect(words(line)).toBe("The leaderboard lists the 100 highest-rated players this week.");
      const link = line?.querySelector("a");
      expect(link?.textContent).toBe("The leaderboard");
      expect(link?.getAttribute("href")).toBe("/leaderboard");
    }
  });
});

// Tournaments plan, "Web": every page's header nav gains Tournaments after Arenas. As the
// leaderboard does, the tournaments page leaves its own link out, and a tournament's page, like a
// game's, links every page. The home page and the policies keep their shorter nav.
describe("tournaments", () => {
  const SHORT_NAV = ["index.html", "privacy.html", "terms.html"];

  it("pages: every header nav links Tournaments just after Arenas", () => {
    for (const file of PAGES.filter((file) => ![...SHORT_NAV, "tournaments.html"].includes(file))) {
      const link = builtPage(file).querySelector(
        'header nav[aria-label="Pages"] a[href="/play?arenas"]',
      )?.nextElementSibling;
      expect(link?.getAttribute("href"), file).toBe("/tournaments");
      expect(link?.textContent?.trim(), file).toBe("Tournaments");
    }
  });

  it("tournaments.html and tournament.html: the header links every other page, and the build has both", () => {
    const every: [string, string][] = [
      ["Play", "/play"],
      ["Learn", "/learn"],
      ["Teams", "/team"],
      ["My games", "/games"],
      ["Arenas", "/play?arenas"],
      ["Tournaments", "/tournaments"],
      ["How to play", "/rules"],
      ["Units", "/units"],
      ["Leaderboard", "/leaderboard"],
      ["Sign in", "/account"],
    ];
    expect(pagesNav(builtPage("tournament.html"))).toEqual(every);
    expect(pagesNav(builtPage("tournaments.html"))).toEqual(
      every.filter(([name]) => name !== "Tournaments"),
    );
    for (const page of ["tournaments", "tournament"]) {
      const built = builtPage(`${page}.html`);
      const scripts = [...built.querySelectorAll('script[type="module"]')];
      expect(
        scripts.map((script) => script.getAttribute("src")),
        page,
      ).toEqual(["/src/start.ts"]);
      expect(built.body.getAttribute("data-page"), page).toBe(page);
      expect(read("vite.config.ts")).toMatch(new RegExp(`${page}: page\\("${page}\\.html"\\)`));
    }
  });
});
