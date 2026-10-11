/** Return the year of `now` in UTC, for the footer's copyright line. */
export function copyrightYear(now: Date): string {
  return String(now.getUTCFullYear());
}
