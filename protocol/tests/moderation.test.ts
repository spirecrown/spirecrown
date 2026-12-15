import { describe, expect, it } from "vitest";
import { parseAction, parseReport, REPORT_REASONS } from "../src/index";
import { TOKEN } from "./helpers";

const ROOM = "k7m2q9xr4t";
const ACCOUNT = "01jf8zq3k7m2q9xr4t6v8w0yab";

function report(change: object = {}): string {
  return JSON.stringify({ room: ROOM, token: TOKEN, reason: "cheating", note: "", ...change });
}

function action(change: object = {}): string {
  return JSON.stringify({
    account: ACCOUNT,
    action: "dismiss",
    reason: "Nothing broke a rule.",
    ...change,
  });
}

describe("moderation bodies", () => {
  it("report bodies: a reason from the list, a note up to 500 characters, and a note for other", () => {
    for (const reason of REPORT_REASONS.filter((each) => each !== "other")) {
      expect(parseReport(report({ reason })), reason).toEqual({
        room: ROOM,
        token: TOKEN,
        reason,
        note: "",
      });
    }
    expect(
      parseReport(report({ reason: "other", note: "They spammed the same phrase." })),
    ).not.toBeNull();
    expect(parseReport(report({ reason: "other" }))).toBeNull();
    expect(parseReport(report({ reason: "other", note: "  " }))).toBeNull();
    expect(parseReport(report({ note: "x".repeat(500) }))).not.toBeNull();
    expect(parseReport(report({ note: "x".repeat(501) }))).toBeNull();
    expect(parseReport(report({ reason: "boosting" }))).toBeNull();
    expect(parseReport(report({ room: "K7M2Q9XR4T" }))).toBeNull();
    expect(parseReport(report({ extra: true }))).toBeNull();
  });

  it("action bodies: rename, mute, and close need a rule; mute needs 1, 7, or 30 days; the others take neither", () => {
    expect(parseAction(action({ action: "mute", term: "fair-play", days: 7 }))).toEqual({
      account: ACCOUNT,
      action: "mute",
      term: "fair-play",
      reason: "Nothing broke a rule.",
      days: 7,
    });
    for (const each of ["rename", "close"]) {
      expect(parseAction(action({ action: each, term: "conduct" })), each).not.toBeNull();
    }
    for (const each of ["unmute", "reopen", "dismiss"]) {
      expect(parseAction(action({ action: each })), each).not.toBeNull();
    }
    expect(parseAction(action({ action: "mute", term: "fair-play", days: 3 }))).toBeNull();
    expect(parseAction(action({ action: "mute", term: "fair-play" }))).toBeNull();
    expect(parseAction(action({ action: "close" }))).toBeNull();
    expect(parseAction(action({ term: "conduct" }))).toBeNull();
    expect(parseAction(action({ action: "unmute", days: 7 }))).toBeNull();
    expect(parseAction(action({ reason: "" }))).toBeNull();
    expect(parseAction(action({ reason: "   " }))).toBeNull();
    expect(parseAction(action({ reason: "x".repeat(501) }))).toBeNull();
    expect(parseAction(action({ action: "ban" }))).toBeNull();
    expect(parseAction(action({ account: "keltz" }))).toBeNull();
  });
});
