// @ts-check
// Marks the page with the color scheme and the motion chosen in Settings before it is first
// drawn, so that a chosen scheme never shows a frame of the device's. The page's modules run too
// late for that, so this small classic script, loaded in the head of every page, is the only code
// that sets data-scheme and data-motion; it applies them again whenever the settings change. It
// can't import the settings module, so it reads the stored object itself and hears changes by the
// event that module sends, or, for a change made on another page, by the browser's own events.
(() => {
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const key = "spirecrown.settings";

  /** @returns {{ scheme?: unknown, motion?: unknown }} */
  const read = () => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "null");
      if (typeof stored === "object" && stored !== null) return stored;
    } catch {
      // Unreadable or blocked: the page follows the device.
    }
    return {};
  };
  let current = read();

  /** @param {{ scheme?: unknown, motion?: unknown }} settings */
  const apply = ({ scheme, motion }) => {
    const chosen = scheme === "light" || scheme === "dark" ? scheme : null;
    if (chosen) root.dataset.scheme = chosen;
    else delete root.dataset.scheme;
    root.dataset.motion =
      motion === "normal" || motion === "fast" || motion === "off"
        ? motion
        : reduced.matches
          ? "off"
          : "normal";
    // The toolbar color is chosen by media queries on the device's scheme, so a chosen scheme
    // turns the matching one on and the other off.
    /** @type {NodeListOf<HTMLMetaElement>} */
    const switched = document.querySelectorAll('meta[name="theme-color"][media]');
    for (const element of switched) {
      const device = (element.dataset.deviceMedia ??= element.getAttribute("media") ?? "");
      const media = !chosen ? device : device.includes(chosen) ? "all" : "not all";
      element.setAttribute("media", media);
    }
  };

  apply(current);
  addEventListener("spirecrown:settings", (event) => {
    current = /** @type {CustomEvent} */ (event).detail;
    apply(current);
  });
  reduced.addEventListener("change", () => apply(current));
  // A page brought back by Back, or open in another tab, missed the changes made on other pages.
  const reread = () => apply((current = read()));
  addEventListener("pageshow", (event) => {
    if (event.persisted) reread();
  });
  addEventListener("storage", (event) => {
    if (event.key === key) reread();
  });
})();
