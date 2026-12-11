// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createSettings } from "../src/settings";
import { wireZoom } from "../src/zoom";
import { memory } from "./helpers";

/** A zoom toggle wired on settings kept in `storage`. */
function drawn(storage = memory()) {
  document.body.innerHTML =
    '<div id="board"><button id="zoom" aria-pressed="false">Larger board</button></div>';
  const button = document.querySelector<HTMLButtonElement>("#zoom");
  const wrap = document.querySelector<HTMLElement>("#board");
  if (!button || !wrap) throw new Error("no zoom toggle");
  const settings = createSettings(storage, window);
  wireZoom(button, wrap, settings);
  return { button, wrap, settings };
}

describe("zoom: the larger board on a phone", () => {
  // Review (2.5.8): a toggle draws the board larger so its tiles can be tapped.
  it("zoom: the toggle is pressed and the board marked larger, and back", () => {
    const { button, wrap, settings } = drawn();
    expect(button.getAttribute("aria-pressed")).toBe("false");
    button.click();
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(wrap.classList.contains("is-zoomed")).toBe(true);
    expect(settings.get().size).toBe("larger");
    button.click();
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(wrap.classList.contains("is-zoomed")).toBe(false);
    expect(settings.get().size).toBe("fit");
  });

  it("zoom: the toggle follows the setting made in Settings", () => {
    const { button, wrap, settings } = drawn();
    settings.set("size", "larger");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(wrap.classList.contains("is-zoomed")).toBe(true);
  });

  it("zoom: the choice is kept on the device", () => {
    const storage = memory();
    drawn(storage).button.click();
    const again = drawn(storage);
    expect(again.button.getAttribute("aria-pressed")).toBe("true");
    expect(again.wrap.classList.contains("is-zoomed")).toBe(true);
  });
});
