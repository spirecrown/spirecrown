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

/**
 * Sets an element's text only when the words change, so that a live region rendered again with
 * the same words isn't read again.
 */
export function setText(element: Element, words: string): void {
  if (element.textContent !== words) element.textContent = words;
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
