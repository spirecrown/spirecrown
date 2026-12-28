import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
const SHEETS = css("style.css") + css("board.css") + css("play.css");

/** The `:root` blocks' declarations, in order: not the blocks for a chosen scheme or motion. */
const ROOT = [...SHEETS.matchAll(/(?:^|\n):root\s*\{([^}]*)\}/g)].map(([, block]) => block ?? "");

/** `light-dark(a, b)`'s two colors, split at its top-level comma; null for any other value. */
function lightDark(value: string): [string, string] | null {
  const inner = /^light-dark\((.*)\)$/.exec(value)?.[1];
  if (inner === undefined) return null;
  let depth = 0;
  for (const [at, char] of [...inner].entries()) {
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (char === "," && depth === 0)
      return [inner.slice(0, at).trim(), inner.slice(at + 1).trim()];
  }
  return null;
}

/** The custom properties as a scheme sees them, `light-dark()` resolved to its color. */
function tokens(scheme: "dark" | "light"): Map<string, string> {
  const set = new Map<string, string>();
  for (const block of ROOT) {
    for (const [, name, value] of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
      if (!name || !value) continue;
      const pair = lightDark(value.trim());
      set.set(name, pair ? pair[scheme === "light" ? 0 : 1] : value.trim());
    }
  }
  return set;
}

function colour(set: Map<string, string>, name: string): string {
  const value = set.get(name) ?? "";
  const alias = /^var\((--[\w-]+)\)$/.exec(value);
  return alias?.[1] ? colour(set, alias[1]) : value;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe("contrast: the colour tokens, in both schemes", () => {
  for (const scheme of ["dark", "light"] as const) {
    const set = tokens(scheme);
    const c = (name: string) => colour(set, name);

    // Review (1.4.3): filled accent buttons carry --bg-deep text; the compass N is accent text.
    it(`contrast: ${scheme}: text on an accent fill, and accent text, are at least 4.5:1`, () => {
      expect(ratio(c("--bg-deep"), c("--accent"))).toBeGreaterThanOrEqual(4.5);
      expect(ratio(c("--bg"), c("--accent"))).toBeGreaterThanOrEqual(4.5);
    });

    // Review (1.4.11): a text field's fill is close to the page's, so its border is its edge.
    it(`contrast: ${scheme}: the text fields' borders are at least 3:1 on the page`, () => {
      for (const file of ["account.css", "team.css"]) {
        const block = /input\[type="text"\]\s*\{([^}]*)\}/.exec(css(file))?.[1] ?? "";
        const border = /border:[^;]*var\((--[\w-]+)\)/.exec(block)?.[1] ?? "";
        for (const page of ["--bg", "--bg-deep"]) {
          expect(ratio(c(border), c(page)), `${file} on ${page}`).toBeGreaterThanOrEqual(3);
        }
      }
    });

    // Offline plan (1.4.3, 1.4.11): the update bar's words and its buttons' edges on its fill.
    it(`contrast: ${scheme}: the update bar's text is at least 4.5:1, and its buttons' edges 3:1`, () => {
      expect(ratio(c("--text"), c("--bg-deep"))).toBeGreaterThanOrEqual(4.5);
      expect(ratio(c("--accent"), c("--bg-deep"))).toBeGreaterThanOrEqual(3);
    });

    // Review (1.4.11): the move dots and the selection ring sit on both tile colours.
    it(`contrast: ${scheme}: move dots and the selection ring are at least 3:1 on both tiles`, () => {
      for (const tile of ["--tile-even", "--tile-odd"]) {
        expect(ratio(c("--move"), c(tile)), tile).toBeGreaterThanOrEqual(3);
        expect(ratio(c("--ring"), c(tile)), tile).toBeGreaterThanOrEqual(3);
      }
    });

    // How-to-play plan: the numbers and names the diagrams write on tiles are text (1.4.3).
    it(`contrast: ${scheme}: words on tiles are at least 4.5:1 on both tiles`, () => {
      for (const tile of ["--tile-even", "--tile-odd"]) {
        expect(ratio(c("--text"), c(tile)), tile).toBeGreaterThanOrEqual(4.5);
      }
    });

    // Unit-figures plan, test 28 (1.4.11): on the light tiles the outline draws a figure, on the dark
    // tiles its tone does.
    it(`contrast: ${scheme}: a figure's outline or its tone is at least 3:1 on both tiles`, () => {
      for (const tile of ["--tile-even", "--tile-odd"]) {
        const best = Math.max(
          ratio(c("--token-line"), c(tile)),
          ratio(c("--figure-tone"), c(tile)),
        );
        expect(best, tile).toBeGreaterThanOrEqual(3);
      }
    });

    // Unit-figures plan, test 29 (1.4.11): the arrow lies on the tile and over either side's base.
    it(`contrast: ${scheme}: the facing arrow is at least 3:1 on both tiles and on both sides' bases`, () => {
      for (const under of ["--tile-even", "--tile-odd", "--north", "--south"]) {
        expect(ratio(c("--token-line"), c(under)), under).toBeGreaterThanOrEqual(3);
      }
    });

    // Review (1.4.11): over a facing-away figure the dark scheme's white arrow is 1.6:1 on the tone,
    // so where the fill is too close, the --bg-deep outline around it must stand out instead.
    it(`contrast: ${scheme}: the facing arrow's fill or its outline is at least 3:1 on a figure's tones and both sides' trim`, () => {
      expect(SHEETS).toMatch(/\n\.token \.facing\s*\{[^}]*stroke: var\(--bg-deep\);/);
      expect(ratio(c("--token-line"), c("--bg-deep"))).toBeGreaterThanOrEqual(3);
      for (const under of ["--figure-tone", "--figure-shade", "--north", "--south"]) {
        const best = Math.max(ratio(c("--token-line"), c(under)), ratio(c("--bg-deep"), c(under)));
        expect(best, under).toBeGreaterThanOrEqual(3);
      }
    });

    // Animation plan: floating numbers and notices are --token-line over a halo of --bg.
    it(`contrast: ${scheme}: floating text is at least 4.5:1 against its halo`, () => {
      expect(ratio(c("--token-line"), c("--bg"))).toBeGreaterThanOrEqual(4.5);
    });

    // Game-summary plan, test 35 (1.4.11): "`--chart` against `--bg`, and `--text` against
    // `--chart` and `--bg`, in both schemes."
    it(`contrast: ${scheme}: the chart's bars are at least 3:1 on the dialog, and its expected line at least 3:1 on the bars and the dialog`, () => {
      expect(c("--chart")).toBe("#a855f7");
      expect(ratio(c("--chart"), c("--bg"))).toBeGreaterThanOrEqual(3);
      for (const under of ["--chart", "--bg"]) {
        expect(ratio(c("--text"), c(under)), under).toBeGreaterThanOrEqual(3);
      }
    });

    // 1.4.11: a figure's inner lines lie on its two tones and on its trim, in either side's color.
    it(`contrast: ${scheme}: a figure's inner lines are at least 3:1 on its tones and both sides' trim`, () => {
      expect(SHEETS).toMatch(/\n\.fig-detail\s*\{[^}]*stroke: var\(--figure-detail\);/);
      for (const under of ["--figure-tone", "--figure-shade", "--north", "--south"]) {
        expect(ratio(c("--figure-detail"), c(under)), under).toBeGreaterThanOrEqual(3);
      }
    });

    // Profiles plan, test 38 (1.4.11): the rating chart's line and dot are drawn on the page's
    // background, which runs from --bg, checked above, to --bg-deep.
    it(`contrast: ${scheme}: the rating chart's line is at least 3:1 on --bg-deep too`, () => {
      expect(ratio(c("--chart"), c("--bg-deep"))).toBeGreaterThanOrEqual(3);
    });
  }
});

// The app-release plan: the home page's download button is the accent fill with text on it.
describe("contrast: the home page", () => {
  /** The custom property a declaration of the rule for this selector uses. */
  function property(selector: string, declaration: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rule =
      new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css("style.css"))?.[1] ?? "";
    const found = new RegExp(`(?:^|\\s)${declaration}:\\s*var\\((--[\\w-]+)\\)`).exec(rule)?.[1];
    if (!found) throw new Error(`${selector} has no ${declaration} from a custom property`);
    return found;
  }

  for (const scheme of ["dark", "light"] as const) {
    it(`contrast: ${scheme}: the download button meets AA`, () => {
      const set = tokens(scheme);
      const text = colour(set, property(".download-main a", "color"));
      const fill = colour(set, property(".download-main a", "background"));
      expect(ratio(text, fill)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

// The phone-app plan: the turn switch's words on the page, its pressed fill, and its border. The
// spectate plan's Flip board is a toggle drawn by the same rules.
describe("contrast: the turn switch and Flip board", () => {
  const play = css("play.css");

  /** The custom property in a declaration of the rule, alone or in a list, for this selector. */
  function property(selector: string, declaration: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rule =
      new RegExp(`(?:^|\\n|,\\s*)${escaped}\\s*(?:,[^{]*)?\\{([^}]*)\\}`).exec(play)?.[1] ?? "";
    const found = new RegExp(`(?:^|\\s)${declaration}:[^;]*var\\((--[\\w-]+)\\)`).exec(rule)?.[1];
    if (!found) throw new Error(`${selector} has no ${declaration} from a custom property`);
    return found;
  }

  for (const scheme of ["dark", "light"] as const) {
    it(`contrast: ${scheme}: the turn switch and Flip board meet AA in both schemes`, () => {
      const set = tokens(scheme);
      const c = (name: string) => colour(set, name);
      for (const [control, pressed] of [
        [".notify button", '.notify-toggle[aria-pressed="true"]'],
        [".online .flip", '.online .flip[aria-pressed="true"]'],
      ] as const) {
        // The toggle is clear, on the page's background.
        expect(ratio(c(property(control, "color")), c("--bg"))).toBeGreaterThanOrEqual(4.5);
        expect(
          ratio(c(property(pressed, "color")), c(property(pressed, "background"))),
        ).toBeGreaterThanOrEqual(4.5);
        // WCAG 1.4.11: the border shows the control against the page.
        expect(ratio(c(property(control, "border")), c("--bg"))).toBeGreaterThanOrEqual(3);
      }
    });
  }
});

describe("contrast: the schemes in CSS", () => {
  it("contrast: every color that differs by scheme is one light-dark() token, and only the logo asks the device's scheme", () => {
    // light-dark() chooses a color, not a file, so the home page's logo alone needs a media query.
    expect(SHEETS.match(/prefers-color-scheme[^{]*\{[^{]*/g)).toEqual([
      'prefers-color-scheme: light) {\n  :root:not([data-scheme="dark"]) .hero .mark ',
    ]);
    const paired = ROOT.flatMap((block) =>
      [...block.matchAll(/(--[\w-]+):\s*(light-dark\([^;]+\));/g)].map(([, name]) => name ?? ""),
    );
    expect(paired.length).toBeGreaterThan(0);
    for (const scheme of ["dark", "light"] as const) {
      const set = tokens(scheme);
      for (const name of paired) {
        // Corrected: the panel and line tokens are rgb() with an alpha, not hex.
        expect(set.get(name), `${scheme} ${name}`).toMatch(/^(#[0-9a-f]{6}|rgb\([\d\s./]+\))$/);
      }
    }
    // The two schemes differ in every paired token, and agree on the rest.
    const [dark, light] = [tokens("dark"), tokens("light")];
    for (const [name, value] of dark) {
      expect(light.get(name) !== value, name).toBe(paired.includes(name));
    }
  });

  it("contrast: a chosen scheme only sets color-scheme", () => {
    for (const scheme of ["light", "dark"]) {
      const blocks = [
        ...SHEETS.matchAll(new RegExp(`:root\\[data-scheme="${scheme}"\\]\\s*\\{([^}]*)\\}`, "g")),
      ];
      expect(blocks, scheme).toHaveLength(1);
      const declarations = (blocks[0]?.[1] ?? "")
        .split(";")
        .map((each) => each.trim())
        .filter(Boolean);
      expect(declarations).toEqual([`color-scheme: ${scheme}`]);
    }
    expect(css("style.css")).toMatch(/:root\s*\{[^}]*color-scheme:\s*dark light;/);
  });
});
