import { readdirSync, readFileSync } from "node:fs";
import { TERM_NAMES } from "@spirecrown/protocol/moderation-views";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { withoutIndents, withPartials } from "../scripts/partials";
import { writeYears } from "../src/year";
import { builtHtml, builtPage, CONTACT, links, PAGES, words } from "./dom-helpers";

const WEB = `${import.meta.dirname}/..`;

const read = (path: string) => readFileSync(`${WEB}/${path}`, "utf8");

interface Legal {
  file: string;
  title: string;
  description: string;
  canonical: string;
  h1: string;
}

const PRIVACY: Legal = {
  file: "privacy.html",
  title: "Privacy: Spirecrown",
  description:
    "What Spirecrown keeps, where, and for how long: no tracking, no account unless you make one, and one cookie only while you're signed in.",
  canonical: "https://spirecrown.com/privacy",
  h1: "Privacy",
};

const TERMS: Legal = {
  file: "terms.html",
  title: "Terms of service: Spirecrown",
  description: "The rules for playing Spirecrown: fair play, conduct, and who owns the game.",
  canonical: "https://spirecrown.com/terms",
  h1: "Terms of service",
};

/** Checks a legal page's head, header, h1, and date, and returns it. */
function legalPage({ file, title, description, canonical, h1 }: Legal): Document {
  const doc = builtPage(file);
  expect(doc.documentElement.getAttribute("lang")).toBe("en");
  expect(doc.title).toBe(title);
  expect(doc.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(description);
  expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(canonical);
  expect(doc.querySelector('meta[name="robots"]')).toBeNull();

  const header = doc.querySelector("header.site-header");
  const home = header?.firstElementChild;
  expect(home?.matches("a.home")).toBe(true);
  expect(home?.getAttribute("href")).toBe("/");
  const nav = home?.nextElementSibling;
  expect(nav?.matches('nav[aria-label="Pages"]')).toBe(true);
  expect(links(nav?.querySelectorAll("a") ?? [])).toEqual([
    ["Play", "/play"],
    ["Teams", "/team"],
    ["Leaderboard", "/leaderboard"],
    ["Sign in", "/account"],
  ]);

  expect([...doc.querySelectorAll("h1")].map(words)).toEqual([h1]);

  const time = doc.querySelector("time");
  const datetime = time?.getAttribute("datetime") ?? "";
  expect(datetime).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const date = new Date(`${datetime}T00:00:00Z`);
  expect(date.toISOString().slice(0, 10)).toBe(datetime);
  const written = date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  expect(words(time)).toBe(written);
  return doc;
}

const headings = (doc: Document) => [...doc.querySelectorAll("h2")].map(words);

describe("pages: what every page shares", () => {
  it("pages: web/ has exactly the nine pages, and the build makes each", () => {
    expect(
      readdirSync(WEB)
        .filter((file) => file.endsWith(".html"))
        .sort(),
    ).toEqual(PAGES);
    const input = /rolldownOptions:\s*\{\s*input:\s*\{([^}]*)\}/.exec(read("vite.config.ts"))?.[1];
    for (const file of PAGES) expect(input, file).toContain(`page("${file}")`);
  });

  // Accounts plan: every page's header links the account page, last.
  it("pages: every header nav ends with the account link", () => {
    for (const file of PAGES) {
      const last = builtPage(file).querySelector(
        'header nav[aria-label="Pages"]',
      )?.lastElementChild;
      expect(last?.classList.contains("account-link"), file).toBe(true);
      expect(last?.getAttribute("href"), file).toBe("/account");
    }
  });

  it("pages: every page as built starts its head with the shared lines", () => {
    const shared = [
      'meta[name="viewport"]',
      'meta[name="color-scheme"][content="dark light"]',
      'meta[name="theme-color"][media="(prefers-color-scheme: dark)"]',
      'meta[name="theme-color"][media="(prefers-color-scheme: light)"]',
      'link[rel="icon"][href="/favicon.svg"]',
      'link[rel="apple-touch-icon"][href="/apple-touch-icon.png"]',
      'link[rel="preload"][href="/fonts/cormorant-sc-600-latin.woff2"]',
      'link[rel="stylesheet"][href="/src/style.css"]',
    ];
    for (const file of PAGES) {
      const { head } = builtPage(file);
      expect(head.firstElementChild?.matches('meta[charset="utf-8"]'), file).toBe(true);
      for (const selector of shared) {
        expect(head.querySelectorAll(selector), `${file}: ${selector}`).toHaveLength(1);
      }
      expect(builtHtml(file), file).not.toContain("<!-- head -->");
    }
  });

  it("pages: every page as built ends its body's landmarks with the footer", () => {
    for (const file of PAGES) {
      const { body } = builtPage(file);
      const footers = body.querySelectorAll("footer");
      expect(footers, file).toHaveLength(1);
      const footer = footers[0];
      expect(footer?.parentElement, file).toBe(body);
      expect(footer?.previousElementSibling?.tagName, file).toBe("MAIN");
      let after = footer?.nextElementSibling;
      for (; after; after = after.nextElementSibling) expect(after.tagName, file).toBe("DIALOG");

      const navs = footer?.querySelectorAll("nav") ?? [];
      expect(navs, file).toHaveLength(1);
      expect(navs[0]?.getAttribute("aria-label"), file).toBe("Policies");
      expect(links(navs[0]?.querySelectorAll("a") ?? []), file).toEqual([
        ["Privacy", "/privacy"],
        ["Terms", "/terms"],
      ]);
      const lines = [...(footer?.querySelectorAll("p") ?? [])].map(words);
      expect(lines, file).toContain(`Contact: ${CONTACT}`);
      expect(footer?.querySelector("span[data-year]"), file).not.toBeNull();
      const html = builtHtml(file);
      expect(html, file).not.toContain("<!-- footer -->");
      expect(html, file).not.toContain("<!-- contact -->");
    }
  });

  it("pages: every mailto link on every built page is the one contact address, with the address as its text", () => {
    expect(CONTACT).toMatch(/^[a-z]+@[a-z.]+$/);
    const mailtos = PAGES.flatMap((file) => [
      ...builtPage(file).querySelectorAll('a[href^="mailto:"]'),
    ]);
    expect(mailtos.length).toBeGreaterThanOrEqual(PAGES.length);
    for (const link of mailtos) {
      expect(words(link)).toBe(CONTACT);
      expect(link.getAttribute("href")).toBe(`mailto:${CONTACT}`);
    }
  });

  it("pages: the legal pages share src/header.html, and it and the home page share src/pages.html", () => {
    for (const file of [PRIVACY.file, TERMS.file]) {
      expect(read(file), file).toContain("<!-- header -->");
      expect(read(file), file).not.toContain("<header");
    }
    expect(read("index.html")).toContain("<!-- pages -->");
    expect(read("src/header.html")).toContain("<!-- pages -->");
    for (const file of ["index.html", PRIVACY.file, TERMS.file]) {
      expect(read(file), file).not.toContain('<nav aria-label="Pages">');
      expect(builtHtml(file), file).not.toMatch(/<!-- (header|pages) -->/);
    }
  });

  it("pages: no built page loads anything from another site", () => {
    const local = (address: string) => address.startsWith("/") && !address.startsWith("//");
    for (const file of PAGES) {
      const doc = builtPage(file);
      const addresses = [
        ...[...doc.querySelectorAll("[src]")].map((each) => each.getAttribute("src") ?? ""),
        ...[...doc.querySelectorAll("[srcset]")].flatMap((each) =>
          (each.getAttribute("srcset") ?? "")
            .split(",")
            .map((entry) => entry.trim().split(/\s+/)[0] ?? ""),
        ),
        ...[...doc.querySelectorAll('link[href]:not([rel="canonical"])')].map(
          (each) => each.getAttribute("href") ?? "",
        ),
      ];
      expect(addresses.length, file).toBeGreaterThan(0);
      for (const address of addresses) expect(local(address), `${file}: ${address}`).toBe(true);
    }
    for (const sheet of ["style.css", "board.css", "play.css", "team.css"]) {
      for (const [, address = ""] of read(`src/${sheet}`).matchAll(/url\(\s*["']?([^"')\s]*)/g)) {
        expect(/^(\/(?!\/)|#)/.test(address), `${sheet}: ${address}`).toBe(true);
      }
    }
  });
});

describe("partials", () => {
  it("partials: withPartials throws when a page has no footer marker", () => {
    expect(() => withPartials("<!-- head --><p></p>")).toThrow(
      "The page has no <!-- footer --> marker",
    );
    expect(() => withPartials("<!-- footer --><p></p>")).toThrow(
      "The page has no <!-- head --> marker",
    );
  });

  it("partials: withPartials fills the contact marker in the footer and in the page", () => {
    const html = withPartials("<!-- head --><p><!-- contact --></p><!-- footer -->");
    expect(html.match(/href="mailto:/g)).toHaveLength(2);
    expect(html).not.toMatch(/<!-- (head|footer|contact|showcase) -->/);
  });

  it("partials: withoutIndents drops the spaces that start each line, and nothing else", () => {
    expect(withoutIndents('<main>\n    <p class="a  b">One  two\n\t  three</p>\n  </main>\n')).toBe(
      '<main>\n<p class="a  b">One  two\nthree</p>\n</main>\n',
    );
  });

  // A browser collapses a line's indent with the line break before it, except where whitespace is
  // kept, so dropping it changes nothing drawn while every element that keeps it reads the same.
  it("partials: dropping the pages' indents leaves the text of every element that keeps whitespace", () => {
    const styles = readdirSync(`${WEB}/src`).filter((file) => file.endsWith(".css"));
    const kept = styles.flatMap((file) =>
      [
        ...read(`src/${file}`)
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .matchAll(/([^{}]+)\{[^}]*white-space:\s*(pre|break-spaces)/g),
      ].map(([, selector = ""]) => selector.trim()),
    );
    const keeping = ["pre", "textarea", "listing", "xmp", "plaintext", ...kept].join(", ");
    const texts = (html: string) =>
      [...new JSDOM(html).window.document.querySelectorAll(keeping)].map(
        (each) => each.textContent,
      );
    for (const file of PAGES) {
      expect(texts(withoutIndents(builtHtml(file))), file).toEqual(texts(builtHtml(file)));
    }
  });
});

describe("the legal pages", () => {
  it("privacy.html: the head, the header, the h1, and the date", () => {
    legalPage(PRIVACY);
  });

  it("privacy.html: the sections, in order", () => {
    const doc = builtPage(PRIVACY.file);
    expect(headings(doc)).toEqual([
      "In short",
      "Who runs Spirecrown",
      "What stays in your browser",
      "What the server keeps",
      "Error reports",
      "Game counts",
      "Our host, Cloudflare",
      "What Spirecrown doesn't do",
      "Children",
      "Your rights",
      "Changes",
    ]);
    const text = words(doc.querySelector("main"));
    expect(text).toContain("Brandon M. Keltz");
    expect(text).toContain("One cookie, only while you're signed in");
  });

  it("terms.html: the head, the header, the h1, the date, and the sections", () => {
    expect(headings(legalPage(TERMS))).toEqual([
      "In short",
      "The game",
      "Fair play",
      "Conduct",
      "Accounts",
      "Reports and moderators",
      "Who owns Spirecrown",
      "No warranty",
      "Changes",
      "Contact",
    ]);
  });

  // Moderation plan: a moderator's notice links to the rule it rests on, by these ids.
  it("terms.html: the sections a notice links to have their ids", () => {
    const doc = builtPage(TERMS.file);
    for (const [id, name] of Object.entries(TERM_NAMES)) {
      expect(doc.getElementById(id)?.textContent, id).toBe(name);
    }
  });

  it("terms.html: the owner and the reserved rights are LICENSE's", () => {
    const [first = ""] = read("../LICENSE").split("\n");
    const holder = /^Copyright \(c\) (\d{4}) (.+?)\. All rights reserved\.$/.exec(first);
    expect(holder).not.toBeNull();
    const [, year, name] = holder ?? [];
    const doc = builtPage(TERMS.file);
    expect(words(doc.querySelector("main"))).toContain(`© ${year} ${name}. All rights reserved.`);
    expect(doc.querySelector('main a[href="/fonts/OFL.txt"]')).not.toBeNull();
  });
});

describe("year", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("year: writeYears writes this year into every data-year span", () => {
    const doc = new JSDOM("<p>© <span data-year>2026</span></p><p><span data-year>2026</span></p>")
      .window.document;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2031-03-01T12:00:00Z"));
    writeYears(doc);
    expect([...doc.querySelectorAll("[data-year]")].map(words)).toEqual(["2031", "2031"]);
  });
});
