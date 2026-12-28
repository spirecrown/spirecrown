// The privacy policy against the code: what web/src stores in the browser and what
// server/wrangler.jsonc gives the Worker are read from the source, and each must have its line in
// privacy.html, so a change that keeps something new fails here until the policy says so.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DELETIONS_MAX, lessonEnded, lessonStarted, startedCount } from "@spirecrown/protocol";
import type { AccountData } from "@spirecrown/protocol";
import { errorReport, REPORTS_PER_VISIT } from "@spirecrown/protocol/report";
import { BLOBS, languageFor } from "../../server/src/counts";
import {
  MOD_LOG_MS,
  PHRASE_WINDOW_MS,
  REPORT_KEEP_MS,
  SESSION_MS,
  PHRASES_PER_WINDOW,
  PUSH_DEVICES,
  TOMBSTONE_MS,
  WATCHERS_PER_ADDRESS,
} from "../../server/src/limits";
import { FINISHED_LIFE, WAITING_LIFE } from "../../server/src/room";
import { join, openRoom } from "../../server/tests/helpers";
import { WRANGLER_CONFIG } from "../../server/wrangler-config";
import { KEEP_MS, loadToken, saveToken } from "../src/seats";
import { builtPage, words } from "./dom-helpers";
import { memory } from "./helpers";

const SRC = `${import.meta.dirname}/../src`;

const HOUR = 60 * 60 * 1000;

/** The two periods, in seconds, a Cloudflare rate limit can count over, as the policy words them. */
const PERIODS: Record<number, string> = { 10: "10 seconds", 60: "minute" };

/** The browser storage APIs the policy could have to name, as they are written in code. */
const APIS = [
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "document.cookie",
  "cookieStore",
  "caches",
  "navigator.serviceWorker",
];

/** What the policy's table calls each storage the game uses. */
const KINDS: Record<string, string> = {
  localStorage: "Local storage",
  sessionStorage: "Session storage",
  indexedDB: "Indexed database",
  caches: "Cache storage",
  "navigator.serviceWorker": "Service worker",
};

/** Every TypeScript file under web/src. */
function sources(): string[] {
  return readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts"))
    .map((file) => readFileSync(`${SRC}/${file}`, "utf8"));
}

/** Every storage key the code names: a string literal starting `spirecrown.`, as it is written. */
function keysIn(code: string): Set<string> {
  return new Set(
    [...code.matchAll(/["'`](spirecrown\.[^"'`]+)["'`]/g)].map(([, key]) => key ?? ""),
  );
}

/** The browser storage APIs web/src uses. */
function storageApis(): string[] {
  const code = sources().join("\n");
  return APIS.filter((api) => new RegExp(`\\b${api.replace(".", "\\.")}\\b`).test(code));
}

/**
 * Everything in a Wrangler config that gives the Worker data to keep or see: the name of every
 * binding (any object's `binding`, or the `name` of an object in an array), and logs or traces
 * when any are on.
 */
function bindings(config: unknown): Set<string> {
  const found = new Set<string>();
  const walk = (value: unknown, inArray: boolean): void => {
    if (Array.isArray(value)) {
      for (const each of value) walk(each, true);
    } else if (value && typeof value === "object") {
      const { binding, name } = value as { binding?: unknown; name?: unknown };
      if (typeof binding === "string") found.add(binding);
      else if (inArray && typeof name === "string") found.add(name);
      for (const inner of Object.values(value)) walk(inner, false);
    }
  };
  walk(config, false);
  type Switch = { enabled?: unknown } | undefined;
  const { observability, logpush, tail_consumers } = config as {
    observability?: { enabled?: unknown; logs?: Switch; traces?: Switch };
    logpush?: unknown;
    tail_consumers?: unknown;
  };
  const on = (section: Switch) => section?.enabled === true;
  if (on(observability) || on(observability?.logs) || on(observability?.traces)) {
    found.add("observability");
  }
  if (logpush === true) found.add("logpush");
  if (Array.isArray(tail_consumers) && tail_consumers.length > 0) found.add("tail_consumers");
  return found;
}

const policy = builtPage("privacy.html");

/** The elements of the policy's section under this heading, up to the next. */
function section(heading: string): Element[] {
  const found = [...policy.querySelectorAll("h2")].find((h2) => words(h2) === heading);
  expect(found, heading).toBeDefined();
  const elements: Element[] = [];
  for (let at = found?.nextElementSibling; at && at.tagName !== "H2"; at = at.nextElementSibling) {
    elements.push(at);
  }
  return elements;
}

/** The table under "What stays in your browser". */
function storageTable(): HTMLTableElement | undefined {
  const table = section("What stays in your browser").find(
    (element) => element.tagName === "TABLE",
  );
  expect(table).toBeDefined();
  return table as HTMLTableElement | undefined;
}

const storageRows = () => [...(storageTable()?.tBodies[0]?.rows ?? [])];

const cell = (row: HTMLTableRowElement, index: number) => words(row.cells[index]);
/** The rows of what the page's own code stores, and of the cookie the server sets. */
const browserRows = () => storageRows().filter((row) => cell(row, 1) !== "Cookie");
const cookieRows = () => storageRows().filter((row) => cell(row, 1) === "Cookie");
/** The service worker's row, named by its script's address rather than a storage key. */
const workerRows = () => storageRows().filter((row) => cell(row, 1) === "Service worker");
const listedKeys = () =>
  new Set(
    browserRows()
      .filter((row) => !workerRows().includes(row))
      .map((row) => words(row.cells[0]?.querySelector("code"))),
  );
const bindingLines = () =>
  [...policy.querySelectorAll("[data-binding]")].map((line) => line.getAttribute("data-binding"));
/** The words of every line bound to this name, in order. */
const bindingLine = (name: string) =>
  [...policy.querySelectorAll(`[data-binding="${name}"]`)].map(words).join(" ");

describe("privacy: the policy lists what the code keeps", () => {
  it("privacy: the keys web/src stores are exactly the keys privacy.html lists", () => {
    const stored = keysIn(sources().join("\n"));
    const listed = listedKeys();
    expect(stored.size).toBeGreaterThan(0);
    expect([...stored]).toContain("spirecrown.seats");
    expect([
      ...[...stored]
        .filter((key) => !listed.has(key))
        .map((key) => `web/src stores "${key}", which privacy.html doesn't list.`),
      ...[...listed]
        .filter((key) => !stored.has(key))
        .map((key) => `privacy.html lists "${key}", which web/src no longer stores.`),
    ]).toEqual([]);
  });

  it("privacy: the browser storage web/src uses is the storage privacy.html names", () => {
    const apis = storageApis();
    expect(
      apis
        .filter((api) => !(api in KINDS))
        .map((api) => `web/src uses ${api}, which privacy.html doesn't name.`),
    ).toEqual([]);
    expect(new Set(apis.map((api) => KINDS[api]))).toEqual(
      new Set(browserRows().map((row) => cell(row, 1))),
    );
  });

  it("privacy: the summary says the games you finish stay in your browser, as their row does", () => {
    expect(storageRows().map((row) => cell(row, 0))).toContain("spirecrown.games");
    expect(words(section("In short")[0])).toContain(
      "Your choices, your teams, and the games you finish stay in your browser.",
    );
  });

  it("privacy: the service worker's row names the script the pages register", () => {
    const offline = readFileSync(`${SRC}/offline.ts`, "utf8");
    const registered = [...offline.matchAll(/\.register\("([^"]+)"/g)].map(([, path]) => path);
    expect(registered).toEqual(["/sw.js"]);
    expect(workerRows().map((row) => cell(row, 0))).toEqual(registered);
  });

  it("privacy: the one cookie is the server's session cookie, which scripts can't read, for its 30 days", () => {
    // Read as text: sessions.ts needs the Worker's types, which the page's don't have.
    const sessions = readFileSync(`${SRC}/../../server/src/sessions.ts`, "utf8");
    const names = [...sessions.matchAll(/"(__Host-[\w-]+)"/g)].map(([, name]) => name);
    expect(cookieRows().map((row) => cell(row, 0))).toEqual(names);
    expect(sessions).toContain("HttpOnly");
    expect(SESSION_MS).toBe(30 * 24 * HOUR);
    const [session] = cookieRows();
    expect(session && cell(session, 2)).toContain("Scripts on the page can't read it");
    expect(session && cell(session, 3)).toBe("30 days, or until you sign out");
  });

  it("privacy: every binding and log in server/wrangler.jsonc has a line in privacy.html, and every line's binding exists", () => {
    const configured = bindings(WRANGLER_CONFIG);
    const lines = new Set(bindingLines());
    expect([
      ...[...configured]
        .filter((name) => !lines.has(name))
        .map(
          (name) =>
            `server/wrangler.jsonc has ${name}, which no line of privacy.html names (add data-binding="${name}" to the line that explains it).`,
        ),
      ...[...lines]
        .filter((name) => !configured.has(name ?? ""))
        .map((name) => `privacy.html names ${name}, which server/wrangler.jsonc no longer has.`),
    ]).toEqual([]);
  });

  it("privacy: the bindings reader finds bindings of every shape", () => {
    const config = {
      name: "worker",
      durable_objects: { bindings: [{ name: "A", class_name: "Room" }] },
      kv_namespaces: [{ binding: "B", id: "1" }],
      ratelimits: [{ name: "C", namespace_id: "1001" }],
      analytics_engine_datasets: [{ binding: "D", dataset: "plays" }],
      queues: { producers: [{ binding: "E", queue: "jobs" }] },
      ai: { binding: "F" },
      assets: { binding: "G", directory: "dist" },
      version_metadata: { binding: "H" },
      migrations: [{ tag: "v1" }],
      vars: { X: "1", name: "x" },
      observability: { enabled: true },
    };
    const all = ["A", "B", "C", "D", "E", "F", "G", "H"];
    expect(bindings(config)).toEqual(new Set([...all, "observability"]));
    expect(bindings({ ...config, observability: { enabled: false } })).toEqual(new Set(all));
    for (const section of ["logs", "traces"]) {
      expect(bindings({ observability: { [section]: { enabled: true } } })).toEqual(
        new Set(["observability"]),
      );
    }
    expect(bindings({ logpush: true, tail_consumers: [{ service: "t" }] })).toEqual(
      new Set(["logpush", "tail_consumers"]),
    );
    expect(bindings({ logpush: false, tail_consumers: [] })).toEqual(new Set());
  });

  it("privacy: the key reader finds every key starting spirecrown., whatever follows", () => {
    const code = `const a = "spirecrown.seats2"; const b = 'spirecrown.teamsV2';
      const c = \`spirecrown.team_\${id}\`; const d = "https://spirecrown.com/"; const e = "spirecrown";`;
    expect(keysIn(code)).toEqual(
      new Set(["spirecrown.seats2", "spirecrown.teamsV2", "spirecrown.team_${id}"]),
    );
  });

  it("privacy: the seat tokens last until the first online game after seats.ts's KEEP_MS", () => {
    expect(KEEP_MS).toBe(2 * 24 * HOUR);
    const seats = storageRows().find((row) => cell(row, 0) === "spirecrown.seats");
    expect(seats && cell(seats, 3)).toBe("Until your first online game after two days");
    // seats.ts keeps the opponent's mute beside the token.
    expect(seats && cell(seats, 2)).toContain(
      "and whether you muted your opponent's phrases in that game",
    );
    // A token goes when a game is joined after its two days, not when they pass: no clock runs.
    const storage = memory();
    saveToken(storage, "aaaaaaaaaa", "b2xk", 0);
    expect(loadToken(storage, "aaaaaaaaaa")).toBe("b2xk");
    saveToken(storage, "bbbbbbbbbb", "bmV3", KEEP_MS + 1);
    expect(loadToken(storage, "aaaaaaaaaa")).toBeNull();
  });

  it("privacy: what the browser section says an online game sends is what the room keeps", () => {
    const sent = words(storageTable()?.nextElementSibling);
    const kept = bindingLine("ROOMS");
    expect(sent).toMatch(/^Only an online game and your account send any of this to the server/);
    for (const thing of ["turn time", "team", "seat token", "move"]) {
      expect(sent, thing).toContain(thing);
      expect(kept, thing).toContain(thing);
    }
  });

  it("privacy: the limits on new games, lobby connections, watching connections, error reports, game counts, account requests, syncs, and tournament connections are the config's, and the counts are Cloudflare's to keep", () => {
    const { ratelimits = [] } = WRANGLER_CONFIG as {
      ratelimits?: { name: string; simple: { limit: number; period: number } }[];
    };
    const counted = {
      CREATE_LIMIT: "the games started from your IP address",
      LOBBY_LIMIT: "the lobby connections from your IP address",
      WATCH_LIMIT: "the connections to watch a game from your IP address",
      REPORT_LIMIT: "the error reports from your IP address",
      COUNT_LIMIT: "the game counts from your IP address",
      AUTH_LIMIT: "these requests from your IP address",
      SYNC_LIMIT:
        "your account's sync requests, its pages' sends of a push subscription, the daily games it starts, and the tournaments it creates",
      ARCHIVE_LIMIT: "these reads from your IP address",
      TOURNAMENT_LIMIT: "the tournament connections from your IP address",
    };
    for (const [name, what] of Object.entries(counted)) {
      const { limit, period: seconds } =
        ratelimits.find((each) => each.name === name)?.simple ?? {};
      const period = PERIODS[seconds ?? 0];
      expect(period, `${name}: a period of ${seconds} seconds`).toBeDefined();
      const line = bindingLine(name);
      expect(line, name).toContain(`Cloudflare counts ${what} in the last ${period}`);
      expect(line, name).toContain(`refuses more than ${limit},`);
      expect(line, name).toContain(`Cloudflare keeps that count for the ${period} it covers`);
      expect(line, name).toContain("the game's server keeps none");
    }
  });

  it("privacy: Your rights names every part of the account's data download", () => {
    const parts: Record<
      Exclude<keyof AccountData, "format" | "version" | "exportedAt" | "about">,
      string
    > = {
      account: "your name",
      passkeys: "passkeys",
      recoveryCodesLeft: "how many recovery codes you have left",
      signIns: "sign-ins",
      notifications: "the browsers you turned notifications on in",
      teams: "teams",
      settings: "settings",
      games: "your games, each with its links and without your opponent's name",
      daily: "the daily games you're in",
      rating: "your rating, when a moderator last reset it",
      ratingChanges: "each rated game's change to it",
      notices: "the moderators' notices",
      reportsSent: "the reports you've sent",
      tournaments: "the tournaments you played, with your place and points",
      tournamentsCreated: "the tournaments you created",
    };
    const rights = words(section("Your rights")[0]);
    for (const [part, named] of Object.entries(parts)) expect(rights, part).toContain(named);
  });

  it("privacy: a report's year and the moderators' records' three years are limits.ts's REPORT_KEEP_MS and MOD_LOG_MS", () => {
    expect(REPORT_KEEP_MS).toBe(365 * 24 * HOUR);
    expect(MOD_LOG_MS).toBe(3 * 365 * 24 * HOUR);
    const kept = bindingLine("DB");
    expect(kept).toContain("A report is kept until a moderator decides on it and for a year after");
    expect(kept).toContain(
      "These records are kept for three years, also after the account is deleted",
    );
    expect(words(section("In short")[0])).toContain(
      "A game a player reports is copied and kept until a moderator decides on the report, and for a year after.",
    );
  });

  it("privacy: a deleted team's year and its 100 are limits.ts's TOMBSTONE_MS and the protocol's DELETIONS_MAX", () => {
    expect(TOMBSTONE_MS).toBe(365 * 24 * HOUR);
    expect(bindingLine("DB")).toContain(
      `A team you delete is kept for a year as its id and when you deleted it, at most the ${DELETIONS_MAX} most recent,`,
    );
  });

  it("privacy: what deleting an account does to reports, and what a moderator's record holds, is the schema's", () => {
    const schema = readFileSync(
      `${import.meta.dirname}/../../server/migrations/0002_moderation.sql`,
      "utf8",
    );
    expect(schema).toContain("reporter_id TEXT REFERENCES accounts (id) ON DELETE SET NULL");
    expect(schema).toContain(
      "reported_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE",
    );
    expect(schema).toContain("reported_name TEXT NOT NULL");
    expect(schema).toContain("account_name TEXT NOT NULL");
    expect(schema).toContain("new_name TEXT");
    const kept = bindingLine("DB");
    expect(kept).toContain("their name as it was in the game");
    expect(kept).toContain(
      "Deleting your account erases the reports about you; the reports you sent are kept without your account, but their copies of the game still hold your name.",
    );
    expect(kept).toContain(
      "with the account's name at the time and any placeholder name it was given",
    );
  });

  it("privacy: the room's hour and 24 hours are room.ts's FINISHED_LIFE and WAITING_LIFE", () => {
    expect(FINISHED_LIFE).toBe(HOUR);
    expect(WAITING_LIFE).toBe(24 * HOUR);
    const rooms = bindingLine("ROOMS");
    expect(rooms).toContain("an hour after the game ends");
    expect(rooms).toContain("24 hours after it was made");
  });

  it("privacy: the room holds a watcher's address only while it is open, for limits.ts's limit", () => {
    const rooms = bindingLine("ROOMS");
    expect(rooms).toContain("The room stores nothing about who is watching");
    expect(rooms).toContain(
      `one address can't watch a game on more than ${WATCHERS_PER_ADDRESS} connections at once`,
    );
    expect(rooms).toContain("lets go of it when the connection closes");
  });

  it("privacy: the room keeps the times of a player's phrases, not the phrases, for limits.ts's limit", () => {
    const rooms = bindingLine("ROOMS");
    expect(rooms).toContain("the times of their last few quick phrases, but not which phrases");
    expect(rooms).toContain(
      "with the end of any mute a moderator had put on their quick phrases when they joined",
    );
    expect(rooms).toContain(
      `no one can say more than ${PHRASES_PER_WINDOW} in any ${PHRASE_WINDOW_MS / 1000} seconds`,
    );
  });

  it("privacy: a notification goes to limits.ts's PUSH_DEVICES browsers that last sent their subscriptions, and a send counts against SYNC_LIMIT", () => {
    const server = readFileSync(`${import.meta.dirname}/../../server/src/subscriptions.ts`, "utf8");
    expect(server).toContain("seen_at = excluded.seen_at");
    expect(server).toContain("ORDER BY p.seen_at DESC LIMIT ?3");
    expect(server).toContain(`"POST /api/push": { needs: "session", perAccount: true`);
    const kept = bindingLine("DB");
    expect(kept).toContain(
      "when it was last sent, as your account page sends it again on each visit",
    );
    expect(kept).toContain(
      `it goes to at most the ${PUSH_DEVICES} of your browsers that most recently sent their subscriptions`,
    );
  });
});

describe("privacy: the policy's error reports are the code's", () => {
  /** Each field of a report, and the words the policy's line describes it with. */
  const FIELDS: Record<string, string> = {
    kind: "error",
    message: "the error's message",
    stack: "where in the game's code it happened",
    build: "which version of the game",
    page: "which page",
  };

  const reports = () => bindingLine("observability");

  it("privacy: Workers Logs keeps no invocation logs, as the policy says", () => {
    const { observability } = WRANGLER_CONFIG as {
      observability?: { logs?: Record<string, unknown> };
    };
    expect(observability?.logs?.["invocation_logs"]).toBe(false);
    expect(reports()).toContain("the logs keep nothing else from your requests");
  });

  // The 10 a minute is checked with the other rate limits.
  it("privacy: the reports' 5 a visit is the code's", () => {
    expect(REPORTS_PER_VISIT).toBe(5);
    expect(reports()).toContain("at most 5 reports a visit");
  });

  it("privacy: the service worker reports its errors, and posts a moved subscription, as its row and the reports' line say", () => {
    const worker = readFileSync(`${SRC}/sw.ts`, "utf8");
    expect(worker).toContain("reportErrors(scope)");
    expect(worker).toContain("receivePush(scope)");
    const push = readFileSync(`${SRC}/push-worker.ts`, "utf8");
    expect(push).toMatch(/"pushsubscriptionchange"[^]*subscribePush\(/);
    const [row] = workerRows();
    expect(row && cell(row, 2)).toContain(
      `It sends only its own error reports, as under "Error reports", and, when your browser's push service moves your notifications to a new address, your browser's new push subscription with your sign-in`,
    );
    expect(reports()).toContain("or in the service worker");
    expect(reports()).toContain("the worker at most 5 each time the browser starts it");
  });

  it("privacy: what a report holds is what errorReport makes", () => {
    const line = reports();
    expect(line).toContain("a game's page as /g/ alone, without its id");
    expect(errorReport("error", new Error("e"), "/g/k7m2q9xr4t", "b").page).toBe("/g/");
    expect(line).toContain("a tournament's page as /t/ alone, without its id");
    expect(errorReport("error", new Error("e"), "/t/k7m2q9xr", "b").page).toBe("/t/");
    expect(line).toContain("a player's profile as /@/ alone, without the name");
    expect(errorReport("error", new Error("e"), "/@/mira", "b").page).toBe("/@/");
    const made = Object.keys(errorReport("error", new Error("e"), "/", "b"));
    expect(made).toHaveLength(5);
    expect(
      made
        .filter((field) => !(field in FIELDS) || !line.includes(FIELDS[field] ?? ""))
        .map((field) => `errorReport makes ${field}, which privacy.html doesn't describe.`),
    ).toEqual([]);
  });
});

describe("privacy: the policy's game counts are the code's", () => {
  /** Each field of a count, and the words the policy's line describes it with. */
  const FIELDS: Record<string, string[]> = {
    event: ["When a game starts and when it ends"],
    mode: ["against the computer, at one screen, or online"],
    level: ["the computer's level"],
    ending: ["how the game ended", "left unfinished"],
    turns: ["on which turn"],
    winner: ["whether you or the computer won"],
    language: ["your browser's first language"],
  };

  it("privacy: what a count holds is what the server writes", () => {
    const line = bindingLine("GAMES");
    const written = Object.keys({ ...startedCount("computer", "easy"), language: "en" });
    expect(written.sort()).toEqual(Object.keys(FIELDS).sort());
    expect(BLOBS.filter((blob) => !(blob in FIELDS))).toEqual([]);
    expect(
      written
        .filter((field) => !(FIELDS[field] ?? [""]).every((phrase) => line.includes(phrase)))
        .map((field) => `the server counts ${field}, which privacy.html doesn't describe.`),
    ).toEqual([]);
  });

  it("privacy: a lesson's count is described, and holds the same fields as a game's", () => {
    const line = bindingLine("GAMES");
    const game = Object.keys(startedCount("computer", "easy")).sort();
    expect(Object.keys(lessonStarted("focus")).sort()).toEqual(game);
    expect(Object.keys(lessonEnded("focus", 2, false)).sort()).toEqual(game);
    for (const phrase of [
      "Lessons are counted the same way",
      "when you start one and when you finish or leave it",
      "which lesson it was",
      "whether you finished it",
      "how many of its steps you had done",
    ]) {
      expect(line).toContain(phrase);
    }
    expect(words(section("In short")[0])).toContain(
      "The server counts games and lessons and how they end",
    );
  });

  it("privacy: GPC and DNT stop the counts, as the policy says", () => {
    expect(languageFor(new Headers({ "Sec-GPC": "1" }))).toBeNull();
    expect(languageFor(new Headers({ DNT: "1" }))).toBeNull();
    expect(
      section("Game counts").some((element) =>
        words(element).includes(
          "Global Privacy Control or Do Not Track, the server counts none of your games, online or not, and none of your lessons",
        ),
      ),
    ).toBe(true);
    expect(words(section("What Spirecrown doesn't do")[0])).toContain(
      "it doesn't count your games or your lessons at all",
    );
    for (const element of section("What Spirecrown doesn't do")) {
      expect(words(element)).not.toContain("treats your visit the same");
    }
  });

  it("privacy: the room keeps each seat's language, as the policy says", () => {
    const { room } = openRoom();
    join(room);
    expect(room.record.seats.north).toHaveProperty("language");
    expect(bindingLine("ROOMS")).toContain("each player's browser language");
  });
});
