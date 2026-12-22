// The footer's year. A day as "10 December 2026" is protocol's `day`.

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
