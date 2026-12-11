import { readFileSync } from "node:fs";

const MARKER = "<!-- showcase -->";

/** index.html with its picture of the board, from src/showcase.html, in place of the marker. */
export function withShowcase(html: string): string {
  if (!html.includes(MARKER)) throw new Error(`index.html has no ${MARKER} marker`);
  const showcase = readFileSync(new URL("../src/showcase.html", import.meta.url), "utf8");
  return html.replace(MARKER, () => showcase.trim());
}
