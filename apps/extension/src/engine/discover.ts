import { sectionKind, type SectionKind } from "@kestrel/shared";
import { byId, cssEscape, deepQueryAll, inOwnUi, isHidden, text, uid } from "./dom";

/**
 * Field discovery: turn whatever markup an ATS renders into a flat list of
 * logical fields, each with a human label. Everything downstream (classify,
 * resolve, fill, report) works on this list, so ATS-specific knowledge is
 * concentrated here and in drivers.ts.
 */

export type FieldKind =
  | "text" | "textarea" | "select" | "radio" | "checkbox" | "checkbox_group" | "file"
  | "combobox"        // input[role=combobox] — react-select, Ashby/Greenhouse typeaheads
  | "listbox_button"  // button[aria-haspopup=listbox] — Workday dropdowns
  | "multiselect"     // Workday prompt search (school, field of study, source)
  | "date_parts"      // separate month / day / year inputs
  | "button_group";   // Ashby yes/no buttons

export interface Field {
  uid: string;
  kind: FieldKind;
  /** Primary element: the control, or the container for grouped kinds. */
  el: HTMLElement;
  /** Radio / checkbox members, button-group buttons, or date part inputs. */
  members: HTMLElement[];
  /** Static option labels (select, radio, checkbox_group, button_group). */
  options: string[];
  label: string;
  required: boolean;
  name: string;
  id: string;
  autocomplete: string;
  inputType: string;
  maxLength: number | null;
  section: { kind: SectionKind; index: number; heading: string } | null;
  /** Nearest heading above the control ("Resume/CV"), for controls whose own label is generic. */
  context: string;
}

const LABELISH = [
  "label", "legend",
  "[data-automation-id*='label' i]", "[data-automation-id='formLabel']",
  "[class*='label' i]", "[class*='question' i]", "[class*='field-title' i]", "[class*='fieldTitle' i]",
  "h2", "h3", "h4", "h5", "h6",
].join(",");

const SKIP_INPUT_TYPES = new Set(["hidden", "submit", "button", "reset", "image", "password", "range", "color"]);

function cleanLabel(s: string): string {
  // Lever and others append validation / helper copy after the required marker; keep what precedes it.
  const cut = s.replace(/\s+/g, " ").split(/\s*✱/)[0];
  return cut.replace(/\s*\*\s*$/, "").replace(/\s*\(required\)\s*$/i, "").trim();
}

/** A wrapping <label> often holds the control plus helper text; prefer its dedicated label node. */
function wrappingLabel(el: HTMLElement): string {
  const l = el.closest("label");
  if (!l) return "";
  const inner = Array.from(l.querySelectorAll("[class*='label' i], [class*='title' i]")).find((c) => !c.contains(el) && text(c));
  return inner ? text(inner) : ownText(l, [el]);
}

function labelledBy(el: Element): string {
  const ids = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
  const parts = ids
    .map((id) => byId(el, id))
    // react-select and Workday include the *value* element in aria-labelledby; ignore anything inside the control.
    .filter((n): n is HTMLElement => !!n && !el.contains(n) && !n.contains(el))
    .map((n) => text(n))
    .filter(Boolean);
  return parts.length ? parts[0] : "";
}

function labelFor(el: Element): string {
  const id = el.getAttribute("id");
  if (!id) return "";
  const root = el.getRootNode() as ParentNode;
  let lab: Element | null = null;
  try { lab = root.querySelector(`label[for="${cssEscape(id)}"]`); } catch { /* odd ids */ }
  return lab ? text(lab) : "";
}

/** Text of `el` minus the text of any controls / option labels nested in it. */
function ownText(el: Element, exclude: Element[]): string {
  let t = text(el);
  for (const x of exclude) {
    if (el.contains(x)) {
      const xt = text(x);
      if (xt) t = t.replace(xt, " ");
    }
  }
  return t.replace(/\s+/g, " ").trim();
}

/**
 * Walks up from `start` looking for the nearest label-like element that sits
 * before the control. Stops once an ancestor clearly spans several fields.
 */
function nearbyLabel(start: Element, exclude: Element[], maxDepth = 6): string {
  let node: Element | null = start;
  for (let depth = 0; node && depth < maxDepth; depth++) {
    const parent: Element | null = node.parentElement ?? ((node.getRootNode() as ShadowRoot).host ?? null);
    if (!parent) break;
    const candidates = Array.from(parent.querySelectorAll(LABELISH)).filter(
      (c) =>
        !c.contains(start) &&
        !start.contains(c) &&
        !exclude.some((x) => x.contains(c) || c.contains(x)) &&
        // must precede the control in document order
        !!(c.compareDocumentPosition(start) & 4 /* FOLLOWING */),
    );
    for (let i = candidates.length - 1; i >= 0; i--) {
      const t = ownText(candidates[i], exclude);
      if (t && t.length <= 400) return t;
    }
    // If this ancestor already contains other independent controls, going higher would borrow their labels.
    const controls = parent.querySelectorAll("input:not([type=hidden]), textarea, select");
    const foreign = Array.from(controls).filter((c) => !start.contains(c) && c !== start && !exclude.includes(c));
    if (foreign.length > 0 && depth >= 1) break;
    node = parent;
  }
  return "";
}

function controlLabel(el: HTMLElement): string {
  const candidates = [
    labelledBy(el),
    labelFor(el),
    wrappingLabel(el),
    el.getAttribute("aria-label") || "",
    nearbyLabel(el, [el]),
    el.getAttribute("placeholder") || "",
    el.getAttribute("title") || "",
  ];
  for (const c of candidates) {
    const t = cleanLabel(c);
    if (t) return t;
  }
  return "";
}

function optionLabel(input: HTMLElement): string {
  const viaFor = labelFor(input);
  if (viaFor) return cleanLabel(viaFor);
  const wrap = input.closest("label");
  if (wrap) { const t = cleanLabel(text(wrap)); if (t) return t; }
  const aria = input.getAttribute("aria-label");
  if (aria) return cleanLabel(aria);
  const sib = input.nextElementSibling ?? input.parentElement?.nextElementSibling;
  if (sib) { const t = cleanLabel(text(sib)); if (t && t.length < 200) return t; }
  return cleanLabel(input.getAttribute("value") || "");
}

const GROUP_SCOPE = "[role='radiogroup'], [role='group'], fieldset, [class*='checkbox-group' i], [class*='checkboxGroup' i]";

/**
 * The container that holds a whole choice question. Class names like "checkbox-group-option"
 * also match the per-option wrappers, so for checkboxes we want the nearest match that
 * actually contains more than one box.
 */
function groupScope(el: HTMLElement): HTMLElement | null {
  const isCheckbox = (el as HTMLInputElement).type === "checkbox";
  for (let n = el.parentElement, d = 0; n && d < 8; n = n.parentElement, d++) {
    if (!n.matches(GROUP_SCOPE)) continue;
    if (!isCheckbox || n.querySelectorAll("input[type='checkbox']").length > 1 || n.matches("[role='group'], fieldset")) return n;
  }
  return null;
}

function commonAncestor(els: Element[]): Element {
  let a: Element = els[0].parentElement ?? els[0];
  while (a && !els.every((e) => a.contains(e))) a = a.parentElement as Element;
  return a ?? els[0];
}

function groupLabel(members: HTMLElement[]): string {
  const optionEls: Element[] = members.flatMap((m) => {
    const out: Element[] = [m];
    const l = m.closest("label");
    if (l) out.push(l);
    const id = m.getAttribute("id");
    if (id) {
      try { const f = (m.getRootNode() as ParentNode).querySelector(`label[for="${cssEscape(id)}"]`); if (f) out.push(f); } catch { /* ignore */ }
    }
    return out;
  });
  const first = members[0];
  const group = groupScope(first);
  if (group) {
    const lb = labelledBy(group) || group.getAttribute("aria-label") || "";
    if (lb) return cleanLabel(lb);
    // A <legend>, or a question label sitting directly in the group (Ashby uses <label class="…question-title">).
    const legend = group.querySelector("legend, :scope > [class*='question-title' i], :scope > label[class*='title' i], :scope > label[class*='heading' i]");
    if (legend && text(legend) && !optionEls.includes(legend)) return cleanLabel(ownText(legend, optionEls));
  }
  const anc = commonAncestor(members);
  // Members share one container: look inside it first (label and options are siblings), then above it.
  const inside = Array.from(anc.querySelectorAll(LABELISH)).filter((c) => !optionEls.some((o) => o.contains(c) || c.contains(o)));
  for (const c of inside) {
    const t = ownText(c, optionEls);
    if (t && t.length <= 400) return cleanLabel(t);
  }
  return cleanLabel(nearbyLabel(anc, optionEls));
}

function isRequired(el: HTMLElement, label: string, wrapper?: Element | null): boolean {
  if ((el as HTMLInputElement).required || el.getAttribute("aria-required") === "true") return true;
  if (el.closest("[aria-required='true']")) return true;
  // The required marker lives on the question's own label, which may sit on any of several wrappers
  // (a radio group's <fieldset> is nested inside the field container that carries the question).
  const wrappers = [wrapper, el.closest("[data-automation-id^='formField-']"), el.closest("fieldset"), el.closest(".field, li, [class*='field' i], [class*='question' i]")];
  for (const w of wrappers) {
    const lab = w?.querySelector("label, legend, [class*='label' i]");
    if (!lab) continue;
    if (/[*✱]|\(required\)/i.test(text(lab))) return true;
    // Some kits draw the asterisk in CSS and only mark the label with a class.
    if (/(^|[\s_-])required([\s_-]|$)/i.test(String(lab.className)) || lab.querySelector("[class*='required' i], abbr[title='required' i]")) return true;
  }
  return /\*\s*$/.test(label);
}

/** Headings that mark repeating blocks, e.g. Workday's "Work Experience 2" group. */
function sectionOf(el: HTMLElement, cache: Map<Element, Field["section"]>): Field["section"] {
  for (let n: HTMLElement | null = el.parentElement; n; n = n.parentElement) {
    if (cache.has(n)) return cache.get(n)!;
    const auto = n.getAttribute("data-automation-id") || "";
    let heading = "";
    if (n.getAttribute("role") === "group" || n.tagName === "FIELDSET" || n.tagName === "SECTION") {
      heading = labelledBy(n) || n.getAttribute("aria-label") || text(n.querySelector(":scope > legend, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > div > h3, :scope > div > h4"));
    }
    // Workday block ids: "workExperience-2" → "work Experience 2"
    if (!heading && /^(workExperience|education)-\d+$/i.test(auto)) heading = auto.replace(/([a-z])([A-Z])/g, "$1 $2").replace("-", " ");
    if (heading) {
      const kind = sectionKind(heading);
      if (kind) {
        const m = /(\d+)\s*$/.exec(heading);
        let index = m ? Number(m[1]) - 1 : -1;
        if (index < 0) {
          // No ordinal in the heading: count same-kind sibling blocks that precede this one.
          const sibs = Array.from(n.parentElement?.children ?? []).filter((s) => s.tagName === n!.tagName && s.getAttribute("role") === n!.getAttribute("role"));
          index = Math.max(0, sibs.indexOf(n));
        }
        const sec = { kind, index, heading: cleanLabel(heading) };
        cache.set(n, sec);
        return sec;
      }
    }
  }
  return null;
}

function headingAbove(el: HTMLElement): string {
  for (let n: HTMLElement | null = el.parentElement, d = 0; n && d < 8; n = n.parentElement, d++) {
    const own = labelledBy(n) || text(n.querySelector(":scope > legend, :scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5"));
    if (own) return cleanLabel(own).slice(0, 120);
  }
  return "";
}

function make(kind: FieldKind, el: HTMLElement, label: string, extra: Partial<Field>, secCache: Map<Element, Field["section"]>): Field {
  const input = el as HTMLInputElement;
  const ml = Number(el.getAttribute("maxlength"));
  return {
    uid: uid(el),
    kind,
    el,
    members: [],
    options: [],
    label,
    required: isRequired(el, label),
    name: el.getAttribute("name") || "",
    id: el.getAttribute("id") || "",
    autocomplete: el.getAttribute("autocomplete") || "",
    inputType: (input.type || "").toLowerCase(),
    maxLength: Number.isFinite(ml) && ml > 0 ? ml : null,
    section: sectionOf(el, secCache),
    context: kind === "file" ? headingAbove(el) : "",
    ...extra,
  };
}

export function discoverFields(root: ParentNode): Field[] {
  const fields: Field[] = [];
  const consumed = new Set<Element>();
  const secCache = new Map<Element, Field["section"]>();
  const usable = (el: HTMLElement) => !consumed.has(el) && !inOwnUi(el) && !(el as HTMLInputElement).disabled;

  // 1. Workday date widgets: one logical field made of month / day / year inputs.
  for (const wrap of deepQueryAll(root, "[data-automation-id='dateInputWrapper'], [data-automation-id^='formField-']")) {
    const parts = Array.from(wrap.querySelectorAll<HTMLInputElement>("input[data-automation-id^='dateSection'], input[aria-label='Month'], input[aria-label='Day'], input[aria-label='Year']"))
      .filter((p) => !consumed.has(p));
    if (!parts.length || inOwnUi(wrap) || isHidden(wrap)) continue;
    const container = (wrap.closest("[data-automation-id^='formField-']") as HTMLElement) ?? wrap;
    const label = cleanLabel(text(container.querySelector("label, legend")) || nearbyLabel(wrap, parts));
    parts.forEach((p) => consumed.add(p));
    fields.push(make("date_parts", wrap, label, { members: parts, required: isRequired(parts[0], label, container) }, secCache));
  }

  // 2. Workday prompt search ("multiselect"): type, Enter, pick from a popup.
  for (const box of deepQueryAll(root, "[data-automation-id='multiSelectContainer']")) {
    if (inOwnUi(box) || isHidden(box)) continue;
    const input = box.querySelector<HTMLInputElement>("input");
    if (!input || consumed.has(input)) continue;
    consumed.add(input);
    uid(input);
    const container = box.closest("[data-automation-id^='formField-']") as HTMLElement | null;
    const label = cleanLabel(text(container?.querySelector("label, legend") ?? null) || controlLabel(input));
    fields.push(make("multiselect", box, label, { members: [input], required: isRequired(input, label, container) }, secCache));
  }

  // 3. Button-triggered listboxes (Workday dropdowns, Radix/Headless UI selects).
  for (const btn of deepQueryAll<HTMLButtonElement>(root, "button[aria-haspopup='listbox'], [role='combobox']:not(input):not(select)")) {
    if (!usable(btn) || isHidden(btn)) continue;
    if (btn.querySelector("input[role='combobox']")) continue; // wrapper around a real combobox input
    consumed.add(btn);
    const container = btn.closest("[data-automation-id^='formField-']") as HTMLElement | null;
    const label = cleanLabel(text(container?.querySelector("label, legend") ?? null) || controlLabel(btn));
    fields.push(make("listbox_button", btn, label, { required: isRequired(btn, label, container) }, secCache));
  }

  // 3b. Ashby-style yes/no button pairs. The hidden checkbox they carry is the same field, so consume it.
  for (const wrap of deepQueryAll(root, "[class*='yesno' i], [class*='_yesno' i], [class*='buttonGroup' i], [class*='button-group' i]")) {
    if (inOwnUi(wrap)) continue;
    const btns = Array.from(wrap.querySelectorAll<HTMLButtonElement>(":scope > button, :scope > div > button")).filter((b) => text(b).length > 0 && text(b).length <= 24);
    if (btns.length < 2 || btns.length > 4 || btns.some((b) => consumed.has(b))) continue;
    btns.forEach((b) => consumed.add(b));
    wrap.querySelectorAll("input").forEach((i) => consumed.add(i));
    const label = cleanLabel(nearbyLabel(wrap, btns));
    fields.push(make("button_group", wrap, label, { members: btns, options: btns.map((b) => text(b)) }, secCache));
  }

  const inputs = deepQueryAll<HTMLInputElement>(root, "input, textarea, select, [contenteditable='true']");

  // 4. Radio and checkbox groups.
  const groups = new Map<string, HTMLInputElement[]>();
  for (const el of inputs) {
    if (!usable(el) || el.tagName !== "INPUT") continue;
    const t = (el.type || "").toLowerCase();
    if (t !== "radio" && t !== "checkbox") continue;
    const scope = groupScope(el);
    // Checkboxes that make up one question do not always share a name (Ashby names each box after its
    // option). When a container holds several boxes, a question label, and no other kind of control,
    // the container is the group.
    const oneQuestion = t === "checkbox" && !!scope && scope.querySelectorAll("input[type='checkbox']").length > 1
      && !scope.querySelector("input:not([type='checkbox']):not([type='hidden']), select, textarea")
      && !!scope.querySelector(":scope > legend, :scope > label, :scope > [class*='title' i], :scope > [class*='label' i], :scope > [class*='question' i]");
    const key = oneQuestion ? `${t}:@${uid(scope!)}` : el.name ? `${t}:${el.name}` : scope ? `${t}:@${uid(scope)}` : `${t}:#${uid(el)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(el);
  }
  for (const members of groups.values()) {
    members.forEach((m) => consumed.add(m));
    const t = members[0].type.toLowerCase();
    if (t === "checkbox" && members.length === 1) {
      const el = members[0];
      // A lone checkbox's own label *is* the question ("I currently work here").
      const label = cleanLabel(optionLabel(el) || controlLabel(el));
      fields.push(make("checkbox", el, label, {}, secCache));
      continue;
    }
    const label = groupLabel(members);
    const anchor = groupScope(members[0]) ?? (commonAncestor(members) as HTMLElement);
    fields.push(make(t === "radio" ? "radio" : "checkbox_group", anchor, label, {
      uid: uid(members[0]),
      members,
      options: members.map(optionLabel),
      name: members[0].name || "",
      inputType: t,
      required: members.some((m) => m.required) || isRequired(members[0], label),
    }, secCache));
  }

  // 5. Everything else.
  for (const el of inputs) {
    if (!usable(el)) continue;
    const tag = el.tagName;
    const t = (el.type || "").toLowerCase();
    if (tag === "INPUT" && SKIP_INPUT_TYPES.has(t)) continue;
    if (tag === "INPUT" && t === "file") {
      const label = cleanLabel(controlLabel(el) || el.getAttribute("name") || "");
      fields.push(make("file", el, label, {}, secCache));
      continue;
    }
    if (isHidden(el) || (el as HTMLInputElement).readOnly) continue;
    if (tag === "INPUT" && (t === "search" || /^(q|query|search|keyword)s?$/i.test(el.name || "")) && el.getAttribute("role") !== "combobox") continue;

    if (tag === "SELECT") {
      const sel = el as unknown as HTMLSelectElement;
      fields.push(make("select", el, controlLabel(el), { options: Array.from(sel.options).map((o) => cleanLabel(o.textContent || "")) }, secCache));
    } else if (tag === "INPUT" && (el.getAttribute("role") === "combobox" || el.hasAttribute("aria-autocomplete") || el.getAttribute("aria-haspopup") === "listbox")) {
      fields.push(make("combobox", el, controlLabel(el), {}, secCache));
    } else if (tag === "TEXTAREA" || el.isContentEditable) {
      fields.push(make("textarea", el, controlLabel(el), {}, secCache));
    } else {
      fields.push(make("text", el, controlLabel(el), {}, secCache));
    }
  }

  // Document order makes the report read top-to-bottom like the form.
  fields.sort((a, b) => (a.el.compareDocumentPosition(b.el) & 4 ? -1 : 1));
  return fields;
}
