// Deadlines as the device tells the time. It imports nothing, so the service worker and My games
// can both load it.

/** The calendar day `at` falls on, in the zone. */
function dayOf(at: number, zone: string | undefined): string {
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    ...(zone && { timeZone: zone }),
  }).format(at);
}

/**
 * The deadline as the device writes the time: "14:32" on the same local day as `now`, otherwise
 * with the weekday, "Fri 14:32". A daily deadline is at most three days off, so the weekday is
 * never ambiguous. `zone` exists for the tests.
 */
export function byClock(at: number, now = Date.now(), zone?: string): string {
  const today = dayOf(at, zone) === dayOf(now, zone);
  return new Intl.DateTimeFormat(undefined, {
    ...(!today && { weekday: "short" }),
    hour: "numeric",
    minute: "2-digit",
    ...(zone && { timeZone: zone }),
  }).format(at);
}
