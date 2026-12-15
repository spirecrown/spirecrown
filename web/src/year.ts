// The dates the pages write: the footer's year, and a day as "10 December 2026".

/** Return the year of `now` in UTC, for the footer's copyright line. */
export function copyrightYear(now: Date): string {
  return String(now.getUTCFullYear());
}

/** Write this year into every `[data-year]` of the page. */
export function writeYears(doc: Document): void {
  for (const element of doc.querySelectorAll("[data-year]")) {
    element.textContent = copyrightYear(new Date());
  }
}

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** "10 December 2026". */
export function day(at: number): string {
  return DAY.format(new Date(at));
}
