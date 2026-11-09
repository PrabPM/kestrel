import { matchOption, type FieldKey } from "@kestrel/shared";
import { blur, byId, click, deepQueryAll, fire, focus, inOwnUi, isHidden, key as keyEvent, press, setNativeValue, setText, sleep, text, typeKeys, waitFor } from "./dom";
import { ICIMS_DROPDOWN, type Field } from "./discover";

/**
 * Fill drivers: one per control kind. Every write is followed by a read-back,
 * because "the DOM shows it but the framework never heard about it" is the
 * classic autofill failure — a field that looks filled and submits empty.
 */

/** Page-world helper for controls that only react to their own framework handlers. */
export interface Bridge {
  reactSet(uid: string, value: string): Promise<boolean>;
  reactKey(uid: string, key: string, value: string): Promise<boolean>;
  reactFiles(uid: string): Promise<boolean>;
  /**
   * A select drawn by React whose menu never opens (a background tab is not drawn, and BambooHR's menu is only
   * mounted on a drawn page): the rows its component holds, and choosing one of them through its own onChange.
   */
  reactItems?(uid: string): Promise<string[] | null>;
  reactPick?(uid: string, text: string): Promise<boolean>;
}

export type WriteResult = { ok: true; shown: string } | { ok: false; reason: string; noMatch?: boolean; /** What the list offered, when none of it matched. */ options?: string[] };

// iCIMS's lists show "— Make a Selection —", and "Loading..." while they fetch the saved choice: both were read as answers,
// so its required lists ("Highest Level of Education", IDEMIA, 8 Nov 2026) were reported as already answered and left empty.
const PLACEHOLDER = /^(select|choose|please select|pick|search|type|start typing|none|n\/a|make a selection|loading|-+|—+|\.\.\.)\b|^$/i;
/** The most rows a failed write reports: enough for a country list, so a cut list is never taken for a whole one (agent, 9 Nov 2026). */
export const ROWS_KEPT = 400;
const fail = (reason: string, noMatch = false, options?: string[]): WriteResult => ({ ok: false, reason, noMatch, ...(options?.length ? { options: options.slice(0, ROWS_KEPT) } : {}) });

/** A dropdown that could not be answered: what it showed and what was on screen. For supervised runs on live forms. */
export interface DriverNote { control: string; reason: string; options: string[]; popups: string[] }
let tracer: ((note: DriverNote) => void) | null = null;
export function setTracer(fn: ((note: DriverNote) => void) | null): void { tracer = fn; }
function note(anchor: HTMLElement, reason: string, opts: HTMLElement[]): void {
  if (!tracer) return;
  const popups = deepQueryAll(anchor.ownerDocument, "[role='listbox'], [role='dialog'], [data-automation-widget='wd-popup'], [data-automation-id*='popup' i], [data-automation-id*='prompt' i]")
    .filter((p) => !inOwnUi(p) && !isHidden(p)).slice(-5).map((p) => p.outerHTML.slice(0, 2500));
  tracer({ control: anchor.outerHTML.slice(0, 500), reason, options: opts.map((o) => text(o)).slice(0, 60), popups });
}
/** "Select…", "–Select–", "Choose": what an empty dropdown shows. */
const isPlaceholder = (t: string) => PLACEHOLDER.test(t.replace(/^[\s–—-]+|[\s–—-]+$/g, ""));

/** Text of `el` leaving out any part of it that matches `skip`. */
function textOutside(el: Element, skip: string): string {
  let out = "";
  const walk = (node: Node) => {
    for (const c of Array.from(node.childNodes)) {
      if (c.nodeType === 3) out += c.textContent || "";
      else if (c.nodeType === 1 && !(c as Element).matches(skip)) { walk(c); out += " "; }
    }
  };
  walk(el);
  return out.replace(/\s+/g, " ").trim();
}

function comboShell(input: HTMLElement): HTMLElement {
  return (
    (input.closest("[class*='select__control'], [class*='-control'], [class*='control' i]") as HTMLElement | null)?.parentElement ??
    input.parentElement?.parentElement ??
    input
  );
}

/**
 * What the control shows as chosen ("" for nothing). `chosen`: the row just picked. A real row that reads like a placeholder
 * ("N/A", "None") is the answer once it was picked: the Federal Reserve's "…do you recall your work email…?" offers Yes / No /
 * N/A, and its N/A was picked, read back as no answer, and reported "Could not select" (Workday, 8 Nov 2026).
 */
export function readValue(f: Field, chosen?: string): string {
  const el = f.el as HTMLInputElement;
  const picked = (t: string) => !!chosen && t.replace(/\s+/g, " ").trim().toLowerCase() === chosen.replace(/\s+/g, " ").trim().toLowerCase();
  switch (f.kind) {
    case "text":
    case "textarea":
      return (el.isContentEditable ? text(el) : el.value || "").trim();
    case "select": {
      const sel = f.el as unknown as HTMLSelectElement;
      const opt = sel.options[sel.selectedIndex];
      // The empty row is the one with no value, or a first row worded like one ("Select…"); an "N/A" or "None" further down is an answer.
      if (!opt || !opt.value || (sel.selectedIndex === 0 && isPlaceholder((opt.textContent || "").trim()))) return "";
      return (opt.textContent || "").trim();
    }
    case "radio": {
      const i = (f.members as HTMLInputElement[]).findIndex((m) => m.checked);
      // Some forms pre-check a "No Selection" row: that is the absence of an answer, not one.
      return i >= 0 && !/^(no selection|not selected|none selected|select( one)?|please select|-+)$/i.test(f.options[i].trim()) ? f.options[i] : "";
    }
    case "checkbox":
      return el.checked ? "checked" : "";
    case "checkbox_group":
      return (f.members as HTMLInputElement[]).map((m, i) => (m.checked ? f.options[i] : "")).filter(Boolean).join("; ");
    case "combobox": {
      const ant = el.closest(".ant-select");
      if (ant) return text(ant.querySelector(".ant-select-selection-item"));
      const shell = comboShell(el);
      const shown = shell.querySelector("[class*='single-value' i], [class*='singleValue' i], [class*='multi-value__label' i], [class*='multiValue' i]");
      const t = shown ? text(shown) : (el.value || "").trim();
      // react-select draws a pick in its single-value box and its prompt in a separate placeholder box: a pick worded like a
      // prompt ("None", "N/A") is a pick. Defense Unicorns' clearance "None" read as empty on every later pass (8 Nov 2026).
      if (shown && t && !/^(select|choose|please select|pick|search|type|start typing|make a selection|loading)\b|^[-–—.\s]*$/i.test(t)) return t;
      return isPlaceholder(t) && !el.value && !picked(t) ? "" : t;
    }
    case "listbox_button": {
      // Some kits keep the list inside the control (react-widgets): read what is chosen, never the rows.
      const t = el.querySelector("[role='listbox']") ? textOutside(el, "[role='listbox'], [class*='popup' i]") : text(el);
      return isPlaceholder(t) && !picked(t) ? "" : t;
    }
    case "multiselect": {
      // Most specific first: the label node, else the chip, else the list row.
      for (const sel of ["[data-automation-id='promptSelectionLabel']", "[data-automation-id='selectedItem']", "[data-automation-id='selectedItemList'] li"]) {
        const items = Array.from(f.el.querySelectorAll(sel)).map((i) => text(i)).filter(Boolean);
        if (items.length) return items.join("; ");
      }
      return "";
    }
    case "date_parts":
      // An empty part announces its placeholder ("MM", "YYYY"): only digits are a value.
      return (f.members as HTMLInputElement[]).map((m) => m.value || m.getAttribute("aria-valuetext") || "").filter((v) => /\d/.test(v)).join("/");
    case "file":
      return el.files && el.files.length ? el.files[0].name : uploaded(el);
    case "button_group": {
      const on = f.members.find((b) => b.getAttribute("aria-pressed") === "true" || b.getAttribute("aria-checked") === "true" || /\b(active|selected|checked)\b/i.test(b.className));
      return on ? text(on) : "";
    }
  }
}

/**
 * Some uploaders send the file off and empty the input again (Workday), so the input never "has" a
 * file. The name they then show beside it is the receipt.
 */
export function uploaded(input: HTMLInputElement, name?: string): string {
  // A web component's own file box: SmartRecruiters' <spl-dropzone> keeps its input at the top of its shadow root, beside
  // the list of files it holds, so there is no box around the input. Its shadow root is the box (Sportradar, 8 Nov 2026).
  const root = input.getRootNode() as Document | ShadowRoot;
  const box: (ParentNode & { textContent: string | null }) | null = input.closest("[data-automation-id$='FileUpload'], [data-automation-id^='formField-'], [class*='upload' i], [class*='attachment' i]") ?? input.parentElement?.parentElement ?? (root !== input.ownerDocument ? root : null);
  if (!box) return "";
  const item = box.querySelector("[data-automation-id='file-upload-item-name'], [class*='file-name' i], [class*='filename' i], [class*='file-list-item-name' i]");
  const shown = item ? text(item) : "";
  if (name) {
    const all = `${shown} ${(box as Node).nodeType === 1 ? text(box as Element) : box.textContent || ""}`.toLowerCase();
    const want = name.toLowerCase();
    // Long names are shortened on screen ("Maya_Raman_Resu...pdf"): the start of the name is receipt enough.
    return all.includes(want) || (want.length > 14 && all.includes(want.slice(0, 12))) ? name : "";
  }
  return shown;
}

// ---- text -----------------------------------------------------------------

export function coerceForInput(f: Field, value: string): string {
  const t = f.inputType;
  if (t === "url" && value && !/^https?:\/\//i.test(value)) return `https://${value}`;
  // "150,000", "$1,200.50", "150k": the number it means, not its first group of digits ("150,000" was typed as 150).
  if (t === "number") {
    const plain = value.replace(/\b(usd|eur|gbp|inr|cad|aud)\b/gi, "").replace(/[$€£₹,\s]/g, "");
    const m = /(\d+(?:\.\d+)?)([km])?/i.exec(plain);
    if (!m) return "";
    if (!m[2]) return m[1];
    const n = Number(m[1]) * (m[2].toLowerCase() === "k" ? 1e3 : 1e6);
    return String(Number.isInteger(n) ? n : Math.round(n * 100) / 100);
  }
  if (f.maxLength && value.length > f.maxLength) return value.slice(0, f.maxLength);
  return value;
}

/**
 * Validated typeaheads (Lever's location box) reject free text: type the query, then pick a suggestion.
 */
async function typeaheadPick(el: HTMLInputElement, value: string): Promise<boolean> {
  const q = value.split(",")[0].trim();
  typeKeys(el, q);
  const SUGGESTION = "[role='option'], [class*='dropdown-results'] > *, [class*='dropdown-location'], [class*='suggestion' i], [class*='autocomplete' i] li, .pac-item";
  const find = () => {
    for (let n: HTMLElement | null = el.parentElement, d = 0; n && d < 4; n = n.parentElement, d++) {
      const c = Array.from(n.querySelectorAll<HTMLElement>(SUGGESTION)).filter((x) => !isHidden(x) && text(x) && !/no (location|result)|loading/i.test(text(x)));
      if (c.length) return c;
    }
    const pac = Array.from(el.ownerDocument.querySelectorAll<HTMLElement>(".pac-container .pac-item")).filter((x) => !isHidden(x));
    return pac.length ? pac : null;
  };
  const list = await waitFor(find, 3000, 100);
  if (!list) return false;
  const pick = list.find((x) => text(x).toLowerCase().startsWith(q.toLowerCase())) ?? list[0];
  click(pick);
  await sleep(120);
  return !!el.value.trim();
}

/** What Kestrel last wrote into each box: a box that differs now was edited by the candidate (or the agent), and a late fill must not add to it. */
const WROTE = new WeakMap<Element, string>();

export async function writeText(f: Field, raw: string, bridge?: Bridge, opts: { typeahead?: boolean } = {}): Promise<WriteResult> {
  const el = f.el as HTMLInputElement | HTMLTextAreaElement;
  const value = coerceForInput(f, raw);
  // A late draft or refill appended to text the user had already edited (Verra Mobility, UAT 30 Oct 2026).
  const prior = WROTE.get(el);
  if (!el.isContentEditable && el.value.trim() && prior !== undefined && el.value !== prior && el.value.trim() !== value.trim()) return { ok: true, shown: el.value };
  const res = await writeTextNow(f, el, value, bridge, opts);
  if (res.ok && !el.isContentEditable) WROTE.set(el, el.value);
  return res;
}

async function writeTextNow(f: Field, el: HTMLInputElement | HTMLTextAreaElement, value: string, bridge?: Bridge, opts: { typeahead?: boolean } = {}): Promise<WriteResult> {
  if (!value) return fail("Nothing to enter for this input type");

  if (el.isContentEditable) {
    focus(el);
    el.textContent = value;
    fire(el, "input");
    blur(el);
    return text(el) === value.replace(/\s+/g, " ").trim() ? { ok: true, shown: value } : fail("Editor rejected the text");
  }

  const same = () => el.value.trim() === value.trim();
  setText(el, value);
  await sleep(30);
  if (same()) return { ok: true, shown: el.value };

  // The framework reset the field: go through its own handlers, then fall back to keystrokes.
  if (bridge && (await bridge.reactSet(f.uid, value))) {
    await sleep(30);
    if (same()) return { ok: true, shown: el.value };
  }
  typeKeys(el, value);
  fire(el, "change");
  blur(el);
  await sleep(30);
  // Masked inputs (phone) reformat what we typed; accept when the digits survived.
  const digits = (s: string) => s.replace(/\D/g, "");
  if (same() || (digits(value).length >= 7 && digits(el.value).endsWith(digits(value).slice(-7)))) return { ok: true, shown: el.value };
  if (opts.typeahead && el.tagName === "INPUT" && (await typeaheadPick(el as HTMLInputElement, value))) return { ok: true, shown: el.value };
  return fail("The page did not keep the value");
}

// ---- choices --------------------------------------------------------------

/**
 * A dropdown's rows. Oracle Recruiting's single-choice lists ("cx-select") draw theirs as grid cells
 * in a role="grid" list, not options: ADI's ZIP Code, "How did you find out", Gender and Veteran all
 * read as lists with nothing in them (8 Nov 2026).
 */
const OPTION = "[role='option'], [data-automation-id='promptOption'], [data-automation-id='promptLeafNode'], [role='gridcell'].cx-select__list-item";
/** What a Workday prompt has already chosen is drawn as a pill with role="option": a value, not a choice on offer. */
const CHOSEN = "[data-automation-id='selectedItem'], [data-automation-id='selectedItemList'], [data-uxi-widget-type='selectinputlistitem']";

/** Every option row on screen right now: taken before a dropdown is opened, these are some other control's. */
function optionsOnScreen(doc: Document): Set<HTMLElement> {
  return new Set(deepQueryAll<HTMLElement>(doc, OPTION).filter((o) => !inOwnUi(o) && !isHidden(o)));
}

/**
 * The rows of a Workday prompt's own list. Each row carries the id of the prompt it belongs to, so
 * the list of another prompt on the page is never mistaken for this one's. Null on a kit that does not
 * tag its rows (the caller then looks for the list the usual way).
 */
function promptRows(box: HTMLElement): HTMLElement[] | null {
  const doc = box.ownerDocument;
  const id = box.id || box.querySelector("input")?.getAttribute("data-uxi-multiselect-id") || "";
  if (!id || !doc.querySelector("[data-uxi-multiselect-id]")) return null;
  return Array.from(doc.querySelectorAll<HTMLElement>("[data-automation-id='promptLeafNode']"))
    .filter((l) => l.getAttribute("data-uxi-multiselect-id") === id && !isHidden(l))
    .map((l) => l.querySelector<HTMLElement>("[data-automation-id='promptOption']") ?? l);
}

/**
 * The rows of the dropdown `anchor` has just opened. `stale` are rows that were already on screen
 * before it was opened (the last dropdown, still closing): never ours, unless the control names
 * the list they sit in.
 */
function visibleOptions(anchor: HTMLElement, stale?: Set<HTMLElement>): HTMLElement[] {
  const doc = anchor.ownerDocument;
  const all = (root: ParentNode | null) =>
    root ? deepQueryAll<HTMLElement>(root, OPTION).filter((o) => !inOwnUi(o) && !isHidden(o) && o.getAttribute("aria-disabled") !== "true" && !o.closest(CHOSEN)) : [];
  // Lists that some other control names as its own. Their rows are never ours, even when they were not
  // on screen a moment ago: a list that is closing can flicker back while the next one opens (SuccessFactors).
  const foreign = new Set<string>();
  for (const c of Array.from(doc.querySelectorAll("[aria-owns], [aria-controls]"))) {
    if (c !== anchor && !anchor.contains(c) && !c.contains(anchor)) for (const id of `${c.getAttribute("aria-owns") || ""} ${c.getAttribute("aria-controls") || ""}`.split(/\s+/)) if (id) foreign.add(id);
  }
  const someoneElses = (o: HTMLElement) => {
    if (!foreign.size) return false;
    for (let n: HTMLElement | null = o; n; n = n.parentElement) if (n.id && foreign.has(n.id)) return true;
    return false;
  };
  const pick = (root: ParentNode | null) => all(root).filter((o) => !stale?.has(o) && !someoneElses(o));

  // A list the control names itself is the surest. Its rows may be menu items rather than options (BambooHR).
  const named = (root: HTMLElement | null) => {
    const opts = all(root);
    return opts.length || !root ? opts : Array.from(root.querySelectorAll<HTMLElement>("[role='menuitem'], [role='menuitemradio']")).filter((o) => !isHidden(o) && o.getAttribute("aria-disabled") !== "true");
  };
  let ownList = false;
  let namesList = false;
  for (const attr of ["aria-controls", "aria-owns", "data-menu-id"]) {
    const ids = (anchor.getAttribute(attr) || "").split(/\s+/).filter(Boolean);
    namesList ||= ids.length > 0;
    for (const id of ids) {
      const list = byId(anchor, id);
      const opts = named(list);
      if (opts.length) return opts;
      if (list && !isHidden(list)) ownList = true;
    }
  }
  // The control names its list and that list is open but still loading: wait for it. Looking further
  // afield would pick up the rows of whichever dropdown was open a moment ago.
  if (ownList) return [];
  // A list tied to the control by its id alone, with no roles and no ARIA link ("<id>-select-row-3":
  // Paylocity). Only for a control that names no list: one that does is answered above, or not yet open.
  if (!namesList && anchor.id) {
    const rows = Array.from(doc.querySelectorAll<HTMLElement>("[id*='-row-'], [id*='-option-']")).filter((o) => o.id.startsWith(`${anchor.id}-`) && !o.contains(anchor) && !isHidden(o) && !!text(o) && !stale?.has(o));
    if (rows.length) return rows;
  }
  // Menu rendered next to the control (react-select default)…
  // (Up through a web component's boundary too: its menu sits beside the component, not inside the input's own root.)
  const up = (n: HTMLElement): HTMLElement | null => n.parentElement ?? ((n.getRootNode() as ShadowRoot).host as HTMLElement | undefined) ?? null;
  for (let n: HTMLElement | null = up(anchor), d = 0; n && d < 6; n = up(n), d++) {
    const opts = pick(n);
    if (opts.length) return opts;
  }
  // …or portalled to <body> (Workday, Radix): take the last listbox / popup on the page.
  const lists = deepQueryAll(doc, "[role='listbox'], [data-automation-widget='wd-popup'], [class*='menu-portal' i]").filter((l) => !inOwnUi(l) && !isHidden(l));
  for (let i = lists.length - 1; i >= 0; i--) {
    const opts = pick(lists[i]);
    if (opts.length) return opts;
  }
  return [];
}

/**
 * Async typeaheads repaint as results arrive; wait until the list stops changing. `before` is what the list
 * showed before anything was typed: a search that has not come back yet still shows that, so it is not taken
 * for the answer until `patience` has passed. Oracle's City and Postal Code lists keep their first page of rows
 * ("A and M College, Brazos, TX", "00501, Holtsville, …") on screen while the search runs, and Kestrel chose
 * from those, found nothing, and left Atlanta and 30318 for the candidate (GCI, Subaru, 8 Nov 2026).
 */
async function settledOptions(anchor: HTMLElement, timeout: number, stale?: Set<HTMLElement>, before?: string, patience = 1800): Promise<HTMLElement[]> {
  let last = "";
  const start = Date.now();
  let stableSince = start;
  const end = start + timeout;
  let opts: HTMLElement[] = [];
  // Oracle's list says when a search found nothing: no need to wait out the rest.
  const none = () => !!byId(anchor, anchor.getAttribute("aria-controls") || "")?.querySelector(".cx-select__list-item--no-results");
  while (Date.now() < end) {
    opts = visibleOptions(anchor, stale);
    const sig = opts.map((o) => text(o)).join("|");
    if (sig !== last) { last = sig; stableSince = Date.now(); }
    else if (opts.length && Date.now() - stableSince >= 250 && (sig !== before || Date.now() - start >= patience)) break;
    else if (!opts.length && before !== undefined && Date.now() - stableSince >= 250 && none()) break;
    await sleep(60);
  }
  return opts;
}

/** What to type into a typeahead for a given key: short, distinctive, and what a person would type. */
function query(key: FieldKey, value: string): string {
  if (key === "location" || key === "city") return value.split(",")[0].trim();
  if (value === "yes" || value === "no" || value === "decline") return "";
  return value.length > 40 ? value.slice(0, 40) : value;
}

function chooseIndex(key: FieldKey, value: string, opts: HTMLElement[], typed: string): number {
  return chooseLabel(key, value, opts.map((o) => text(o)), typed);
}

/** Who this application is to. Some lists offer the employer itself as an answer ("How did you hear?" › "ACME.COM"). */
let employer = "";
export function setEmployer(name: string): void { employer = name; }

/** Where the candidate lives, for lists that name the same town in several states. */
let home = { region: "", state: "" };
/** The county of the row last chosen for the candidate's city or ZIP code ("30318, Atlanta, Fulton, GA" → Fulton), on this page. */
let county = "";
export function setHome(region: string, stateCode: string): void { home = { region: region.trim(), state: stateCode.trim() }; county = ""; }
export function homeCounty(): string { return county; }

/** Rows written "Town, County, ST" or "ZIP, Town, County, ST" (Oracle's address lists): the county, or "". */
function countyOf(label: string): string {
  const parts = label.split(",").map((p) => p.trim());
  return parts.length >= 3 && /^[A-Z]{2}$/.test(parts[parts.length - 1]) ? parts[parts.length - 2] : "";
}

function chooseLabel(key: FieldKey, value: string, labels: string[], typed: string): number {
  let idx = matchOption(key, value, labels, { employer });
  // Location / school typeaheads return "San Francisco, California, United States": accept the first hit that starts with what we typed.
  // A postal-code search answers "94107 San Francisco, CA" (Oracle's ZIP Code): the row that starts with the code.
  if (idx < 0 && typed && (key === "location" || key === "city" || key === "postal_code" || key === "school" || key === "edu_school" || key === "edu_field" || key === "field_of_study")) {
    const q = typed.toLowerCase();
    idx = labels.findIndex((l) => l.toLowerCase().startsWith(q));
  }
  // A town of that name in several states ("Atlanta, Cass, TX", "Atlanta, Fulton, GA"): the one in the candidate's
  // state, or none. A list's first "Atlanta" is not hers.
  if (idx >= 0 && (key === "city" || key === "location") && (home.state || home.region)) {
    const town = (typed || value.split(",")[0]).trim().toLowerCase();
    const parts = (l: string) => l.split(",").map((p) => p.trim().toLowerCase());
    const same = labels.map((l, i) => (parts(l)[0] === town && parts(l).length > 1 ? i : -1)).filter((i) => i >= 0);
    const inState = same.filter((i) => parts(labels[i]).slice(1).some((p) => p === home.state.toLowerCase() || p === home.region.toLowerCase()));
    const elsewhere = (i: number) => { const last = labels[i].split(",").pop()!.trim(); return /^[A-Z]{2}$/.test(last) && /^[A-Z]{2}$/.test(home.state) && last !== home.state; };
    // One town in several counties of her state ("Atlanta, Clayton, GA", "Atlanta, Fulton, GA"): the county of her ZIP
    // code, or none. The first one set Subaru's County to Clayton for a Fulton County address (8 Nov 2026).
    const counties = new Set(inState.map((i) => countyOf(labels[i]).toLowerCase()).filter(Boolean));
    const mine = counties.size > 1 ? inState.find((i) => !!county && countyOf(labels[i]).toLowerCase() === county.toLowerCase()) : inState[0];
    if (mine !== undefined) idx = mine;
    else if (inState.length > 1 || same.length > 1 || (same.includes(idx) && elsewhere(idx))) idx = -1;
  }
  return idx;
}

/** After a row is chosen for the candidate's city or ZIP: keep its county for a County list further down. */
export function notePlace(key: FieldKey, chosen: string): void {
  if (key === "city" || key === "postal_code") county = countyOf(chosen) || county;
}

function closePopup(anchor: HTMLElement): void {
  press(anchor, "Escape");
  blur(anchor);
}

/**
 * Empties what a list has chosen, as a person would: its own "Remove value for the … field" button (Oracle's cx-select
 * draws one beside a chosen value, id "<input id>-reset-button"), else Escape on the closed list, which Oracle's takes as
 * "remove" too. True once the box reads empty.
 */
export async function clearChoice(f: Field): Promise<boolean> {
  if (!readValue(f)) return true;
  const input = f.el as HTMLInputElement;
  const own = input.id ? input.ownerDocument.getElementById(`${input.id}-reset-button`) : null;
  const reset = own ?? input.closest(".input-row, .cx-select-container")?.querySelector<HTMLElement>("button[aria-label^='Remove value' i]") ?? null;
  if (reset && !isHidden(reset)) click(reset);
  else { focus(input); press(input, "Escape"); }
  return !!(await waitFor(() => !f.el.isConnected || !readValue(f), 1500));
}

/**
 * Ant Design select (Dayforce and many in-house career sites). Its options live in a virtual list
 * appended to <body>: only the rows in view exist, and the role="option" nodes it keeps for screen
 * readers cannot be clicked. So: open the list, narrow it by typing when the select is searchable,
 * otherwise walk it, then click the real row.
 */
async function writeAntSelect(f: Field, key: FieldKey, value: string): Promise<WriteResult> {
  const input = f.el as HTMLInputElement;
  const shell = input.closest(".ant-select") as HTMLElement;
  const doc = input.ownerDocument;
  const visibleLists = () => Array.from(doc.querySelectorAll<HTMLElement>(".ant-select-dropdown")).filter((d) => !d.classList.contains("ant-select-dropdown-hidden") && !isHidden(d));
  const rows = (d: HTMLElement) => Array.from(d.querySelectorAll<HTMLElement>(".ant-select-item-option")).filter((o) => !o.classList.contains("ant-select-item-option-disabled"));
  const label = (o: HTMLElement) => (o.getAttribute("title") || text(o)).trim();
  const shown = () => text(shell.querySelector(".ant-select-selection-item"));

  // The previous select's list is still on screen while it animates shut. Ours is the one that
  // appears after the click (or the one holding this input's own listbox id).
  const before = new Set(visibleLists());
  const own = () => (byId(input, input.getAttribute("aria-controls") || "")?.closest(".ant-select-dropdown") as HTMLElement | null) ?? null;
  focus(input);
  click((shell.querySelector(".ant-select-selector") as HTMLElement | null) ?? shell);
  let list = await waitFor(() => { const d = own() ?? visibleLists().find((x) => !before.has(x)); return d && !isHidden(d) && rows(d).length ? d : null; }, 2500);
  // Nothing new appeared: once the old lists have gone, whatever is open is ours.
  if (!list) { await sleep(300); const open = visibleLists(); list = open.length === 1 && rows(open[0]).length ? open[0] : null; }
  if (!list) { closePopup(input); return fail("The dropdown did not open"); }

  const menu = list;
  const holder = menu.querySelector<HTMLElement>(".rc-virtual-list-holder");
  // Rows are only missing when the list is virtual: taller than its window *and* rendering fewer rows than fit that height.
  const scrolls = !!holder && holder.scrollHeight > holder.clientHeight + 4 && rows(menu).length * 24 < holder.scrollHeight;
  const find = (typed: string) => { const r = rows(menu); const i = chooseLabel(key, value, r.map(label), typed); return i >= 0 ? r[i] : null; };
  // Every row is on screen: choose among them. Otherwise a near-miss in view could beat the right row further down.
  let target = scrolls ? null : find("");
  if (!target && scrolls && !input.readOnly) {
    const typed = query(key, value);
    if (typed) {
      typeKeys(input, typed);
      await sleep(400);
      target = find(typed);
      if (!target) { setNativeValue(input, ""); fire(input, "input"); await sleep(200); }
    }
  }
  if (!target && scrolls && holder) {
    const at = new Map<string, number>();
    const stride = Math.max(64, holder.clientHeight - 64);
    for (let top = 0, guard = 0; guard < 400; top += stride, guard++) {
      holder.scrollTop = top;
      fire(holder, "scroll");
      await sleep(50);
      for (const r of rows(menu)) if (!at.has(label(r))) at.set(label(r), top);
      if (top + holder.clientHeight >= holder.scrollHeight) break;
    }
    const labels = [...at.keys()];
    const i = chooseLabel(key, value, labels, "");
    if (i >= 0) {
      holder.scrollTop = at.get(labels[i])!;
      fire(holder, "scroll");
      await sleep(80);
      target = rows(menu).find((r) => label(r) === labels[i]) ?? null;
    }
  }
  if (!target) { closePopup(input); return fail("No option matches your saved answer", true); }
  const chosen = label(target);
  click(target);
  const got = await waitFor(() => shown(), 1000);
  if (!got) closePopup(input);
  return got ? { ok: true, shown: got } : fail(`Could not select "${chosen}"`);
}

async function writeCombobox(f: Field, key: FieldKey, value: string): Promise<WriteResult> {
  const input = f.el as HTMLInputElement;
  if (input.closest(".ant-select")) return writeAntSelect(f, key, value);
  const control = (input.closest("[class*='control' i]") as HTMLElement | null) ?? input;
  const stale = optionsOnScreen(input.ownerDocument);
  focus(input);
  let typed = "";
  // What opens the list varies: a click on the surrounding control (react-select), on the input
  // itself (SuccessFactors), or the down arrow. Lists that only appear once you type come next.
  let opts: HTMLElement[] = [];
  const openers = [() => click(control), ...(control === input ? [] : [() => click(input)]), () => press(input, "ArrowDown")];
  for (let n = 0; n < openers.length && !opts.length; n++) {
    openers[n]();
    opts = await waitFor(() => { const o = visibleOptions(input, stale); return o.length ? o : null; }, n === 0 ? 700 : 450) ?? [];
  }
  let idx = opts.length && opts.length <= 80 ? chooseIndex(key, value, opts, "") : -1;
  // What the list offered before anything was typed into it: that, not what a search left, is what the caller is told.
  const offered = opts.length <= 80 ? opts.map((o) => text(o)) : [];

  if (idx < 0) {
    typed = query(key, value);
    if (typed) {
      const before = opts.map((o) => text(o)).join("|");
      typeKeys(input, typed);
      // Oracle's lists (cx-select) search after a half-second pause and a redraw that Chrome holds back in a background
      // tab, their first page on screen all the while: Subaru's Postal Code was read off that page, before its search
      // had begun, and 30318 was "not one of the options" (8 Nov 2026). They are given longer.
      const slow = input.classList.contains("cx-select-input");
      opts = await settledOptions(input, slow ? 9000 : 3500, stale, opts.length ? before : undefined, slow ? 5000 : undefined);
      // A list that is always on screen (no popup at all) was there before we started: use it after all.
      if (!opts.length && stale.size) opts = await settledOptions(input, 300);
      idx = chooseIndex(key, value, opts, typed);
    } else if (opts.length) {
      // Nothing to type for a yes / no answer. A list that fetches its rows (SuccessFactors) may have
      // shown only the first of them: let it finish, then look once more.
      opts = await settledOptions(input, 2000, stale);
      idx = opts.length <= 80 ? chooseIndex(key, value, opts, "") : -1;
    }
  }
  if (idx < 0) {
    note(input, opts.length ? "no match" : "no options", opts);
    if (typed) { setNativeValue(input, ""); fire(input, "input"); }
    closePopup(input);
    return fail(opts.length || offered.length ? "No option matches your saved answer" : "The list did not load any options", true, offered.length ? offered : opts.map((o) => text(o)));
  }
  const chosen = text(opts[idx]);
  click(opts[idx]);
  notePlace(key, chosen);
  await sleep(80);
  const shown = readValue(f, chosen);
  if (shown) return { ok: true, shown };
  // Some kits commit on Enter rather than click.
  press(input, "Enter");
  await sleep(80);
  return readValue(f, chosen) ? { ok: true, shown: readValue(f, chosen) } : fail(`Could not select "${chosen}"`);
}

/** The same choice made through the component's own handler, for a menu that will not open here. */
async function pickWithoutMenu(f: Field, key: FieldKey, value: string, bridge?: Bridge): Promise<WriteResult | null> {
  if (!bridge?.reactItems || !bridge.reactPick) return null;
  const uid = f.el.getAttribute("data-kestrel-id") || f.uid;
  const items = await bridge.reactItems(uid);
  if (!items?.length) return null;
  const idx = chooseLabel(key, value, items, "");
  if (idx < 0) return fail("No option matches your saved answer", true, items);
  if (!(await bridge.reactPick(uid, items[idx]))) return null;
  const shown = await waitFor(() => { const v = readValue(f); return v && v.toLowerCase().includes(items[idx].toLowerCase()) ? v : null; }, 1000);
  return { ok: true, shown: shown || items[idx] };
}

/**
 * iCIMS's own dropdown (its script/common/icimsDropdown.js): a link standing in for a hidden <select>, opened by a mousedown
 * on it, with a search box over a list of rows that the server fills as you type (li.result-selectable); a click on a row
 * chooses it. The rows sit in a container that names them as its own (aria-owns), which the general path reads as another
 * control's list: it never saw them ("The dropdown did not open": IDEMIA's Country and State/Province, 8 Nov 2026).
 */
async function writeIcimsDropdown(f: Field, key: FieldKey, value: string): Promise<WriteResult> {
  const btn = f.el;
  const doc = btn.ownerDocument;
  const list = doc.getElementById(`${btn.id.replace(/_icimsDropdown$/, "")}_dropdown-results`);
  const search = (doc.getElementById(`${btn.id}_ctnr`) ?? btn.nextElementSibling)?.querySelector<HTMLInputElement>("input.dropdown-search") ?? null;
  if (!list) return fail("The dropdown did not open");
  const open = () => btn.getAttribute("aria-expanded") === "true";
  const shut = () => { if (open()) doc.body.dispatchEvent(new (doc.defaultView as unknown as { MouseEvent: typeof MouseEvent }).MouseEvent("mousedown", { bubbles: true, cancelable: true })); };
  const rows = () => Array.from(list.querySelectorAll<HTMLElement>("li.result-selectable")).filter((r) => !isPlaceholder(text(r)));
  const labels = () => rows().map((r) => text(r)).join("|");
  if (!open()) click(btn);
  // The first page of rows comes from the server.
  let opts = (await waitFor(() => (rows().length ? rows() : null), 3000)) ?? [];
  let idx = chooseIndex(key, value, opts, "");
  // Not among the first rows (a long list comes 25 at a time): search for it, as a person would.
  const q = query(key, value);
  if (idx < 0 && search && /[\p{L}\p{N}]/u.test(q)) {
    const before = labels();
    search.value = q;
    fire(search, "input");
    keyEvent(search, "keyup", q.slice(-1));
    await waitFor(() => labels() !== before, 3500);
    opts = (await waitFor(() => (rows().length ? rows() : null), 1500)) ?? [];
    idx = chooseIndex(key, value, opts, q);
  }
  if (idx < 0) { note(btn, "no match", opts); shut(); return fail("No option matches your saved answer", true, opts.map((o) => text(o))); }
  const chosen = text(opts[idx]);
  click(opts[idx]);
  const shown = await waitFor(() => readValue(f, chosen), 1500);
  shut();
  return shown ? { ok: true, shown } : fail(`Could not select "${chosen}"`);
}

async function writeListboxButton(f: Field, key: FieldKey, value: string, bridge?: Bridge): Promise<WriteResult> {
  const btn = f.el;
  if (btn.matches(ICIMS_DROPDOWN)) return writeIcimsDropdown(f, key, value);
  focus(btn);
  // Kits differ in what opens them: a full pointer sequence, a bare click (one that toggles on both
  // mousedown and click would open and shut again), or the keyboard.
  let opts: HTMLElement[] | null = null;
  const stale = optionsOnScreen(btn.ownerDocument);
  for (const open of [() => click(btn), () => btn.click(), () => press(btn, "Enter"), () => press(btn, "ArrowDown"), () => press(btn, " ")]) {
    open();
    opts = await waitFor(() => { const o = visibleOptions(btn, stale); return o.length ? o : null; }, 700);
    if (opts) break;
    // Open but still fetching its rows (a state list that depends on the country): wait, do not toggle it shut.
    const popup = byId(btn, btn.getAttribute("data-menu-id") || btn.getAttribute("aria-controls") || "");
    if (btn.getAttribute("aria-expanded") === "true" || (popup && !isHidden(popup))) {
      opts = await waitFor(() => { const o = visibleOptions(btn, stale); return o.length ? o : null; }, 2500);
      break;
    }
  }
  if (!opts) {
    note(btn, "did not open", []);
    closePopup(btn);
    return (await pickWithoutMenu(f, key, value, bridge)) ?? fail("The dropdown did not open");
  }
  const idx = chooseIndex(key, value, opts, "");
  if (idx < 0) { note(btn, "no match", opts); closePopup(btn); return fail("No option matches your saved answer", true, opts.map((o) => text(o))); }
  const chosen = text(opts[idx]);
  click(opts[idx]);
  const shown = await waitFor(() => readValue(f, chosen), 800);
  return shown ? { ok: true, shown } : fail(`Could not select "${chosen}"`);
}

/** Search terms to try in a prompt field, most specific first ("Company careers page" → "Company careers" → "Company"). */
function promptQueries(value: string, key?: FieldKey): string[] {
  const words = value.trim().split(/\s+/);
  const out = [value.trim()];
  // "Faculty of Management Studies (FMS), University of Delhi": a school list names the university. Searched by its
  // first words, Copeland's list offered "Adam Mickiewicz University Faculty of Theology" and the school was left (8 Nov 2026).
  if (key === "edu_school" || key === "school") {
    for (const part of value.split(/\s*,\s*/).slice(1).reverse()) if (part.length >= 4 && !out.includes(part)) out.push(part);
  }
  for (const n of [3, 2, 1]) {
    const q = words.slice(0, n).join(" ");
    if (n < words.length && q.length >= 4 && !out.includes(q)) out.push(q);
  }
  return out;
}

const sharesWord = (a: string, b: string) => {
  const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
  const wb = words(b);
  return [...words(a)].some((w) => wb.has(w));
};

async function writeMultiselect(f: Field, key: FieldKey, value: string, bridge?: Bridge): Promise<WriteResult> {
  const input = f.members[0] as HTMLInputElement;
  // A pill already there is not this search's answer. Workday sets Country Phone Code from the browser's locale, and its
  // "India (+91)" was read as the form's pick for "United States": failed wherever it was not already +1 (Caris, Collectors
  // Universe, Cohesity, 8 Nov 2026). Cleared first, as a person would; where it will not clear, only a new pick counts.
  if (readValue(f)) {
    for (const x of Array.from(f.el.querySelectorAll<HTMLElement>("[data-automation-id='DELETE_charm']"))) click(x);
    await waitFor(() => !readValue(f), 1500);
  }
  const was = readValue(f);
  const selected = () => { const v = readValue(f); return v !== was ? v : ""; };
  const rows = () => promptRows(f.el) ?? visibleOptions(f.el);
  const labelsOf = (list: HTMLElement[]) => list.map((o) => text(o));
  const settled = () => selected() || (rows().length ? "options" : null);
  const settledRows = async (timeout: number) => (promptRows(f.el) ? (await waitFor(() => { const r = rows(); return r.length ? r : null; }, timeout)) ?? [] : settledOptions(f.el, timeout));
  let sawOptions = false;
  let offered: string[] = [];

  const here = () => labelsOf(rows()).join("|");
  /** The click took: a pill, or another list in place of the one clicked in. */
  const moved = (from: string) => !!selected() || (rows().length > 0 && here() !== from);
  /**
   * Click a row. The label is not always what takes the click: in the second level of Myhrabc's "How Did You Hear
   * About Us?" a click on the name changed nothing and Kestrel gave up, "Could not select the option" (8 Nov 2026).
   * So, when nothing happens, its row, its radio, then the list item. A branch fetches its rows: given time to come.
   */
  const activate = async (row: HTMLElement, from: string): Promise<boolean> => {
    const parts = rowParts(row);
    for (let n = 0; n < parts.length; n++) {
      if (n > 0 && !parts[n].isConnected) break;
      click(parts[n]);
      if (await waitFor(() => moved(from), n === 0 ? 2500 : 1200)) return true;
    }
    return !!(await waitFor(() => moved(from), 2500));
  };
  /** Workday keeps a prompt's list open after Escape (its "No Items." too, which hides the list behind it); a click outside closes it. */
  const popups = () => deepQueryAll<HTMLElement>(input.ownerDocument, "[data-automation-widget='wd-popup']").filter((p) => !isHidden(p) && !inOwnUi(p));
  const shut = async () => {
    closePopup(input);
    if (rows().length || popups().length) { click(input.ownerDocument.body); await waitFor(() => !rows().length && !popups().length, 800); }
  };
  const open = async (): Promise<HTMLElement[] | null> => {
    focus(input);
    click(input);
    let top = await waitFor(() => { const r = rows(); return r.length ? r : null; }, 1200);
    if (!top) {
      const icon = f.el.querySelector<HTMLElement>("[data-automation-id='promptIcon'], [data-automation-id='promptSearchButton']");
      if (icon) { click(icon); top = await waitFor(() => { const r = rows(); return r.length ? r : null; }, 1500); }
    }
    return top;
  };

  /**
   * Click a row. On some prompts that chooses it; on others the row is a branch ("Website") and a
   * second list opens inside it: follow the answer down. Null when the click changed nothing.
   */
  const take = async (level: HTMLElement[], idx: number): Promise<WriteResult | null> => {
    for (let depth = 1; depth <= 3; depth++) {
      const from = labelsOf(level).join("|");
      const went = await activate(level[idx], from);
      if (selected()) { const shown = selected(); closePopup(input); return { ok: true, shown }; }
      level = rows();
      const labels = labelsOf(level);
      if (!went || !level.length || labels.join("|") === from) return null;
      offered = labels;
      idx = chooseLabel(key, value, labels, "");
      // Inside the right branch, a lone leaf is the answer whatever it is called.
      if (idx < 0 && labels.length === 1) idx = 0;
      note(input, `inside the branch, level ${depth + 1}${idx >= 0 ? `: taking "${labels[idx]}"` : ""}`, level);
      if (idx < 0) { closePopup(input); return fail("No option matches your saved answer", true, labels); }
    }
    return null;
  };

  /**
   * The answer is a level down, under a branch that does not say so: "Job Board" › "LinkedIn" (Adobe, Blue Origin), where
   * the first level of "How Did You Hear About Us?" is all branches. Each likely branch is opened and its rows read; the
   * answer is taken only under its own name (never a branch's "Other"), and the list is put back between tries.
   */
  const lookInside = async (top: HTMLElement[]): Promise<WriteResult | null> => {
    if (key !== "how_heard") return null;
    const first = labelsOf(top);
    const leafOnly = (r: HTMLElement) => !!(r.closest<HTMLElement>(LEAF) ?? r).querySelector(TICK);
    const ranked = top.map((r, i) => ({ label: first[i], rank: leafOnly(r) ? 2 : SOURCE_BRANCH.test(first[i]) ? 0 : opensBranch(r) ? 1 : 2 }))
      .filter((b) => b.rank < 2 && !OTHER_ROW.test(b.label)).sort((a, b) => a.rank - b.rank).slice(0, 6);
    const root = first.join("|");
    const backToTop = async (): Promise<HTMLElement[] | null> => {
      if (here() === root) return rows();
      const back = deepQueryAll<HTMLElement>(input.ownerDocument, "[data-automation-id='backButton']").find((b) => !isHidden(b) && !inOwnUi(b));
      if (back) { click(back); if (await waitFor(() => here() === root, 1500)) return rows(); }
      await shut();
      const again = await open();
      return again && labelsOf(again).join("|") === root ? again : null;
    };
    for (const b of ranked) {
      const level = await backToTop();
      const row = level?.find((r) => text(r) === b.label);
      if (!row) break;
      if (!(await activate(row, root))) continue;
      if (selected()) {
        // An answer of its own, not a branch: taken back, as a person would.
        for (const x of Array.from(f.el.querySelectorAll<HTMLElement>("[data-automation-id='DELETE_charm']"))) click(x);
        await waitFor(() => !selected(), 1500);
        if (selected()) return fail(`The form picked "${selected()}" — check it`);
        continue;
      }
      const kids = rows();
      const labels = labelsOf(kids);
      const idx = chooseLabel(key, value, labels, "");
      note(input, `looking inside "${b.label}"${idx >= 0 ? `: taking "${labels[idx]}"` : ""}`, kids);
      if (idx < 0 || (OTHER_ROW.test(labels[idx]) && !OTHER_ROW.test(value))) continue;
      const r = await take(kids, idx);
      if (r?.ok) return r;
    }
    await shut();
    return null;
  };

  for (const q of promptQueries(value, key)) {
    focus(input);
    setNativeValue(input, q);
    fire(input, "input");
    press(input, "Enter");
    let state = await waitFor(settled, 1200);
    if (!state && bridge && (await bridge.reactKey(input.getAttribute("data-kestrel-id") || f.uid, "Enter", q))) state = await waitFor(settled, 1500);

    // A single hit selects itself. Keep it only if it plausibly is what we meant.
    if (selected()) {
      if (sharesWord(selected(), value)) return { ok: true, shown: selected() };
      return fail(`The form picked "${selected()}" — check it`);
    }
    const opts = state ? await settledRows(800) : [];
    sawOptions ||= opts.length > 0;
    if (opts.length) offered = labelsOf(opts);
    note(input, `searched "${q}"`, opts);
    const idx = chooseIndex(key, value, opts, q);
    if (idx >= 0) {
      const r = await take(opts, idx);
      if (r) return r;
      // A search result that would not take a click (a branch, listed among the results): walk the list instead.
      if (selected()) return fail(`The form picked "${selected()}" — check it`);
      break;
    }
    closePopup(input);
  }
  await shut();
  setNativeValue(input, "");
  fire(input, "input");

  // Searching found nothing. Some prompts are a short menu to walk instead: open it without a query.
  const top = await open();
  if (top) {
    sawOptions = true;
    const first = labelsOf(top);
    offered = first;
    const idx = chooseLabel(key, value, first, "");
    // "Other" is the answer only when no branch holds the real one.
    const other = idx >= 0 && OTHER_ROW.test(first[idx]) && !OTHER_ROW.test(value);
    note(input, `browsing${idx >= 0 ? `: taking "${first[idx]}"` : ""}`, top);
    if (idx >= 0 && !other) {
      const r = await take(top, idx);
      if (r) return r;
    } else {
      const inside = await lookInside(top);
      if (inside) return inside;
      const again = other ? await open() : null;
      const row = again?.find((r) => text(r) === first[idx]);
      if (again && row) {
        const r = await take(again, again.indexOf(row));
        if (r) return r;
      }
      offered = first;
    }
  }
  await shut();
  return fail(sawOptions ? "No option matches your saved answer" : "No results for this value", true, offered);
}

/** A Workday prompt row: menuItem › promptLeafNode › promptOption, and a chevron beside a row that opens a list of its own. */
const LEAF = "[data-automation-id='promptLeafNode']";
const TICK = "[data-automation-id='radioBtn'], [data-automation-id='checkboxPanel'], input[type='radio'], input[type='checkbox']";

/** The parts of a prompt row a click can land on, its label first. */
function rowParts(row: HTMLElement): HTMLElement[] {
  const leaf = row.closest<HTMLElement>(LEAF) ?? row;
  const parts = [row, leaf, leaf.querySelector<HTMLElement>(TICK), leaf.parentElement?.closest<HTMLElement>("[role='option'], [data-automation-id='menuItem']") ?? null];
  return parts.filter((p, i): p is HTMLElement => !!p && parts.indexOf(p) === i);
}

/** A row drawn with a chevron and no radio opens a list of its own. (Some branches have no chevron: Blue Origin's "Job Sites".) */
function opensBranch(row: HTMLElement): boolean {
  const leaf = row.closest<HTMLElement>(LEAF) ?? row;
  return !!leaf.querySelector("[class*='chevron' i], [data-automation-id*='chevron' i]") && !leaf.querySelector(TICK);
}

/** Branches of a "How did you hear?" list that hold the sites themselves: "Job Board" › "LinkedIn", "Social Media" › "LinkedIn". */
const SOURCE_BRANCH = /\b(job ?(boards?|sites?|search(es)?|postings?)|online|internet|social|media|advertis\w*|digital)\b/i;

/**
 * A Workday prompt that collects several picks ("Professional Skills"): each value is searched and its
 * matching row taken, one after another. A value with no row of its own name is skipped, never swapped
 * for a near miss. Values already chosen are left as they are.
 */
export async function writePromptList(f: Field, values: string[], max: number, bridge?: Bridge): Promise<WriteResult> {
  const input = f.members[0] as HTMLInputElement;
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim();
  const chips = () => Array.from(f.el.querySelectorAll("[data-automation-id='selectedItem'], [data-automation-id='promptSelectionLabel']")).map((i) => text(i)).filter(Boolean);
  const rows = () => promptRows(f.el) ?? visibleOptions(f.el);
  const chosen = new Set(chips().map(norm));
  let added = 0;
  const offered: string[] = [];
  for (const value of values) {
    if (added >= max) break;
    if (!value.trim() || chosen.has(norm(value))) continue;
    const before = chips().length;
    // The rows of the last search can linger while this one loads: only a different list is this search's answer.
    const stale = rows().map((o) => text(o)).join("|");
    const answered = () => chips().length > before || (() => { const r = rows(); return r.length > 0 && r.map((o) => text(o)).join("|") !== stale; })() || null;
    focus(input);
    setNativeValue(input, value);
    fire(input, "input");
    press(input, "Enter");
    let state = await waitFor(answered, 3000);
    if (!state && bridge && (await bridge.reactKey(input.getAttribute("data-kestrel-id") || f.uid, "Enter", value))) state = await waitFor(answered, 3000);
    if (chips().length === before && state) {
      await sleep(300); // the list fills in as results arrive
      const opts = rows();
      const labels = opts.map((o) => text(o));
      offered.push(...labels.slice(0, 5));
      // The row of the same name, or the same name with a note after it ("Python (Programming Language)").
      let idx = labels.findIndex((l) => norm(l) === norm(value));
      if (idx < 0) idx = labels.findIndex((l) => norm(l.replace(/\s*\([^)]*\)\s*$/, "")) === norm(value));
      note(input, `searched "${value}"${idx >= 0 ? `: taking "${labels[idx]}"` : ": no row of that name"}`, opts);
      if (idx >= 0) {
        click(opts[idx]);
        await waitFor(() => chips().length > before || null, 2000);
      }
    }
    if (chips().length > before) { added++; chosen.add(norm(value)); }
    setNativeValue(input, "");
    fire(input, "input");
    closePopup(input);
    await sleep(150);
  }
  // Workday keeps a prompt's list open after Escape; a click outside it closes it, so it never shows under the next control.
  if (rows().length) { click(input.ownerDocument.body); await sleep(200); }
  const shown = chips().join("; ");
  if (added) return { ok: true, shown };
  return fail(shown ? "Already chosen" : "None of your skills are on this list", true, offered);
}

/** Education lists: when the candidate's school, degree or field is not on the list, its "Other" row is the answer. */
const OTHER_OK: ReadonlySet<FieldKey> = new Set<FieldKey>(["school", "edu_school", "degree", "edu_degree", "field_of_study", "edu_field"]);
const OTHER_ROW = /^\s*(other|others|not listed|school not listed|not on (the |this )?list|none of the above)\b/i;
/** The list's own word for "Other", when it showed its rows. */
const otherRow = (labels: string[]) => labels.find((l) => OTHER_ROW.test(l));

export async function writeChoice(f: Field, key: FieldKey, value: string, bridge?: Bridge): Promise<WriteResult> {
  const r = await writeChoiceOnce(f, key, value, bridge);
  if (r.ok || !r.noMatch || !OTHER_OK.has(key) || !value.trim() || OTHER_ROW.test(value)) return r;
  // Not on this employer's list: choose its "Other" row. A search-only list shows no rows until searched, so search for it.
  const seen = r.options?.length ? r.options : f.options;
  const tries = otherRow(seen ?? []) ? [otherRow(seen)!] : f.kind === "multiselect" || f.kind === "combobox" ? ["Other", "Not Listed"] : [];
  for (const label of tries) {
    const o = await writeChoiceOnce(f, key, label, bridge);
    if (o.ok && OTHER_ROW.test(o.shown)) return o;
  }
  return r;
}

async function writeChoiceOnce(f: Field, key: FieldKey, value: string, bridge?: Bridge): Promise<WriteResult> {
  switch (f.kind) {
    case "select": {
      const sel = f.el as unknown as HTMLSelectElement;
      // Never "match" the placeholder row.
      const usable = f.options.map((o, i) => ((i === 0 && isPlaceholder(o)) || !sel.options[i].value ? "" : o));
      const idx = matchOption(key, value, usable);
      if (idx < 0) return fail("No option matches your saved answer", true);
      focus(sel);
      setNativeValue(sel, sel.options[idx].value);
      sel.selectedIndex = idx;
      fire(sel, "input");
      fire(sel, "change");
      blur(sel);
      return sel.selectedIndex === idx ? { ok: true, shown: f.options[idx] } : fail("The page did not keep the selection");
    }
    case "radio": {
      const idx = matchOption(key, value, f.options);
      if (idx < 0) return fail("No option matches your saved answer", true);
      const input = f.members[idx] as HTMLInputElement;
      // A re-render may swap the node we clicked for a fresh one; read the state from whichever is live.
      const checked = () => {
        if (input.isConnected) return input.checked;
        const twin = deepQueryAll<HTMLInputElement>(input.ownerDocument, "input[type='radio']").find((r) => r.name === input.name && r.value === input.value);
        return !!twin?.checked;
      };
      if (!checked()) input.click();
      await sleep(40);
      if (!checked() && input.isConnected) {
        // Custom radios keep their handler on the label / wrapper rather than the hidden input.
        const proxy = (input.closest("label") ?? (input.id ? byId(input, `label-${input.id}`) : null) ?? input.ownerDocument.querySelector(`label[for="${input.id}"]`) ?? input.parentElement) as HTMLElement | null;
        if (proxy) { click(proxy); await sleep(40); }
      }
      return checked() ? { ok: true, shown: f.options[idx] } : fail("The page did not keep the selection");
    }
    case "button_group": {
      const idx = matchOption(key, value, f.options);
      if (idx < 0) return fail("No option matches your saved answer", true);
      click(f.members[idx]);
      await sleep(40);
      const shown = readValue(f);
      // Not every kit exposes pressed state; trust the click when there is nothing to read.
      return shown || !f.members.some((b) => b.hasAttribute("aria-pressed")) ? { ok: true, shown: shown || f.options[idx] } : fail("The page did not keep the selection");
    }
    case "checkbox_group": {
      // Used for "check one" groups (the CC-305 disability form): pick exactly one box.
      const idx = matchOption(key, value, f.options);
      if (idx < 0) return fail("No option matches your saved answer", true);
      const box = f.members[idx] as HTMLInputElement;
      if (!box.checked) box.click();
      await sleep(20);
      return box.checked ? { ok: true, shown: f.options[idx] } : fail("The page did not keep the selection");
    }
    case "combobox":
      return writeCombobox(f, key, value);
    case "listbox_button":
      return writeListboxButton(f, key, value, bridge);
    case "multiselect":
      return writeMultiselect(f, key, value, bridge);
    default:
      return fail("Not a choice control");
  }
}

/** Ticks the members of a checkbox group whose labels match the remembered "A; B" answer. */
export async function writeCheckboxGroup(f: Field, answer: string): Promise<WriteResult> {
  const wanted = answer.split(/\s*;\s*/).filter(Boolean);
  const hit: string[] = [];
  for (const w of wanted) {
    const idx = matchOption("custom", w, f.options);
    if (idx < 0) continue;
    const box = f.members[idx] as HTMLInputElement;
    if (!box.checked) box.click();
    hit.push(f.options[idx]);
  }
  await sleep(20);
  return hit.length ? { ok: true, shown: hit.join("; ") } : fail("None of the options match your saved answer", true);
}

export async function writeCheckbox(f: Field, checked: boolean): Promise<WriteResult> {
  const el = f.el as HTMLInputElement;
  if (el.checked !== checked) el.click();
  await sleep(20);
  return el.checked === checked ? { ok: true, shown: checked ? "checked" : "" } : fail("The page did not keep the checkbox");
}

// ---- dates ----------------------------------------------------------------

/**
 * Workday's date (MM/DD/YYYY or MM/YYYY) takes the date when focus leaves the whole group, and checks it there: a part left
 * on its own (a blur after each part, where the click's focus never landed in the group) handed it "12", then "12-01",
 * each refused as an invalid date and written back over the parts (the year box took "12"), so the date was empty at
 * Save and Continue: "The field What is your desired start date? is required and must have a value" (Thyssenkrupp,
 * Cambium Learning, 8 Nov 2026). Every part is typed first, then the group is left once, with the whole date in it.
 */
export async function writeDateParts(f: Field, date: { year: string; month: string; day?: string }, bridge?: Bridge): Promise<WriteResult> {
  const role = (m: HTMLElement) => `${m.getAttribute("aria-label") || ""} ${m.getAttribute("data-automation-id") || ""} ${m.getAttribute("placeholder") || ""}`.toLowerCase();
  const parts = f.members as HTMLInputElement[];
  const want = (part: HTMLInputElement) => { const r = role(part); return /month|\bmm\b/.test(r) ? date.month : /day|\bdd\b/.test(r) ? (date.day ?? "01") : /year|yyyy/.test(r) ? date.year : ""; };
  const got = (part: HTMLInputElement) => (part.value || part.getAttribute("aria-valuenow") || "").replace(/^0+/, "");
  const holds = (part: HTMLInputElement) => !want(part) || got(part) === want(part).replace(/^0+/, "");
  for (const part of parts) {
    const v = want(part);
    if (!v) continue;
    typeKeys(part, v);
    await sleep(20);
    if (!holds(part)) {
      if (bridge) await bridge.reactSet(part.getAttribute("data-kestrel-id") || "", v);
      if (!holds(part)) { setText(part, v); await sleep(20); }
    }
    if (!holds(part)) return fail("The date field did not keep the value");
  }
  // Leave the group once: from the part that holds focus now (Workday moves it along as each part fills), else the last.
  const active = f.el.ownerDocument.activeElement as HTMLElement | null;
  blur(active && f.el.contains(active) ? active : parts[parts.length - 1]);
  await sleep(40);
  if (!parts.every(holds)) return fail("The date field did not keep the whole date");
  return { ok: true, shown: readValue(f) };
}

// ---- files ----------------------------------------------------------------

export async function writeFile(f: Field, file: File, bridge?: Bridge): Promise<WriteResult> {
  const input = f.el as HTMLInputElement;
  const accept = (input.getAttribute("accept") || "").toLowerCase();
  const ext = "." + (file.name.split(".").pop() || "").toLowerCase();
  // Some forms list bare extensions ("doc,docx,pdf") where the attribute calls for ".pdf".
  if (accept && !accept.split(",").some((a) => { const raw = a.trim(); const t = /^[a-z0-9]+$/.test(raw) ? `.${raw}` : raw; return t === ext || t === file.type || t === "*/*" || (t.endsWith("/*") && file.type.startsWith(t.slice(0, -1))); })) {
    return fail(`This field does not accept ${ext} files`);
  }
  const DT = (input.ownerDocument.defaultView as unknown as { DataTransfer?: typeof DataTransfer }).DataTransfer;
  if (!DT) return fail("File attach is not supported in this browser");
  const dt = new DT();
  dt.items.add(file);
  input.files = dt.files;
  fire(input, "input");
  fire(input, "change");
  await sleep(50);
  if (input.files?.length) return { ok: true, shown: file.name };
  // Taken and cleared? Give the upload a moment to show the file's name before trying any other way,
  // or the same file goes up twice.
  if (await waitFor(() => uploaded(input, file.name), 4000, 150)) return { ok: true, shown: file.name };
  if (bridge) await bridge.reactFiles(f.uid);
  // An upload can take its time on a slow line; the name appearing is the only receipt there is.
  return input.files?.length || (await waitFor(() => uploaded(input, file.name), 9000, 200)) ? { ok: true, shown: file.name } : fail("The page did not accept the file");
}
