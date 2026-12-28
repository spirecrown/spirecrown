import { describe, expect, it } from "vitest";
import {
  errorReport,
  REPORT_BYTES,
  REPORT_LIMITS,
  scrubbed,
  withoutPageIds,
  withoutQueries,
} from "../src/report";

describe("the error report", () => {
  // Errors-report plan: the example ends `#team=abc:3:9` and expected `play.html`, but the same
  // plan keeps a stack frame's `:1:40` after `?v=2`. A trailing line and column is kept in both.
  it("report: withoutQueries cuts the query and the fragment from every URL, and keeps the rest", () => {
    expect(
      withoutQueries(
        "at https://spirecrown.com/play.html?room=k7m2q9xr4t#team=abc:3:9 and http://x.test/a?b (y)",
      ),
    ).toBe("at https://spirecrown.com/play.html:3:9 and http://x.test/a (y)");
    expect(withoutQueries('fetch("https://x.test/a#b") failed')).toBe(
      'fetch("https://x.test/a") failed',
    );
    expect(withoutQueries("x is undefined? Try again #3")).toBe("x is undefined? Try again #3");
    expect(withoutQueries("at https://spirecrown.com/assets/play-1a.js:1:40")).toBe(
      "at https://spirecrown.com/assets/play-1a.js:1:40",
    );
  });

  it("report: withoutQueries cuts a query or fragment holding `)` or quotes up to the next space", () => {
    expect(withoutQueries("https://x.test/y?a=(b)&room=secret tail")).toBe("https://x.test/y tail");
    expect(withoutQueries("https://x.test/y?name='a'&room=secret")).toBe("https://x.test/y");
    expect(withoutQueries("at https://x.test/y#t=a)b&n=Bob's&room=secret:3:9)")).toBe(
      "at https://x.test/y:3:9)",
    );
  });

  // A game's page is its link, so a report from it must not keep its id: not in the page, and
  // not in a frame of the page's inline script, which names the page's own address.
  it("report: withoutPageIds cuts the id from a game's page, as a path or in a URL", () => {
    expect(withoutPageIds("/g/k7m2q9xr4t")).toBe("/g/");
    expect(withoutPageIds("at https://spirecrown.com/g/k7m2q9xr4t:3:9\nat /g/x")).toBe(
      "at https://spirecrown.com/g/:3:9\nat /g/",
    );
    expect(withoutPageIds("(https://x.test/g/abc) and https://x.test/assets/g/a.js")).toBe(
      "(https://x.test/g/) and https://x.test/assets/g/a.js",
    );
    expect(withoutPageIds("/games and /play")).toBe("/games and /play");
  });

  // A profile's address is the player's name, which a report must not tie to a browser.
  it("report: withoutPageIds cuts the name from a profile, as a path or in a URL", () => {
    expect(withoutPageIds("/@/Mira_7")).toBe("/@/");
    expect(withoutPageIds("at https://spirecrown.com/@/mira:3:9 (/@/keltz)")).toBe(
      "at https://spirecrown.com/@/:3:9 (/@/)",
    );
    expect(withoutPageIds("a@/b and https://x.test/assets/@/a.js")).toBe(
      "a@/b and https://x.test/assets/@/a.js",
    );
  });

  // A tournament's address is its link, which a report must not keep, as a game's isn't kept.
  it("report: withoutPageIds cuts the id from a tournament's page, as a path or in a URL", () => {
    expect(withoutPageIds("/t/k7m2q9xr")).toBe("/t/");
    expect(withoutPageIds("at https://spirecrown.com/t/k7m2q9xr:3:9 (/t/abcdefgh)")).toBe(
      "at https://spirecrown.com/t/:3:9 (/t/)",
    );
    expect(withoutPageIds("https://x.test/assets/t/a.js and /tournaments")).toBe(
      "https://x.test/assets/t/a.js and /tournaments",
    );
  });

  it("report: errorReport from a game's page keeps the page without its id", () => {
    const error = new Error("e");
    error.stack = "Error: e\n    at https://spirecrown.com/g/k7m2q9xr4t?x=1:12:5";
    expect(errorReport("error", error, "/g/k7m2q9xr4t", "b")).toMatchObject({
      stack: "Error: e\n    at https://spirecrown.com/g/:12:5",
      page: "/g/",
    });
  });

  it("report: errorReport from a profile keeps the page without the name", () => {
    expect(errorReport("error", new Error("e"), "/@/mira", "b").page).toBe("/@/");
  });

  it("report: scrubbed drops control characters but newlines and tabs, then cuts queries", () => {
    expect(scrubbed("a\u001b[2J\u001b]0;title\u0007b\u009b\n\tc")).toBe("a[2J]0;titleb\n\tc");
    expect(scrubbed("https://x.test/y?room=se\u0000cret\rtail")).toBe("https://x.test/y");
  });

  it("report: errorReport of an Error has its name and message, and its stack without queries", () => {
    const error = new TypeError("x is undefined");
    error.stack =
      "TypeError: x is undefined\n    at f (https://spirecrown.com/assets/play-1a.js?v=2:1:40)";
    expect(errorReport("error", error, "/play.html", "0123456789ab")).toEqual({
      kind: "error",
      message: "TypeError: x is undefined",
      stack: "TypeError: x is undefined\n    at f (https://spirecrown.com/assets/play-1a.js:1:40)",
      build: "0123456789ab",
      page: "/play.html",
    });
  });

  it("report: errorReport of a string is the string; of anything else, only its type", () => {
    expect(errorReport("rejection", "lost", "/", "b")).toMatchObject({
      message: "lost",
      stack: "",
    });
    expect(errorReport("rejection", { seat: "token" }, "/", "b").message).toBe(
      "Not an Error: [object Object]",
    );
    expect(errorReport("rejection", undefined, "/", "b").message).toBe(
      "Not an Error: [object Undefined]",
    );
  });

  it("report: errorReport of an empty string, or of an Error whose stack isn't a string, still makes a report", () => {
    expect(errorReport("rejection", "", "/", "b").message).toBe("Not an Error: [object String]");
    const error = new Error("e");
    Object.defineProperty(error, "stack", { value: 42 });
    expect(errorReport("error", error, "/", "b", "https://x.test/a.js:1:2")).toMatchObject({
      message: "Error: e",
      stack: "at https://x.test/a.js:1:2",
    });
  });

  it("report: errorReport uses where it was thrown when there is no stack", () => {
    const at = "https://spirecrown.com/assets/opponent-worker-2b.js:1:99";
    expect(errorReport("error", "boom", "/", "b", at).stack).toBe(`at ${at}`);
  });

  it("report: errorReport cuts each field to its limit", () => {
    const error = new Error("x".repeat(600));
    error.stack = "y".repeat(5000);
    const report = errorReport("error", error, `/${"p".repeat(149)}`, "b".repeat(60));
    expect(
      [report.message, report.stack, report.page, report.build].map((each) => each.length),
    ).toEqual([500, 4000, 100, 40]);
  });

  it("report: errorReport of a huge message is cut before its URLs are looked for", () => {
    // Looking for URLs in 100,000 letters with none takes seconds; in the 500 kept, no time.
    const start = performance.now();
    const report = errorReport("rejection", "a".repeat(100_000), "/", "b");
    expect(performance.now() - start).toBeLessThan(1000);
    expect(report.message).toBe("a".repeat(REPORT_LIMITS.message));
    expect(
      errorReport("rejection", `${"a".repeat(480)} https://x.test/a?room=k7m2q9`, "/", "b").message,
    ).toBe(`${"a".repeat(480)} https://x.test/a`);
  });

  it("report: the longest report fits REPORT_BYTES even with every character escaped", () => {
    const longest = (length: number) => "\u0001".repeat(length);
    const report = {
      kind: "rejection",
      message: longest(REPORT_LIMITS.message),
      stack: longest(REPORT_LIMITS.stack),
      build: longest(REPORT_LIMITS.build),
      page: longest(REPORT_LIMITS.page),
    };
    const bytes = new TextEncoder().encode(JSON.stringify(report)).byteLength;
    expect(bytes).toBeGreaterThan(6 * 4640);
    expect(bytes).toBeLessThanOrEqual(REPORT_BYTES);
  });

  it("report: a report has exactly kind, message, stack, build, and page", () => {
    // web/privacy.html describes these fields, and web/tests/privacy.test.ts holds it to them.
    expect(Object.keys(errorReport("error", new Error("e"), "/", "b")).sort()).toEqual([
      "build",
      "kind",
      "message",
      "page",
      "stack",
    ]);
  });
});
