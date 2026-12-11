import { onSettings } from "./settings";
import type { DeviceSettings } from "./settings";

/**
 * Wires the board's zoom toggle. On a phone the whole board is too small to tap a tile, so the
 * toggle draws it larger inside a box that scrolls (WCAG 2.5.8). The choice is the Settings
 * dialog's "The board on a small screen", kept on the device.
 */
export function wireZoom(
  button: HTMLButtonElement,
  wrap: HTMLElement,
  settings: DeviceSettings,
): void {
  const show = (on: boolean) => {
    button.setAttribute("aria-pressed", String(on));
    wrap.classList.toggle("is-zoomed", on);
  };
  show(settings.get().size === "larger");
  button.addEventListener("click", () => {
    settings.set("size", button.getAttribute("aria-pressed") === "true" ? "fit" : "larger");
  });
  onSettings(window, ({ size }) => show(size === "larger"));
}
