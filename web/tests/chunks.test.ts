// What each page's script loads before it is used, read from the source: the modules a page's
// module reaches through its static imports, which the build puts in the chunks the page loads at
// once. A dynamic import() starts a chunk loaded only when it is called, so it is not followed. An
// import from @spirecrown/protocol is followed to the module that exports each name, since the
// package declares no side effects and the bundler leaves out the rest.
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = `${import.meta.dirname}/../..`;
const PROTOCOL = `${ROOT}/protocol`;

/** A value import or re-export of a module: what it names, or null for the whole module. */
interface Import {
  from: string;
  names: string[] | null;
}

const parsed = (file: string) =>
  ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);

/** The module's static value imports and re-exports, leaving out every type-only one. */
function importsOf(file: string): Import[] {
  const found: Import[] = [];
  for (const node of parsed(file).statements) {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
      const bindings = node.importClause?.namedBindings;
      const names =
        bindings && ts.isNamedImports(bindings)
          ? bindings.elements.filter((each) => !each.isTypeOnly).map((each) => each.name.text)
          : null;
      if (names?.length !== 0 || node.importClause?.name) {
        found.push({ from: (node.moduleSpecifier as ts.StringLiteral).text, names });
      }
    }
    if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier) {
      found.push({ from: (node.moduleSpecifier as ts.StringLiteral).text, names: null });
    }
  }
  return found;
}

/** The protocol's modules by the names its index exports from each. */
function protocolExports(): Map<string, string> {
  const byName = new Map<string, string>();
  for (const node of parsed(`${PROTOCOL}/src/index.ts`).statements) {
    if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.exportClause) {
      const from = (node.moduleSpecifier as ts.StringLiteral).text;
      for (const each of (node.exportClause as ts.NamedExports).elements) {
        if (!each.isTypeOnly) byName.set(each.name.text, `${PROTOCOL}/src/${from.slice(2)}.ts`);
      }
    }
  }
  return byName;
}

const EXPORTED = protocolExports();
const SUBPATHS = (
  JSON.parse(readFileSync(`${PROTOCOL}/package.json`, "utf8")) as {
    exports: Record<string, string>;
  }
).exports;

/** The files an import leads to: a module of the repo, or the package's name for any other. */
function targets(file: string, { from, names }: Import): string[] {
  if (from.startsWith("./")) return [`${file.replace(/[^/]+$/, "")}${from.slice(2)}`];
  if (from === "@spirecrown/protocol") {
    return (names ?? [...EXPORTED.keys()]).map((name) => EXPORTED.get(name) ?? `unknown ${name}`);
  }
  const subpath = SUBPATHS[from.replace("@spirecrown/protocol", ".")];
  return subpath ? [`${PROTOCOL}/${subpath.slice(2)}`] : [from];
}

/** Every module `entry` reaches through static value imports, as paths from the repo's root. */
function reached(entry: string): Set<string> {
  const seen = new Set<string>();
  const waiting = [`${ROOT}/${entry}`];
  for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
    const name = file.replace(`${ROOT}/`, "").replace(/\.ts$/, "");
    if (!seen.has(name)) {
      seen.add(name);
      if (file.startsWith(ROOT) && !file.endsWith(".svg?raw")) {
        const path = file.endsWith(".ts") ? file : `${file}.ts`;
        waiting.push(...importsOf(path).flatMap((each) => targets(path, each)));
      }
    }
  }
  return seen;
}

const ONLINE = [
  "online",
  "connection",
  "lobby-view",
  "phrases-view",
  "report-view",
  "arenas",
  "arenas-view",
];
const LESSONS = ["lesson", "lesson-view", "lessons"];
const BOARD = ["board-view", "stage", "scene", "panel", "log"];
const web = (names: string[]) => names.map((name) => `web/src/${name}`);
// Every module a page's HTML or a page's import() starts from.
const ENTRIES = [
  "main",
  "start",
  "play",
  "team",
  "units",
  "learn",
  "rules",
  "rules-diagrams",
  "account",
  "account-standing",
  "account-push",
  "mod",
  "footer",
  "play-online",
  "play-lesson",
  "game",
  "game-view",
  "profile",
  "profile-view",
  "leaderboard",
  "games",
  "keep-game",
  "record-file",
  "replay-view",
  "sync",
];

describe("chunks: what a page loads before it needs it", () => {
  it("chunks: the play page loads online play and the lessons only when it shows them", () => {
    const play = reached("web/src/play.ts");
    expect(play).toContain("web/src/match");
    for (const name of [...web(ONLINE), "web/src/seats", ...web(LESSONS)]) {
      expect(play, name).not.toContain(name);
    }
    for (const name of [...web(ONLINE), "web/src/seats"]) {
      expect(reached("web/src/play-online.ts"), name).toContain(name);
    }
    for (const name of web(LESSONS)) {
      expect(reached("web/src/play-lesson.ts"), name).toContain(name);
    }
  });

  it("chunks: no page, nor what a page loads later, loads the protocol's message validation or zod, and only online play and a game's page, once its game arrives, the dice check's hashes", () => {
    for (const entry of ENTRIES) {
      const modules = [...reached(`web/src/${entry}.ts`)];
      expect(modules, entry).not.toContain("protocol/src/messages");
      expect(modules, entry).not.toContain("zod");
      const hashes = modules.filter((name) => name.startsWith("@noble/"));
      if (entry === "play-online" || entry === "game-view") expect(hashes, entry).not.toEqual([]);
      else expect(hashes, entry).toEqual([]);
    }
  });

  it("chunks: the team, units, and rules pages leave the board's animation, panel, and log to the play page", () => {
    for (const entry of ["team", "units", "rules-diagrams"]) {
      const modules = reached(`web/src/${entry}.ts`);
      for (const name of web(BOARD)) expect(modules, `${entry} ${name}`).not.toContain(name);
    }
    for (const entry of ["units", "rules-diagrams"]) {
      expect(reached(`web/src/${entry}.ts`), entry).toContain("web/src/diagram");
    }
  });

  // Fitting offline play to the budgets: its code left Play now no room, so the board and the
  // team builder load the unit guide, and its diagrams, when its dialog first opens.
  it("chunks: the play and team pages load the unit guide only when its dialog opens", () => {
    for (const entry of ["play", "team"]) {
      const modules = reached(`web/src/${entry}.ts`);
      expect(modules, entry).toContain("web/src/unit-links");
      expect(modules, entry).not.toContain("web/src/unit-guide");
    }
  });

  // Fitting account sync to the budgets: Play now and the team page have no room for it, and a
  // signed-out page has no use for it, so account-link.ts loads it only on a page opened signed in.
  it("chunks: no page loads the sync of teams and settings before it knows the player is signed in", () => {
    for (const entry of ["main", "start", "play", "team", "account", "mod"]) {
      expect(reached(`web/src/${entry}.ts`), entry).not.toContain("web/src/sync");
    }
    expect(reached("web/src/sync.ts")).toContain("web/src/team-store");
  });

  // Fitting My games to the budgets: the list needs none of the rules, whose engine is the largest
  // file the site sends, and Play now has no room for the store.
  it("chunks: My games loads the engine only when a replay opens, and the play page the store only when a game ends", () => {
    const games = reached("web/src/games.ts");
    expect(games).toContain("web/src/game-store");
    for (const name of ["@spirecrown/engine", "web/src/record-file", "web/src/replay-view"]) {
      expect(games, name).not.toContain(name);
    }
    expect(reached("web/src/replay-view.ts")).toContain("web/src/match");
    const play = reached("web/src/play.ts");
    for (const name of ["web/src/keep-game", "web/src/game-store", "web/src/record-file"]) {
      expect(play, name).not.toContain(name);
    }
    expect(reached("web/src/keep-game.ts")).toContain("web/src/game-store");
  });

  // Fitting a game's page to the budgets: Game not found, and the wait for the archive, need none
  // of the rules, so the page loads them only once a game has arrived.
  it("chunks: a game's page loads the engine only once its game arrives", () => {
    const game = reached("web/src/game.ts");
    for (const name of ["@spirecrown/engine", "web/src/game-view", "web/src/replay-view"]) {
      expect(game, name).not.toContain(name);
    }
    expect(reached("web/src/game-view.ts")).toContain("web/src/replay-view");
  });

  // Profiles plan: "The profile page loads no WebAssembly". It draws no board, and its report
  // dialog is the one the result dialog's report shares, without the game's. Fitting it to the
  // budgets: No such player needs none of an open profile's code.
  it("chunks: a profile loads no engine, its report dialog included, and an open profile's code only once it arrives", () => {
    const profile = reached("web/src/profile.ts");
    expect(profile).not.toContain("web/src/profile-view");
    const view = reached("web/src/profile-view.ts");
    expect(view).toContain("web/src/report-dialog");
    for (const modules of [profile, view]) {
      expect(modules).not.toContain("web/src/report-view");
      expect(modules).not.toContain("@spirecrown/engine");
    }
  });

  // Leaderboard plan: the page "loads no WebAssembly, like the profile page", and only the
  // protocol's modules that load no Zod.
  it("chunks: the leaderboard loads no engine and no Zod", () => {
    const leaderboard = reached("web/src/leaderboard.ts");
    expect(leaderboard).toContain("web/src/leaderboard-page");
    for (const name of ["@spirecrown/engine", "zod"]) expect(leaderboard, name).not.toContain(name);
  });

  // Notifications on the site: the account page offers them only to a signed-in player outside the
  // apps, so it loads the switch, and the subscription code with it, only once it offers them. The
  // service worker shows a notification without the engine or Zod.
  it("chunks: the account page loads notifications only when it offers them, and the service worker no engine", () => {
    const account = reached("web/src/account.ts");
    for (const name of ["web/src/account-push", "web/src/push"]) {
      expect(account, name).not.toContain(name);
    }
    expect(reached("web/src/account-push.ts")).toContain("web/src/push");
    const worker = reached("web/src/sw.ts");
    expect(worker).toContain("web/src/push-worker");
    for (const name of ["@spirecrown/engine", "zod"]) expect(worker, name).not.toContain(name);
  });
});
