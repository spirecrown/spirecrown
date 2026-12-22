// @vitest-environment jsdom
//
// The one copy of "copy this field, or select it and say how", from the replays plan's interface
// (web/src/dom.ts):
//   copyField(input: HTMLInputElement, what: string): Promise<string>
// It "copies the field's value and returns `"<What> copied."`, or focuses and selects it and
// returns `"Couldn't copy the <what>. It is selected, so copy it by hand."`". The lobby, the team
// page, and the replay's share row announce what it returns. `what` is given with its capital, as
// the team page gives it ("Code", "Link"), and the failure words take it in lower case.
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyField } from "../src/dom";
import { browserHas } from "./dom-helpers";

const LINK = "https://spirecrown.test/games.html#r=abc";

/** A read-only field in the page, holding this value, with the focus elsewhere. */
function fieldWith(value: string): HTMLInputElement {
  const input = document.createElement("input");
  input.readOnly = true;
  input.value = value;
  const other = document.createElement("button");
  document.body.replaceChildren(input, other);
  other.focus();
  return input;
}

afterEach(() => browserHas("clipboard", undefined));

describe("dom: copying a field", () => {
  // Replays plan, test 51.
  it("dom: copyField copies and says so, or selects the field and says how to copy it by hand", async () => {
    const writeText = vi.fn(async (text: string) => void text);
    browserHas("clipboard", { writeText });
    const link = fieldWith(LINK);
    expect(await copyField(link, "Link")).toBe("Link copied.");
    expect(writeText).toHaveBeenCalledExactlyOnceWith(LINK);
    expect(document.activeElement).not.toBe(link);
    expect(await copyField(fieldWith("SC1-abc"), "Code")).toBe("Code copied.");
    expect(writeText).toHaveBeenLastCalledWith("SC1-abc");

    // A clipboard that refuses, and a browser with none (a page not served securely), fail alike.
    const refusing = { writeText: () => Promise.reject(new Error("NotAllowedError")) };
    for (const clipboard of [refusing, undefined]) {
      browserHas("clipboard", clipboard);
      for (const [what, value] of [
        ["Link", LINK],
        ["Code", "SC1-abc"],
      ] as const) {
        const field = fieldWith(value);
        expect(await copyField(field, what)).toBe(
          `Couldn't copy the ${what.toLowerCase()}. It is selected, so copy it by hand.`,
        );
        expect(document.activeElement).toBe(field);
        expect([field.selectionStart, field.selectionEnd]).toEqual([0, value.length]);
      }
    }
  });
});
