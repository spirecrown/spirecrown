type Attributes = Record<string, string | number>;

const SVG = "http://www.w3.org/2000/svg";

function fill<E extends Element>(
  element: E,
  attributes: Attributes,
  children: (Node | string)[],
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
  return fill(doc.createElement(tag), attributes, children);
}

export function svg<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attributes: Attributes = {},
  ...children: (Node | string)[]
): SVGElementTagNameMap[K] {
  return fill(doc.createElementNS(SVG, tag), attributes, children);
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
