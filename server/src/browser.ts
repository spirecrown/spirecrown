// The browser a request came from, in the few words a report of a page's error keeps.

/** In the order they are looked for: Edge's user agent names Chrome and Safari too, and so on. */
const BROWSERS: [RegExp, string][] = [
  [/Edg\/(\d+)/, "Edge"],
  [/OPR\/(\d+)/, "Opera"],
  [/SamsungBrowser\/(\d+)/, "Samsung Internet"],
  [/(?:Firefox|FxiOS)\/(\d+)/, "Firefox"],
  [/(?:Chrome|CriOS)\/(\d+)/, "Chrome"],
  [/Version\/(\d+).*Safari\//, "Safari"],
];

/** In the order they are looked for: Android's and ChromeOS's user agents name Linux too. */
const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPad/, "iOS"],
  [/Android/, "Android"],
  [/CrOS/, "ChromeOS"],
  [/Windows/, "Windows"],
  [/Macintosh/, "macOS"],
  [/Linux/, "Linux"],
];

/**
 * The browser's name, major version, and system, which is all the browsers' own reduced user
 * agent gives every site.
 */
export function browserOf(userAgent: string | null): string {
  const agent = userAgent ?? "";
  let name = "Other";
  for (const [pattern, browser] of BROWSERS) {
    const version = pattern.exec(agent)?.[1];
    if (version !== undefined) {
      name = `${browser} ${version}`;
      break;
    }
  }
  const system = SYSTEMS.find(([pattern]) => pattern.test(agent))?.[1];
  return system === undefined ? name : `${name} on ${system}`;
}
