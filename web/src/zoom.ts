import type { Store } from "./setup";

const KEY = "spirecrown.zoom";

/**
 * Wires the board's zoom toggle. On a phone the whole board is too small to tap a tile, so the
 * toggle draws it larger inside a box that scrolls (WCAG 2.5.8). The choice lasts for the visit.
 */
export function wireZoom(button: HTMLButtonElement, wrap: HTMLElement, storage: Store): void {
  const show = (on: boolean) => {
    button.setAttribute("aria-pressed", String(on));
    wrap.classList.toggle("is-zoomed", on);
  };
  show(storage.getItem(KEY) === "on");
  button.addEventListener("click", () => {
    const on = button.getAttribute("aria-pressed") !== "true";
    show(on);
    try {
      storage.setItem(KEY, on ? "on" : "off");
    } catch {
      // Storage full or blocked: the board stays as chosen until the page is left.
    }
  });
}
