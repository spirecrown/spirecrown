import { html } from "./dom";
import { SETTING_NAMES, SETTINGS } from "./settings";
import type { DeviceSettings, Setting, Settings } from "./settings";

const LASTING =
  "Changes apply at once and are kept on this device, and in your account when you're signed in.";
const FOR_THE_VISIT =
  "This browser isn't keeping site data, so these settings last only until you leave the page.";

/** One setting's radio group: its legend, an option in a label each, and its note, if any. */
function group(doc: Document, name: keyof Settings): HTMLFieldSetElement {
  const { legend, options, note }: Setting = SETTINGS[name];
  const noteId = `${name}-note`;
  return html(
    doc,
    "fieldset",
    note ? { "aria-describedby": noteId } : {},
    html(doc, "legend", {}, legend),
    ...options.map(([value, words]) =>
      html(doc, "label", {}, html(doc, "input", { type: "radio", name, value }), ` ${words}`),
    ),
    ...(note ? [html(doc, "p", { class: "setting-note", id: noteId }, note)] : []),
  );
}

/**
 * Adds a Settings button at the end of the page's header, which opens a dialog of every setting.
 * Each choice is kept and takes effect as it is made, so the dialog has only Done; closing it puts
 * the focus back on the button. A page without the header gets neither.
 */
export function wireSettings(doc: Document, settings: DeviceSettings): void {
  const header = doc.querySelector("header.play-header");
  if (!header) return;
  const storageWords = () => (settings.lasts ? LASTING : FOR_THE_VISIT);
  // A status, so that the change is read out when a write is refused while the dialog is open.
  const storageLine = html(doc, "p", { class: "settings-storage", role: "status" }, storageWords());
  const form = html(
    doc,
    "form",
    { method: "dialog" },
    html(doc, "h2", { id: "settings-heading" }, "Settings"),
    ...SETTING_NAMES.map((name) => group(doc, name)),
    storageLine,
    html(
      doc,
      "p",
      { class: "dialog-foot" },
      html(doc, "button", { type: "submit", class: "primary" }, "Done"),
    ),
  );
  const dialog = html(
    doc,
    "dialog",
    { class: "settings form-dialog", "aria-labelledby": "settings-heading" },
    form,
  );
  const open = html(
    doc,
    "button",
    { type: "button", class: "settings-open", "aria-haspopup": "dialog" },
    "Settings",
  );
  const radios = (name: keyof Settings) => form.elements.namedItem(name) as RadioNodeList;

  open.addEventListener("click", () => {
    const chosen = settings.get();
    for (const name of SETTING_NAMES) radios(name).value = chosen[name];
    dialog.showModal();
    form.querySelector<HTMLInputElement>('input[name="scheme"]:checked')?.focus();
  });
  form.addEventListener("change", (event) => {
    const { name, value } = event.target as HTMLInputElement;
    settings.set(name as keyof Settings, value as Settings[keyof Settings]);
    const words = storageWords();
    if (storageLine.textContent !== words) storageLine.textContent = words;
  });
  // Every browser is told where the focus goes, rather than left to choose.
  dialog.addEventListener("close", () => open.focus());

  header.append(open);
  doc.body.append(dialog);
}
