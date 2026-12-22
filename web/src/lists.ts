/**
 * A list as it is written in English, "a knight, a scout, and a cleric", with the words between
 * the items put in. The items can be nodes, such as links. Written out rather than made by
 * Intl.ListFormat, whose first use took tens of milliseconds on a phone.
 */
export function listParts<T>(items: readonly T[]): (T | string)[] {
  const last = items.length - 1;
  return items.flatMap((item, index) => {
    if (index === 0) return [item];
    return [index < last ? ", " : last > 1 ? ", and " : " and ", item];
  });
}

/** A list of words written as one: "a knight, a scout, and a cleric". */
export function listOf(items: readonly string[]): string {
  return listParts(items).join("");
}
