// The CPU slowdown for a machine's BenchmarkIndex: four times on CI's typical runner, in proportion
// elsewhere.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { phoneSlowdown } from "../scripts/phone-cpu";

describe("phoneSlowdown", () => {
  it("slows CI's typical runner four times", () => {
    expect(phoneSlowdown(2918)).toBe(4);
  });

  it("slows another machine in proportion to its speed, rounded to a tenth", () => {
    expect(phoneSlowdown(1459)).toBe(2);
    expect(phoneSlowdown(5836)).toBe(8);
    // Offline's runner, whose pages failed at four times.
    expect(phoneSlowdown(2325)).toBe(3.2);
  });

  it("doesn't slow a machine slower than the phone", () => {
    expect(phoneSlowdown(500)).toBe(1);
    expect(phoneSlowdown(0)).toBe(1);
  });
});

describe("the benchmark", () => {
  it("is from the Lighthouse that Lighthouse CI runs, so both measure the same way", () => {
    const read = (path: string) =>
      JSON.parse(readFileSync(`${import.meta.dirname}/../${path}`, "utf8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
    const lhci = read("node_modules/@lhci/cli/package.json").dependencies?.["lighthouse"];
    expect(read("package.json").devDependencies?.["lighthouse"]).toBe(lhci);
  });
});
