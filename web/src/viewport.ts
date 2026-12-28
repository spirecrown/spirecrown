/**
 * Marks on the page how much of it the on-screen keyboard hides above and below what can be seen,
 * as `--unseen-top` and `--unseen-bottom`, which the dialogs keep clear of. Chrome on Android
 * shrinks the page itself for the keyboard (`interactive-widget` in the viewport meta), so there
 * both stay 0; Safari on iOS shrinks only the visual viewport. A pinch zoom also shrinks it, but
 * the player chose what to see then, so while zoomed both are 0 and the dialogs keep their size.
 */
export function followViewport(win: Window): void {
  const seen = win.visualViewport;
  if (!seen) return;
  const root = win.document.documentElement;
  const update = () => {
    const unzoomed = Math.abs(seen.scale - 1) < 0.01;
    const above = unzoomed ? seen.offsetTop : 0;
    const below = unzoomed ? root.clientHeight - seen.offsetTop - seen.height : 0;
    root.style.setProperty("--unseen-top", `${Math.round(Math.max(0, above))}px`);
    root.style.setProperty("--unseen-bottom", `${Math.round(Math.max(0, below))}px`);
  };
  seen.addEventListener("resize", update);
  seen.addEventListener("scroll", update);
  update();
}
