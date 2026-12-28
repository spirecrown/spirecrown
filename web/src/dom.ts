type Attributes = Record<string, string | number>;

const SVG = "http://www.w3.org/2000/svg";

/** Sets the element's attributes and appends its children. */
export function fill<E extends Element>(
  element: E,
  attributes: Attributes,
  ...children: (Node | string)[]
): E {
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  element.append(...children);
  return element;
}

export function html<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  attributes: Attributes = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  return fill(doc.createElement(tag), attributes, ...children);
}

export function svg<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attributes: Attributes = {},
  ...children: (Node | string)[]
): SVGElementTagNameMap[K] {
  return fill(doc.createElementNS(SVG, tag), attributes, ...children);
}

/** The element the page's markup is known to have under `root`. */
export function find<E extends Element>(root: ParentNode, selector: string): E {
  const found = root.querySelector<E>(selector);
  if (!found) throw new Error(`The page has no ${selector}`);
  return found;
}

/** A term and its value, as a pair in a description list. */
export function term(doc: Document, name: string, value: string): HTMLElement[] {
  return [html(doc, "dt", {}, name), html(doc, "dd", {}, value)];
}

/** `find` under `root`, for a page that finds its elements there. */
export function finder(root: ParentNode): <E extends Element>(selector: string) => E {
  return <E extends Element>(selector: string) => find<E>(root, selector);
}

/**
 * Draws one row an item, in order, keyed by `key`. Rows that stay are kept, and brought up to date
 * by `update` if given, so that a focused control in one keeps the focus, and with `hold`, the
 * focused row stays even once its item has gone. Whether a row taken away held the focus.
 */
export function drawRows<T, R extends HTMLElement = HTMLLIElement>(
  list: HTMLElement,
  rows: Map<string, R>,
  items: T[],
  key: (item: T) => string,
  row: (item: T) => R,
  { hold = false, update }: { hold?: boolean; update?: (row: R, item: T) => void } = {},
): boolean {
  const kept = new Set(items.map(key));
  let focusLost = false;
  for (const [id, gone] of rows) {
    const focused = gone.contains(list.ownerDocument.activeElement);
    if (!kept.has(id) && !(hold && focused)) {
      focusLost ||= focused;
      gone.remove();
      rows.delete(id);
    }
  }
  items.forEach((item, index) => {
    const kept = rows.get(key(item));
    if (kept) update?.(kept, item);
    const each = kept ?? row(item);
    rows.set(key(item), each);
    if (list.children[index] !== each) list.insertBefore(each, list.children[index] ?? null);
  });
  return focusLost;
}

/**
 * Sets an element's text only when the words change, so that a live region rendered again with
 * the same words isn't read again.
 */
export function setText(element: Element, words: string): void {
  if (element.textContent !== words) element.textContent = words;
}

/** A link a line of words ends with. */
export interface Link {
  href: string;
  text: string;
}

/** Sets a line's words, and a link after them, only when either changes, as setText does. */
export function setLine(element: Element, words: string, link: Link | null = null): void {
  const text = link ? `${words} ${link.text}` : words;
  const href = element.querySelector("a")?.getAttribute("href") ?? null;
  if (element.textContent === text && href === (link?.href ?? null)) return;
  const doc = element.ownerDocument;
  element.replaceChildren(
    words,
    ...(link ? [" ", html(doc, "a", { href: link.href }, link.text)] : []),
  );
}

/**
 * Whether a control marked unavailable with aria-disabled, rather than disabled so that the focus
 * can stay on it, may be pressed.
 */
export function pressable(control: Element): boolean {
  return control.getAttribute("aria-disabled") !== "true";
}

/**
 * Moves the focus to the first of `to` that shows when `from`, which held it, has just been hidden,
 * so that the focus isn't lost (WCAG 2.4.3).
 */
export function keepFocus(from: Element | null, ...to: HTMLElement[]): void {
  if (from?.closest("[hidden]")) to.find((each) => !each.closest("[hidden]"))?.focus();
}

/**
 * Shows the words on the line beside a control, or clears them, and marks the control invalid
 * while they show. With words, focus moves to `focus`: the control, unless the caller names
 * another or none.
 */
export function beside(
  control: HTMLElement,
  line: Element,
  words: string,
  focus: HTMLElement | null = control,
): void {
  setText(line, words);
  if (words) control.setAttribute("aria-invalid", "true");
  else control.removeAttribute("aria-invalid");
  if (words) focus?.focus();
}

/** Runs `run` on the next frame, once what this task showed has been drawn. */
export function nextFrame(doc: Document, run: () => void): void {
  const view = doc.defaultView;
  if (view) view.requestAnimationFrame(run);
  else run();
}

/**
 * Puts words in a live region. Screen readers read a region only when its text changes, so the
 * same words twice in a row are told apart by a no-break space.
 */
export function announce(region: Element, words: string): void {
  region.textContent = region.textContent === words ? `${words}\u00a0` : words;
}

/**
 * Scrolls a heading to the top and moves focus to it, so the keyboard and a screen reader start
 * where the eye does. The heading needs `tabindex="-1"`.
 */
export function goToHeading(heading: HTMLElement): void {
  heading.scrollIntoView({ block: "start" });
  heading.focus({ preventScroll: true });
}

/**
 * Resolves once the browser has drawn its next frame, in a task of its own after it. Work done a
 * piece after each call is drawn a piece at a time, each frame styling and laying out only the
 * newest piece, and the page answers input in between. A hidden page draws no frames, so it waits
 * until the page is shown.
 */
export function afterNextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => void nextTask().then(resolve)));
}

/**
 * Resolves once the browser reports `element` painted, which needs its `elementtiming` attribute;
 * where the browser doesn't report paints, after the next frame. A frame's callbacks run before
 * the frame reaches the screen, so only the report says the element is there. An element never
 * painted, such as one closed or scrolled away first, is never reported, so the wait ends `wait`
 * milliseconds after the next frame whether or not the report has come.
 */
export function afterPainted(element: Element, wait = 1000): Promise<void> {
  if (!globalThis.PerformanceObserver?.supportedEntryTypes.includes("element")) {
    return afterNextFrame();
  }
  return new Promise((resolve) => {
    const done = () => {
      observer.disconnect();
      resolve();
    };
    const observer = new PerformanceObserver((list) => {
      // The element's own entry: PerformanceElementTiming, which TypeScript's DOM types don't have.
      if (list.getEntries().some((entry) => (entry as { element?: Element }).element === element)) {
        done();
      }
    });
    observer.observe({ type: "element", buffered: true });
    void afterNextFrame().then(() => setTimeout(done, wait));
  });
}

/**
 * Resolves in a task of its own, after the tasks already queued: work done before the call and
 * work done after it are two tasks, and the page can answer input between them.
 */
export function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve));
}

/** Whether any dialog in the document is open, so that the page's own keys stand aside. */
export function anyDialogOpen(doc: Document): boolean {
  return doc.querySelector("dialog[open]") !== null;
}

/** The document a node is in, or the node itself when it is one. */
export function documentOf(root: ParentNode): Document {
  return (root as Node).ownerDocument ?? (root as Document);
}

/** An alert in place of what couldn't load: the words, and a button that runs `retry`. */
export function failureAlert(
  doc: Document,
  words: string,
  button: string,
  retry: () => void,
): HTMLDivElement {
  const action = html(doc, "button", { type: "button" }, button);
  action.addEventListener("click", retry);
  return html(doc, "div", { class: "loading", role: "alert" }, html(doc, "p", {}, words), action);
}

/**
 * A live region for words that can come several to a frame, as a delayed game's turn does when a
 * spectator is shown it at once. A screen reader may read only the last change in a frame, so the
 * words said in one frame stay in the region together.
 */
export function createVoice(doc: Document, region: Element): (words: string) => void {
  let said: string[] = [];
  return (words) => {
    if (said.length === 0) {
      nextFrame(doc, () => {
        said = [];
      });
    }
    said.push(words);
    announce(region, said.join(" "));
  };
}

/**
 * A notice region's words. An alert goes in a frame after it is asked for, once what this task
 * showed has been drawn, so that it is read whole; `plain` words, which report no failure, are
 * shown at once. `then` runs in that frame if the words still stand.
 */
export function createNotice(
  doc: Document,
  region: Element,
): (words: string, options?: { plain?: boolean; then?: () => void }) => void {
  let latest = "";
  return (words, { plain = false, then } = {}) => {
    latest = words;
    if (region.textContent !== words) {
      region.replaceChildren(...(plain && words ? [html(doc, "p", {}, words)] : []));
    }
    nextFrame(doc, () => {
      if (latest !== words) return;
      if (words && region.textContent !== words) {
        region.replaceChildren(html(doc, "p", { role: "alert" }, words));
      }
      then?.();
    });
  };
}

/** How long a download's object URL is kept, so the browser has it while the download starts. */
const DOWNLOAD_MS = 40_000;

/** Saves the text as a file named `fileName`, as a link to it with `download` does. */
export function download(doc: Document, fileName: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  html(doc, "a", { href: url, download: fileName }).click();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_MS);
}

/** Documents whose title is flagged until they are next shown. */
const flagged = new WeakSet<Document>();

/**
 * While the tab is hidden, puts the words before the title, which is the one thing a hidden tab
 * shows; the title goes back as it was when the tab is next shown. A title already flagged is
 * left, so that the one kept to go back to is never a flagged one.
 */
export function flagTitle(doc: Document, words: string): void {
  if (doc.visibilityState !== "hidden" || flagged.has(doc)) return;
  flagged.add(doc);
  const { title } = doc;
  doc.title = `${words} · ${title}`;
  doc.addEventListener(
    "visibilitychange",
    () => {
      flagged.delete(doc);
      doc.title = title;
    },
    { once: true },
  );
}

/**
 * Copies the field's value and gives "<What> copied."; when the browser won't, it focuses and
 * selects the field and gives words that say to copy it by hand. `what` is written capitalized.
 */
export async function copyField(input: HTMLInputElement, what: string): Promise<string> {
  try {
    await navigator.clipboard.writeText(input.value);
    return `${what} copied.`;
  } catch {
    input.focus();
    input.select();
    return `Couldn't copy the ${what.toLowerCase()}. It is selected, so copy it by hand.`;
  }
}

/**
 * Keeps a finger held on the element from opening the browser's menu (Chrome on Android opens it
 * after about half a second), so that a slow tap is still a tap and a hold isn't cut short. The
 * menu still opens from a mouse, the menu key, Shift+F10, or a screen reader, since a finger is
 * told apart by the press it starts with and any key ends it.
 */
export function noLongPressMenu(element: Element): void {
  let fingerDown = false;
  element.addEventListener("pointerdown", (event) => {
    fingerDown = (event as PointerEvent).pointerType === "touch";
  });
  for (const name of ["pointerup", "keydown"]) {
    element.addEventListener(name, () => {
      fingerDown = false;
    });
  }
  element.addEventListener("contextmenu", (event) => {
    if (fingerDown) event.preventDefault();
  });
}
