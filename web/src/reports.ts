// Sends the page's uncaught errors and unhandled rejections to the game's own server, at
// `POST /api/errors`, so that a fault is seen and fixed; `web/privacy.html` describes the reports.
import { errorReport, REPORTS_PER_VISIT, stackOf, URL_START } from "@spirecrown/protocol/report";
import type { ErrorReport, ReportKind } from "@spirecrown/protocol/report";
import { apiAddress } from "./address";

const FRAME_URL = new RegExp(String.raw`${URL_START}[^\s)]+`, "i");

/** The first URL in the frames of the error's stack, after the line naming it, or "" for none. */
function firstFrameUrl(thrown: unknown): string {
  if (!(thrown instanceof Error)) return "";
  const stack = stackOf(thrown);
  const named = String(thrown);
  const frames = stack.startsWith(named) ? stack.slice(named.length) : stack;
  return FRAME_URL.exec(frames)?.[0] ?? "";
}

function post(report: ErrorReport): void {
  fetch(apiAddress("/api/errors"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(report),
    keepalive: true,
  }).catch(() => {
    // A report that can't be sent is dropped: it must not become an error itself.
  });
}

/** Sends this page's uncaught errors and unhandled rejections to the server: each once, at most 5 a visit. */
export function reportErrors(target: Window, send: (report: ErrorReport) => void = post): void {
  const sent = new Set<string>();
  const { origin } = target.location;
  // Another site's script or a browser extension: its errors aren't the game's. The engine's
  // WebAssembly is the page's own, though Chrome names its frames `wasm://wasm/…`.
  const elsewhere = (url: string) =>
    url !== "" && !url.startsWith(`${origin}/`) && !url.startsWith("wasm://");

  const report = (kind: ReportKind, thrown: unknown, file = "", at = "") => {
    if (elsewhere(file) || elsewhere(firstFrameUrl(thrown))) return;
    const made = errorReport(kind, thrown, target.location.pathname, __BUILD__, at);
    const key = `${made.message}\n${made.stack}`;
    if (sent.has(key) || sent.size >= REPORTS_PER_VISIT) return;
    sent.add(key);
    send(made);
  };

  target.addEventListener("error", (event) => {
    // A muted error from another origin's script, which says nothing more.
    if (event.error == null && event.message === "Script error.") return;
    const at = event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : "";
    report("error", event.error ?? event.message, event.filename, at);
  });
  target.addEventListener("unhandledrejection", (event) => {
    report("rejection", event.reason);
  });
}
