import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint({ cwd: fileURLToPath(new URL("../..", import.meta.url)) });

/** The `no-restricted-syntax` errors ESLint gives the code as a file in web/src. */
async function refusals(code: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath: "web/src/example.ts" });
  return (result?.messages ?? []).filter((each) => each.ruleId === "no-restricted-syntax").length;
}

describe("lint", () => {
  it("lint: web/src may not set an inline style, an inline handler, or markup from a string", async () => {
    for (const code of [
      'el.setAttribute("style", "x")',
      'el.setAttribute("onclick", "x")',
      'html(document, "div", { style: "x" })',
      'el.innerHTML = "<b>"',
      'el.insertAdjacentHTML("beforeend", "<b>")',
    ]) {
      expect(await refusals(code), code).toBe(1);
    }
    for (const code of ['el.style.setProperty("--from", "x")', 'el.setAttribute("class", "x")']) {
      expect(await refusals(code), code).toBe(0);
    }
  });
});
