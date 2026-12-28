// What the server writes to Workers Logs: the reports pages send of their errors, and its own.
// Each is one object, whose fields Workers Logs indexes.
import { errorReport } from "@spirecrown/protocol/report";
import type { ErrorReport } from "@spirecrown/protocol/report";

export type Where = "worker" | "room" | "lobby" | "push" | "tournament";

/** One line in Workers Logs for a page's error report, with the browser it came from. */
export function logReport(report: ErrorReport, browser: string): void {
  console.error({ event: "page-error", ...report, browser });
}

/** One line in Workers Logs, its fields indexed, for each error the server didn't expect. */
export function logError(where: Where, error: unknown): void {
  const { message, stack } = errorReport("error", error, "", "");
  console.error({ event: "server-error", where, message, stack });
}

/** Runs `run`, and logs what it throws before throwing it again. */
export async function logging<T>(where: Where, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    logError(where, error);
    throw error;
  }
}
