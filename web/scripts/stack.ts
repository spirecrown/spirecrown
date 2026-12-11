// Reads an error report as Workers Logs shows it and prints its stack with each frame of a built
// file mapped back to the source, through the maps `pnpm build` keeps in dist-maps/:
//
//   pnpm --filter @spirecrown/web stack < report.json
import { existsSync, readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import { posix } from "node:path";
import { URL_START } from "@spirecrown/protocol/report";
import type { ErrorReport } from "@spirecrown/protocol/report";
import { MAPS } from "./source-maps.ts";

/** A built file's address in a frame: its origin, if any, and its path, line, and column. */
const FRAME = new RegExp(
  String.raw`(?:${URL_START}[^/\s]+)?\/(assets\/[\w.-]+\.js):(\d+):(\d+)`,
  "gi",
);

/** The report's message and stack, with each frame of a built file at its place in the source. */
export function mapStack(report: Pick<ErrorReport, "message" | "stack" | "build">, maps = MAPS) {
  const built = readFileSync(`${maps}/build.txt`, "utf8").trim();
  if (built !== report.build) {
    throw new Error(
      `These maps are from build ${built}; the report is from build ${report.build}. Build that commit first.`,
    );
  }
  const loaded = new Map<string, SourceMap | null>();
  const mapOf = (file: string) => {
    if (!loaded.has(file)) {
      const path = `${maps}/${file}.map`;
      loaded.set(
        file,
        existsSync(path) ? new SourceMap(JSON.parse(readFileSync(path, "utf8"))) : null,
      );
    }
    return loaded.get(file) ?? null;
  };
  const stack = report.stack.replace(FRAME, (frame, file: string, line: string, column: string) => {
    const origin = mapOf(file)?.findOrigin(Number(line), Number(column));
    if (!origin || !("fileName" in origin)) return frame;
    // The map names its sources from the built file's folder in dist/; this names them from web/.
    const source = posix.normalize(posix.join("dist", posix.dirname(file), origin.fileName));
    const name = origin.name ? ` (${origin.name})` : "";
    return `${source}:${origin.lineNumber}:${origin.columnNumber}${name}`;
  });
  // Chrome's stacks start with the message; Firefox's and Safari's don't.
  return stack.startsWith(report.message) ? stack : `${report.message}\n${stack}`;
}

// Node 24.2 added import.meta.main; package.json asks for it.
if (import.meta.main) {
  try {
    console.log(mapStack(JSON.parse(readFileSync(0, "utf8"))));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
