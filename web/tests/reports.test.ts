// reports.ts on a page of its own: each test opens a fresh jsdom window, so the listeners one
// test adds never hear another's errors.
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROTOCOL_VERSION } from "@spirecrown/protocol";
import type { ErrorReport } from "@spirecrown/protocol";
import { reportErrors } from "../src/reports";

const ORIGIN = "http://localhost:3000";

/** The play page of an online game, with its room in the address, and its reports so far. */
function openPage() {
  const { window } = new JSDOM("<!doctype html><body></body>", {
    url: `${ORIGIN}/play.html?room=k7m2q9xr4t`,
  });
  const send = vi.fn<(report: ErrorReport) => void>();
  reportErrors(window as unknown as Window, send);
  const throwError = (init: ErrorEventInit) =>
    window.dispatchEvent(new window.ErrorEvent("error", init));
  // jsdom has no PromiseRejectionEvent.
  const reject = (reason: unknown) =>
    window.dispatchEvent(Object.assign(new window.Event("unhandledrejection"), { reason }));
  return { window, send, throwError, reject };
}

/** An error thrown by the page's own script, or by the script at `file`. */
function thrown(message: string, file = `${ORIGIN}/assets/play-1a.js`): Error {
  const error = new Error(message);
  error.stack = `Error: ${message}\n    at strike (${file}:1:40)`;
  return error;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("reports: what the page sends", () => {
  it("reports: an uncaught error is sent with the page's path and the build, and no query", () => {
    const { send, throwError } = openPage();
    throwError({ error: thrown("boom"), message: "Uncaught Error: boom" });
    expect(send).toHaveBeenCalledOnce();
    const [report] = send.mock.calls[0] ?? [];
    expect(report).toMatchObject({
      kind: "error",
      message: "Error: boom",
      page: "/play.html",
      build: __BUILD__,
    });
    expect(JSON.stringify(report)).not.toContain("room=");
  });

  it("reports: an unhandled rejection is sent as a rejection", () => {
    const { send, reject } = openPage();
    reject(thrown("late"));
    reject("plain");
    expect(send.mock.calls.map(([report]) => [report.kind, report.message])).toEqual([
      ["rejection", "Error: late"],
      ["rejection", "plain"],
    ]);
  });

  it("reports: an error whose stack isn't a string is sent with where it was thrown", () => {
    const { send, throwError } = openPage();
    const error = new Error("odd");
    Object.defineProperty(error, "stack", { value: 42 });
    throwError({ error, filename: `${ORIGIN}/assets/play-1a.js`, lineno: 1, colno: 40 });
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      message: "Error: odd",
      stack: `at ${ORIGIN}/assets/play-1a.js:1:40`,
    });
  });

  it("reports: the same error twice is sent once", () => {
    const { send, throwError } = openPage();
    const init = { error: thrown("again"), message: "Uncaught Error: again" };
    throwError(init);
    throwError(init);
    expect(send).toHaveBeenCalledOnce();
  });

  it("reports: after 5 reports a visit, no more are sent", () => {
    const { send, throwError } = openPage();
    for (let count = 1; count <= 7; count++) throwError({ error: thrown(`fault ${count}`) });
    expect(send.mock.calls.map(([report]) => report.message)).toEqual(
      [1, 2, 3, 4, 5].map((count) => `Error: fault ${count}`),
    );
  });

  it("reports: errors from other origins and extensions are not sent", () => {
    const { send, throwError, reject } = openPage();
    throwError({ error: thrown("extension", "chrome-extension://abc/content.js") });
    reject(thrown("extension", "moz-extension://abc/content.js"));
    throwError({ error: new Error("their bug"), filename: "https://other.test/x.js", lineno: 1 });
    throwError({ error: null, message: "Script error." });
    expect(send).not.toHaveBeenCalled();
    // A frame with no URL, such as an eval's, is the page's own.
    const evaluated = new Error("evaluated");
    evaluated.stack = "Error: evaluated\n    at eval (<anonymous>:1:1)";
    throwError({ error: evaluated, filename: "" });
    expect(send).toHaveBeenCalledOnce();
  });

  it("reports: a fault in the engine's WebAssembly is the page's own, and is sent", () => {
    const { send, throwError } = openPage();
    // A Rust panic, as Chrome writes its stack: the first frame is the module's, not a file's.
    const panic = new WebAssembly.RuntimeError("unreachable");
    panic.stack = [
      "RuntimeError: unreachable",
      "    at spirecrown_wasm.wasm.__rust_start_panic (wasm://wasm/0a1b2c3d:wasm-function[812]:0x4f2e1)",
      `    at choose (${ORIGIN}/assets/play-1a.js:1:40)`,
    ].join("\n");
    throwError({ error: panic, filename: `${ORIGIN}/assets/play-1a.js` });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: "RuntimeError: unreachable" }),
    );
  });

  it("reports: an error with no stack is sent with where it was thrown", () => {
    const { send, throwError } = openPage();
    throwError({
      error: null,
      message: "Uncaught RangeError: deep",
      filename: `${ORIGIN}/assets/opponent-worker-2b.js`,
      lineno: 1,
      colno: 99,
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: "Uncaught RangeError: deep",
        stack: `at ${ORIGIN}/assets/opponent-worker-2b.js:1:99`,
      }),
    );
  });

  // A report goes to the API at the protocol's version, which the server checks.
  it("reports: a report is posted to the versioned /api/errors, and one that can't be sent throws nothing", async () => {
    // Not a vi.fn, which would handle the rejection itself to record it.
    const calls: Parameters<typeof fetch>[] = [];
    vi.stubGlobal("fetch", (...args: Parameters<typeof fetch>) => {
      calls.push(args);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    const { window } = new JSDOM("", { url: `${ORIGIN}/` });
    vi.stubGlobal("location", window.location);
    reportErrors(window as unknown as Window);
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);

    window.dispatchEvent(new window.ErrorEvent("error", { error: thrown("offline") }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(calls.map(([address, init]) => [String(address), init])).toEqual([
      [
        `${ORIGIN}/api/errors?v=${PROTOCOL_VERSION}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: expect.stringContaining('"message":"Error: offline"'),
          keepalive: true,
        },
      ],
    ]);
  });
});
