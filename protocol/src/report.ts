// The error report a page sends to `POST /api/errors`. It imports nothing, so that a page can
// load it without the engine.

export type ReportKind = "error" | "rejection";

/**
 * What a page sends to `POST /api/errors`. `web/privacy.html` says what a report holds; change
 * the two together.
 */
export interface ErrorReport {
  kind: ReportKind;
  message: string;
  stack: string;
  build: string;
  page: string;
}

/** The longest each field may be, in characters. */
export const REPORT_LIMITS = { message: 500, stack: 4000, build: 40, page: 100 } as const;

/** A page sends at most this many reports a visit. */
export const REPORTS_PER_VISIT = 5;

/** The longest report even if every character were escaped as `\uXXXX`. */
export const REPORT_BYTES = 32 * 1024;

/** The start of a URL in a message or a stack: its scheme and the `//` after it. */
export const URL_START = String.raw`[a-z][\w+.-]*:\/\/`;

/**
 * A URL's query or fragment, up to the next whitespace, since a query can hold `)` and quotes. The
 * line and column a stack frame gives after it, and the `)` or quote that closes the URL, are kept.
 */
const QUERY = new RegExp(
  String.raw`(${URL_START}[^\s?#)"'\`]*)[?#]\S*?((?::\d+){0,2}[)"'\`]*)(?=\s|$)`,
  "gi",
);

/** A control character other than a newline or a tab, which a terminal printing the text would act on. */
const CONTROL = /[^\P{Cc}\n\t]/gu;

/**
 * A game's page, `/g/<id>`, a player's profile, `/@/<name>`, or a tournament's page, `/t/<id>`, as
 * a path or in a URL, such as a stack frame of a game page's own inline script; the line and column
 * after it are kept.
 */
const NAMED_PAGE = new RegExp(
  String.raw`(${URL_START}[^/\s]+|(?<![^\s("'\`]))\/(g|@|t)\/[^/?#\s:)"'\`]+`,
  "gi",
);

/** Cuts the query and the fragment from every URL in the text: they can hold a game's room or a team. */
export function withoutQueries(text: string): string {
  return text.replace(QUERY, "$1$2");
}

/**
 * Cuts the id from every game's and tournament's page and the name from every profile in the text,
 * leaving `/g/`, `/t/`, or `/@/`: an id is the page's link, and the name is the player's.
 */
export function withoutPageIds(text: string): string {
  return text.replace(NAMED_PAGE, "$1/$2/");
}

/** The text as a report keeps it: without control characters, queries, games' ids, and names. */
export function scrubbed(text: string): string {
  return withoutPageIds(withoutQueries(text.replace(CONTROL, "")));
}

/** The error's stack, or "" for none: it is a string in every browser, but anything can be assigned to it. */
export function stackOf(error: Error): string {
  return typeof error.stack === "string" ? error.stack : "";
}

/**
 * The report of what was thrown, cut to the limits, and scrubbed, its page too. It is cut first, so that a huge
 * message costs no more than one at the limit: a URL cut in half still loses its query. `at` is
 * where it was thrown (`file:line:column`) when it has no stack.
 */
export function errorReport(
  kind: ReportKind,
  thrown: unknown,
  page: string,
  build: string,
  at = "",
): ErrorReport {
  let message: string;
  let stack = "";
  if (thrown instanceof Error) {
    message = `${thrown.name}: ${thrown.message}`;
    stack = stackOf(thrown);
  } else if (typeof thrown === "string" && thrown !== "") {
    message = thrown;
  } else {
    // Only the type, so that an object's contents are never sent; an empty string says "String".
    message = `Not an Error: ${Object.prototype.toString.call(thrown)}`;
  }
  if (stack === "" && at !== "") stack = `at ${at}`;
  return {
    kind,
    message: scrubbed(message.slice(0, REPORT_LIMITS.message)),
    stack: scrubbed(stack.slice(0, REPORT_LIMITS.stack)),
    build: build.slice(0, REPORT_LIMITS.build),
    page: scrubbed(page.slice(0, REPORT_LIMITS.page)),
  };
}
