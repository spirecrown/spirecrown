import { afterEach, describe, expect, it, vi } from "vitest";
import { BLOBS, countIn, DATASET, languageFor } from "../src/counts";
import type { CountRow } from "../src/counts";
import { WRANGLER_CONFIG } from "../wrangler-config";
import { recorder } from "./helpers";

const ROW: CountRow = {
  event: "game-ended",
  mode: "computer",
  level: "easy",
  ending: "units",
  winner: "player",
  turns: 12,
  language: "es",
};

const languageOf = (headers: Record<string, string>) => languageFor(new Headers(headers));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("counts: what the server writes", () => {
  it("counts: languageFor keeps the first language, reduced", () => {
    const cases: [string, string][] = [
      ["pt-BR,pt;q=0.9,en;q=0.8", "pt-BR"],
      ["en-us", "en-US"],
      ["zh-hant-tw,zh;q=0.9", "zh-Hant-TW"],
      ["es-419", "es-419"],
      ["de-DE-u-co-phonebk", "de-DE"],
      ["en-US-x-twain", "en-US"],
      ["fr;q=0.8", "fr"],
      ["*", "und"],
      ["", "und"],
      ["i-klingon", "und"],
      ["12-34", "und"],
    ];
    for (const [header, language] of cases) {
      expect(languageOf({ "Accept-Language": header }), header).toBe(language);
    }
    expect(languageOf({})).toBe("und");
  });

  it("counts: languageFor is null for a browser that sends GPC or DNT", () => {
    expect(languageOf({ "Sec-GPC": "1", "Accept-Language": "es" })).toBeNull();
    expect(languageOf({ DNT: "1", "Accept-Language": "es" })).toBeNull();
    expect(languageOf({ "Sec-GPC": "0", "Accept-Language": "es" })).toBe("es");
  });

  it("counts: countIn writes the event as the index, the blobs in BLOBS's order, and the turns", () => {
    const printed = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const games = recorder();
    countIn({ GAMES: games, LOG_COUNTS: "0" }, ROW);
    expect(games.points).toEqual([
      {
        indexes: ["game-ended"],
        blobs: ["computer", "easy", "units", "player", "es"],
        doubles: [12],
      },
    ]);
    expect(printed).not.toHaveBeenCalled();
  });

  it("counts: with LOG_COUNTS on, countIn prints the count as one line of JSON", () => {
    const printed = vi.spyOn(console, "log").mockImplementation(() => undefined);
    countIn({ GAMES: recorder(), LOG_COUNTS: "1" }, ROW);
    expect(printed).toHaveBeenCalledExactlyOnceWith(`count ${JSON.stringify(ROW)}`);
  });

  it("counts: the summary's dataset is the one wrangler.jsonc binds as GAMES", () => {
    const { analytics_engine_datasets: datasets } = WRANGLER_CONFIG as {
      analytics_engine_datasets: { binding: string; dataset: string }[];
    };
    expect(datasets.find(({ binding }) => binding === "GAMES")?.dataset).toBe(DATASET);
    expect(BLOBS).toHaveLength(5);
  });
});
