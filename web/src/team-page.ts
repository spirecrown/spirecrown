import { DEFAULT_TEAM, placesUsed, TEAM_PLACES, validateTeam } from "@spirecrown/engine";
import type { Placement } from "@spirecrown/engine";
import { newToken } from "@spirecrown/protocol";
import { TEAMS_MAX } from "@spirecrown/protocol/sync";
import { signedInName } from "./account-link";
import { announce, anyDialogOpen, copyField, finder, html } from "./dom";
import { createFormationView } from "./formation-view";
import { wireHowToPlay } from "./how-to-play";
import { holdUpdates } from "./offline";
import { brokenText, Builder, handText } from "./roster";
import { createRosterTable } from "./roster-table";
import { createSettings, onSettings } from "./settings";
import { siteOrigin } from "./site";
import { lasts } from "./storage";
import type { Store } from "./storage";
import { decodeTeam, encodeTeam, readLink, teamLink } from "./team-code";
import { cleanName, loadTeams, shownName, TEAMS_EVENT, TEAMS_KEY, updateTeams } from "./team-store";
import type { SavedTeam } from "./team-store";
import { wireUnitGuide } from "./unit-links";

/** The team being edited: saved under an id, or not yet. */
interface Current {
  id: string | null;
  name: string;
  /**
   * Whether the team waits for Save to keep it, as one opened from a link does, rather than being
   * kept once it changes, as a new team is.
   */
  waits: boolean;
  /** The code it opened with: a new team is kept once it changes and keeps every rule. */
  opened: string;
}

/** A team read from a code or a link, not yet opened. */
interface Shared {
  name: string;
  formation: Placement[];
}

/** What the confirm dialog asks: its heading and text, and the words on its two buttons. */
interface Question {
  heading: string;
  text: string;
  keep: string;
  go: string;
}

/**
 * Wires team.html in `win`: the saved teams, the team being edited, and sharing, kept in `storage`.
 * `go` leaves for another page.
 */
export function createTeamPage(
  win: typeof window,
  storage: Store,
  go: (url: string) => void = (url) => win.location.assign(url),
): void {
  const doc = win.document;
  const mount = finder(doc);

  const savedList = mount<HTMLUListElement>("#saved-list");
  const newTeamButton = mount<HTMLButtonElement>("#new-team");
  const nameInput = mount<HTMLInputElement>("#team-name");
  const status = mount("#status");
  const undoButton = mount<HTMLButtonElement>("#undo");
  const saveButton = mount<HTMLButtonElement>("#save");
  const playButton = mount<HTMLButtonElement>("#play");
  const deleteButton = mount<HTMLButtonElement>("#delete");
  const codeField = mount<HTMLInputElement>("#share-code");
  const linkField = mount<HTMLInputElement>("#share-link");
  const openForm = mount<HTMLFormElement>("#open-form");
  const pasteField = mount<HTMLInputElement>("#paste");
  const openError = mount("#open-error");
  const announcer = mount("#announcer");
  const confirm = mount<HTMLDialogElement>("#confirm");

  let teams = loadTeams(storage);
  let current: Current = { id: null, name: "", waits: false, opened: "" };
  /** The last write was refused, or storage forgets on reload: what is kept here won't last. */
  let refused = !lasts(storage);
  /** The last team to be added wasn't: the device keeps TEAMS_MAX already. */
  let full = false;

  const builder = new Builder(DEFAULT_TEAM);
  let look = createSettings(storage, win).get().look;
  const field = createFormationView(doc, builder, changed, () => look);
  const roster = createRosterTable(doc, builder, changed, () => look);
  const inHand = mount("#in-hand");
  mount(".field-space").append(field.element);
  field.element.setAttribute("aria-describedby", "field-keys");
  field.element.setAttribute("aria-keyshortcuts", "R");
  mount("#on-field").append(field.list);
  mount("#roster").append(roster.element);

  const say = (words: string) => announce(announcer, words);
  // A new version is offered only while it would lose no change: its Update reloads at once.
  const recheckUpdate = holdUpdates(unsaved);

  /** "Team 1", or the next number not taken. */
  function freshName(): string {
    let number = 1;
    while (teams.some((team) => team.name === `Team ${number}`)) number += 1;
    return `Team ${number}`;
  }

  /** 12 random bytes: two devices can't make the same id, as they could from the time. */
  function freshId(): string {
    return newToken((bytes) => crypto.getRandomValues(new Uint8Array(bytes)), 12);
  }

  /** Changes the stored teams, and tells the sync; false if nothing was written. */
  function write(change: (stored: SavedTeam[]) => SavedTeam[]): boolean {
    const stored = updateTeams(storage, change);
    if (stored) teams = stored;
    refused = !stored || !lasts(storage);
    if (stored) win.dispatchEvent(new (win as typeof window).Event(TEAMS_EVENT));
    return stored !== null;
  }

  /** Adds the team being edited to the saved teams; false if the browser refused or it is full. */
  function add(code: string): boolean {
    const id = freshId();
    full = teams.length >= TEAMS_MAX;
    if (full || !write((stored) => [...stored, { id, name: cleanName(current.name), code }])) {
      return false;
    }
    current = { ...current, id, waits: false, opened: code };
    return true;
  }

  /**
   * Stores the team: a new one once it changes and keeps every rule, a saved one at once. A saved
   * team that breaks a rule keeps its stored formation, and only a new name is stored.
   */
  function store(): void {
    const { formation, broken } = builder.view();
    const { id } = current;
    if (id === null) {
      const code = encodeTeam(formation);
      if (broken.length === 0 && !current.waits && code !== current.opened) add(code);
      return;
    }
    const kept = teams.find((team) => team.id === id);
    if (!kept) return;
    const code = broken.length > 0 ? kept.code : encodeTeam(formation);
    const name = cleanName(current.name);
    if (kept.code === code && kept.name === name) return;
    write((stored) => stored.map((team) => (team.id === id ? { id, name, code } : team)));
  }

  /** Whether opening another team now would lose changes to this one. */
  function unsaved(): boolean {
    const code = encodeTeam(builder.view().formation);
    const kept = teams.find((team) => team.id === current.id);
    return code !== (kept?.code ?? current.opened);
  }

  function statusText(): string {
    const view = builder.view();
    if (view.broken.length > 0) return `Not saved: ${brokenText(view)}.`;
    if (full) {
      return `You have ${TEAMS_MAX} teams, the most you can keep. Delete one to save this team.`;
    }
    if (refused) return "Couldn't save on this device. Copy the link to keep this team.";
    const ready = `${view.placesUsed} of ${TEAM_PLACES} places. Ready to play.`;
    return current.waits ? `${ready} Not saved: Save to my teams keeps it.` : ready;
  }

  function savedNote(team: SavedTeam): string {
    const formation = decodeTeam(team.code);
    if (!formation) return "can't be read";
    const broken = validateTeam(formation);
    if (broken.length > 0) return `breaks rule ${broken.join(", ")}`;
    return `${placesUsed(formation)} of ${TEAM_PLACES} places`;
  }

  function savedButton(id: string | null | undefined): HTMLElement | undefined {
    const buttons = [...savedList.querySelectorAll<HTMLElement>("[data-id]")];
    return buttons.find((button) => button.dataset["id"] === id);
  }

  function renderSaved(): void {
    // The list is drawn again, so a team's button with the focus hands it to the team's new one.
    const focused = doc.activeElement?.closest<HTMLElement>("#saved-list [data-id]");
    const id = focused?.dataset["id"];
    savedList.replaceChildren(
      ...(teams.length === 0
        ? [html(doc, "li", { class: "hint" }, "No saved teams yet.")]
        : teams.map((team) => {
            const button = html(
              doc,
              "button",
              { type: "button", "data-id": team.id },
              html(doc, "span", { class: "saved-name" }, shownName(team.name)),
              html(doc, "span", { class: "visually-hidden" }, ", "),
              html(doc, "span", { class: "saved-note" }, savedNote(team)),
            );
            if (team.id === current.id) button.setAttribute("aria-current", "true");
            button.addEventListener("click", () => openSaved(team));
            return html(doc, "li", {}, button);
          })),
    );
    if (focused) (savedButton(id) ?? savedButton(current.id) ?? newTeamButton).focus();
  }

  function render(): void {
    const { formation, broken } = builder.view();
    field.update();
    roster.update();
    inHand.textContent = handText(builder.view());
    renderSaved();
    status.textContent = statusText();
    // Disabling a button would drop the keyboard focus on it, so a refused press says why instead.
    const illegal = String(broken.length > 0);
    saveButton.hidden = current.id !== null;
    saveButton.setAttribute("aria-disabled", illegal);
    deleteButton.hidden = current.id === null;
    playButton.setAttribute("aria-disabled", illegal);
    const code = encodeTeam(formation);
    codeField.value = code;
    // On the site even in the app, so that a friend without it can open the link.
    const link = teamLink(code, shownName(current.name));
    linkField.value = new URL(link, siteOrigin(win.location)).href;
    recheckUpdate();
  }

  /**
   * After every change the builder makes: store it if it keeps the rules, show it, and say it,
   * with the status line too when it says more than a new count of places.
   */
  function changed(): void {
    const ready = (text: string | null) => text?.endsWith("Ready to play.") ?? false;
    const before = status.textContent;
    store();
    render();
    const said = builder.view().said ?? "";
    const after = status.textContent ?? "";
    const news = after !== before && !(ready(before) && ready(after));
    say(news ? `${said} ${after}` : said);
  }

  function open(next: Current, formation: Placement[]): void {
    current = next;
    full = false;
    builder.load(formation);
    nameInput.value = next.name;
    openError.textContent = "";
    render();
  }

  function forget(): void {
    win.history.replaceState(null, "", win.location.pathname);
  }

  /** Puts the saved team in the editor. */
  function load(team: SavedTeam): void {
    const formation = decodeTeam(team.code) ?? [];
    open({ id: team.id, name: team.name, waits: false, opened: team.code }, formation);
  }

  function openSaved(team: SavedTeam): void {
    load(team);
    forget();
    say(`${shownName(team.name)} opened. ${statusText()}`);
  }

  function openNew(): void {
    const name = freshName();
    open({ id: null, name, waits: false, opened: encodeTeam(DEFAULT_TEAM) }, DEFAULT_TEAM);
    forget();
    say(`${name}, a new team, starts as the default team. ${statusText()}`);
  }

  /** The team a pasted code or link, or a link's hash, stands for; null if it isn't one. */
  function shared(text: string): Shared | null {
    const link = text.includes("#") ? readLink(text.slice(text.indexOf("#"))) : null;
    const formation = decodeTeam(link?.code ?? text);
    return formation && { name: cleanName(link?.name ?? "") || "Shared team", formation };
  }

  function openShared({ name, formation }: Shared): void {
    open({ id: null, name, waits: true, opened: encodeTeam(formation) }, formation);
    say(`${name} opened from a link. ${statusText()}`);
  }

  function refuse(): void {
    openError.textContent = "That isn't a Spirecrown team code.";
    say(openError.textContent);
  }

  /** Asks the question in the confirm dialog, then does `then` if the answer is to go on. */
  let answered: ((go: boolean) => void) | null = null;
  function ask(question: Question, then: (go: boolean) => void): void {
    mount("#confirm-heading").textContent = question.heading;
    mount("#confirm-text").textContent = question.text;
    mount("#confirm-keep").textContent = question.keep;
    mount("#confirm-go").textContent = question.go;
    answered = then;
    confirm.returnValue = "";
    confirm.showModal();
  }

  confirm.addEventListener("close", () => {
    const then = answered;
    answered = null;
    then?.(confirm.returnValue === "go");
  });

  nameInput.addEventListener("input", () => {
    current.name = nameInput.value;
    store();
    render();
  });

  undoButton.addEventListener("click", () => {
    builder.undo();
    changed();
  });

  mount("#clear").addEventListener("click", () => {
    builder.clear();
    changed();
  });

  /** Whether the team keeps every rule; if not, the status line is said again. */
  function legal(): boolean {
    if (builder.view().broken.length === 0) return true;
    say(statusText());
    return false;
  }

  saveButton.addEventListener("click", () => {
    if (!legal()) return;
    const saved = add(encodeTeam(builder.view().formation));
    forget();
    render();
    // The Save button is hidden once the team is saved, so the focus goes to the team in the list.
    if (saved) savedButton(current.id)?.focus();
    say(saved && !refused ? `${shownName(current.name)} saved to your teams.` : statusText());
  });

  // The game gets the team in its link, so it plays whether or not this device could keep it. A
  // team that isn't kept stays in this page's address, for the Back button: in its hash alone, as
  // the apps' tauri: pages may change nothing else, whether this page is /team or /team.html.
  playButton.addEventListener("click", () => {
    if (!legal()) return;
    const code = encodeTeam(builder.view().formation);
    const name = shownName(current.name);
    if (current.id === null || refused) {
      win.history.replaceState(null, "", new URL(teamLink(code, name), win.location.href).hash);
    }
    go(teamLink(code, name, "play"));
  });

  deleteButton.addEventListener("click", () => {
    const name = shownName(current.name);
    const { id } = current;
    const question = {
      heading: `Delete ${name}?`,
      // Signed in, the sync deletes it from the account, and so from every browser signed in.
      text: signedInName(storage)
        ? `${name} will be gone from your account and every browser you're signed in on. This can't be undone.`
        : `${name} will be gone from this device. This can't be undone.`,
      keep: "Keep it",
      go: "Delete",
    };
    ask(question, (yes) => {
      if (!yes) return;
      if (!write((stored) => stored.filter((team) => team.id !== id))) {
        render();
        say(`Couldn't delete ${name} on this device.`);
        return;
      }
      const [first] = teams;
      if (first) openSaved(first);
      else openNew();
      say(`${name} deleted. ${statusText()}`);
      nameInput.focus();
    });
  });

  newTeamButton.addEventListener("click", () => {
    openNew();
    nameInput.focus();
  });

  openForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const team = shared(pasteField.value.trim());
    if (!team) {
      refuse();
      return;
    }
    openShared(team);
    pasteField.value = "";
  });

  win.addEventListener("hashchange", () => {
    if (!win.location.hash) return;
    const team = shared(win.location.hash);
    if (!team) {
      refuse();
    } else if (!unsaved()) {
      openShared(team);
    } else {
      const name = shownName(current.name);
      const question = {
        heading: `Open ${team.name}?`,
        text: `${name} has changes that aren't saved. Opening the link replaces them.`,
        keep: `Keep ${name}`,
        go: "Open the link",
      };
      ask(question, (yes) => {
        if (yes) openShared(team);
        else forget();
      });
    }
  });

  // Another tab or the sync changed the saved teams: the list shows them, and says so if they
  // differ. A team deleted there stays open here, kept only if Save is pressed. The open team
  // changed there is opened as it is now, so that the next edit here doesn't put it back.
  win.addEventListener("storage", (event) => {
    if (event.key !== TEAMS_KEY && event.key !== null) return;
    const before = JSON.stringify(teams);
    const was = teams.find((team) => team.id === current.id);
    teams = loadTeams(storage);
    const now = teams.find((team) => team.id === current.id);
    const gone = current.id !== null && !now;
    const moved = was && now && (was.name !== now.name || was.code !== now.code);
    if (gone) current = { ...current, id: null, waits: true };
    if (moved) load(now);
    render();
    if (gone) {
      say(
        `${shownName(current.name)} was deleted in another tab or on another device. ${statusText()}`,
      );
    } else if (moved) {
      say(`${shownName(now.name)} changed in another tab or on another device. ${statusText()}`);
    } else if (JSON.stringify(teams) !== before) {
      say("Your saved teams changed in another tab or on another device.");
    }
  });

  // A change in Settings shows at once.
  onSettings(win, (chosen) => {
    look = chosen.look;
    render();
  });

  wireHowToPlay(doc);
  wireUnitGuide(doc);

  mount("#copy-code").addEventListener("click", async () =>
    say(await copyField(codeField, "Code")),
  );
  mount("#copy-link").addEventListener("click", async () =>
    say(await copyField(linkField, "Link")),
  );

  doc.addEventListener("keydown", (event) => {
    if (anyDialogOpen(doc) || event.altKey) return;
    const typing = (event.target as Element | null)?.closest("input, textarea, select");
    const inField = (event.target as Element | null)?.closest('[role="grid"]');
    const plain = !event.ctrlKey && !event.metaKey && !event.shiftKey;
    if (inField && plain && event.key.toLowerCase() === "r") {
      event.preventDefault();
      roster.focus();
    } else if (event.key === "Escape" && builder.view().hand) {
      builder.cancel();
      changed();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !typing) {
      // Shift turns Undo into Redo, which the builder has not got.
      if (event.shiftKey) return;
      event.preventDefault();
      builder.undo();
      changed();
    }
  });

  // A unit chosen from the keyboard goes next to a tile, so the focus moves to the field.
  roster.element.addEventListener("click", (event) => {
    if (event.detail === 0 && builder.view().hand?.from === "roster") field.focus();
  });

  // A press on a roster name starts a drag onto the field.
  roster.element.addEventListener("pointerdown", (event) => {
    const type = (event.target as Element).closest("[data-type]")?.getAttribute("data-type");
    const row = builder.view().roster.find((each) => each.type === type);
    if (row) field.drag(event, { from: "roster", type: row.type }, row.type);
  });

  const { hash } = win.location;
  const linked = hash ? shared(hash) : null;
  if (linked) {
    openShared(linked);
  } else {
    const [first] = teams;
    if (first) openSaved(first);
    else openNew();
    if (hash) refuse();
  }
}
