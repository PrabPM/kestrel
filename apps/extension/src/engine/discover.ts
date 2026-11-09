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

const CONTROLS = "input:not([type='hidden']), textarea, select";
/** Widget chrome, not a question: an aria-label or placeholder that only says what kind of control this is. */
const GENERIC = /^[\s–—-]*(search|select|choose|pick|please select|select an option|select one|textbox|text box|combobox|dropdown|type here|start typing|enter (your )?text here)[\s.…–—-]*$/i;
/** Text that is on the page for screen readers or as live status, never a visible question. */
const NOT_SHOWN = "[data-testid='screen-reader-only'], [class*='sr-only' i], [class*='visually-hidden' i], [class*='visuallyhidden' i], [class*='screen-reader' i], [aria-hidden='true'], [role='alert'], [role='status'], [aria-live]";
/** Inside a design system's search box for its own list ("<spl-dropdown-search>"), across shadow roots. */
function inListSearch(el: Element): boolean {
  for (let n: Element | null = el; n; ) {
    if (/-(dropdown|select|list|menu)-search$/i.test(n.tagName)) return true;
    n = n.parentElement ?? ((n.getRootNode() as ShadowRoot).host ?? null);
  }
  return false;
}

/** Site chrome around the form (language pickers, job search). */
const CHROME = "nav, [role='navigation'], [role='search'], [role='banner'], [role='menubar'], [test-id='navigation-bar'], [data-automation-id='navigationContainer'], [data-automation-id='utilityButtonBar']";
/** Traps for bots: a person never sees them, and filling one gets the application discarded. */
const HONEYPOT = /leave (this|the)( field)? (blank|empty)|do not fill|don'?t fill|honey-?pot|beecatcher|(^|\s)hp[_-][0-9a-f]{3,}\b/i;
/** Cookie banners and preference centres: their switches are consents to tracking, never part of an application. */
const COOKIE_UI = "#onetrust-consent-sdk, [id*='onetrust' i], [class*='onetrust' i], [id*='cookie' i], [class*='cookie' i], [id*='consent-manager' i], [class*='consent-manager' i], [id*='truste' i]";

/** iCIMS's own dropdown: a link standing in for a hidden <select> (filled by drivers.ts). */
export const ICIMS_DROPDOWN = "a.dropdown-select[id$='_icimsDropdown']";

/**
 * Workday's account form, still in the page but hidden under the step that follows it. Its ticked consent box was
 * reported as the only field of My Information in five stuck runs (8 Nov 2026): it is not the step's.
 */
const ACCOUNT_FORM = "[data-automation-id='signInContent'], [data-automation-id='createAccountCheckbox']";
const accountLeftover = (el: HTMLElement) => !!el.closest(ACCOUNT_FORM) && isHidden(el);

function inChrome(el: Element): boolean {
  if (el.closest(CHROME)) return true;
  // The site's language picker, wherever it sits.
  if (/^(site |select |choose )?language$/i.test((el.getAttribute("title") || el.getAttribute("aria-label") || "").trim())) return true;
  // A class like "has-cookie-banner" on <body> or on the form itself says nothing about this control.
  const c = el.closest(COOKIE_UI);
  return !!c && !/^(HTML|BODY|MAIN|FORM)$/.test(c.tagName) && !c.querySelector("form input[type='file'], input[type='email'], input[autocomplete='given-name']");
}

function cleanLabel(s: string): string {
  // Lever and others append validation / helper copy after the required marker; keep what precedes it.
  // A marker spelled out for screen readers can also lead the text ("Required. By submitting…").
  let t = s.replace(/\s+/g, " ").split(/\s*✱/)[0].trim().replace(/^required\.\s*(?=\S)/i, "");
  // What trails a question without being part of it: "Email*", "Email* (required)", "First name* Required", "Address Line 2 (optional)".
  for (let prev = ""; prev !== t;) {
    prev = t;
    t = t.replace(/\s*\*+\s*(required\.?)?\s*$/i, "").replace(/\s*\((required|optional)\)\s*$/i, "").trim();
  }
  return t;
}

/**
 * The question in a <label> that wraps its own control. Kits put the control's chrome inside the
 * label too (the chosen value, helper text), so take the text that sits beside the branch holding
 * the control, at the first level that has any: "Country", not "Country United States".
 */
function labelOutside(label: Element, el: Element): string {
  for (let node: Element = label; node !== el;) {
    const branch = Array.from(node.children).find((c) => c === el || c.contains(el));
    if (!branch) break;
    const beside = Array.from(node.childNodes).filter((n) => n !== branch)
      .map((n) => (n.nodeType === 3 ? n.textContent || "" : n.nodeType === 1 && !(n as Element).matches("script, style, select, option") ? text(n as Element) : ""))
      .join(" ").replace(/\s+/g, " ").trim();
    if (/[\p{L}\p{N}]/u.test(beside)) return beside;
    node = branch;
  }
  return "";
}

/** A wrapping <label> often holds the control plus helper text; prefer its dedicated label node. */
function wrappingLabel(el: HTMLElement): string {
  const l = el.closest("label");
  if (!l) return "";
  const inner = Array.from(l.querySelectorAll("[class*='label' i], [class*='title' i]")).find((c) => !c.contains(el) && text(c));
  return inner ? text(inner) : labelOutside(l, el) || ownText(l, [el]);
}

function labelledByAll(el: Element): string[] {
  const ids = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
  return ids
    .map((id) => byId(el, id))
    // react-select and Workday include the *value* element in aria-labelledby; ignore anything inside the control.
    .filter((n): n is HTMLElement => !!n && !el.contains(n) && !n.contains(el))
    .map((n) => text(n))
    .filter(Boolean);
}

function labelledBy(el: Element): string {
  return labelledByAll(el)[0] ?? "";
}

function labelFor(el: Element): string {
  const id = el.getAttribute("id");
  if (!id) return "";
  const root = el.getRootNode() as ParentNode;
  let lab: Element | null = null;
  try { lab = root.querySelector(`label[for="${cssEscape(id)}"]`); } catch { /* odd ids */ }
  if (!lab) return "";
  return (lab.contains(el) && labelOutside(lab, el)) || text(lab);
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

/** Is this label demonstrably some other control's? Its `for`, a control it wraps, or an aria-labelledby that names it. */
function ownedByOther(c: Element, start: Element, exclude: Element[]): boolean {
  const ours = (x: Element) => x === start || start.contains(x) || x.contains(start) || exclude.some((e) => e === x || e.contains(x) || x.contains(e));
  // A <legend>, or any label inside a radio group, speaks for that group and nothing outside it.
  const group = c.closest("fieldset, [role='radiogroup']");
  if (group && !group.contains(start)) return true;
  if (c.tagName === "LABEL") {
    const target = byId(c, c.getAttribute("for") || "");
    // A hidden target is the native twin of a custom widget, which may well be the control we are labelling.
    if (target && !ours(target) && !isHidden(target)) return true;
    const inner = c.querySelector<HTMLElement>(CONTROLS);
    if (inner && !ours(inner)) return true;
  }
  const id = c.getAttribute("id");
  if (!id) return false;
  try {
    return Array.from((c.getRootNode() as ParentNode).querySelectorAll(`[aria-labelledby~="${cssEscape(id)}"]`)).some((ref) => !ours(ref));
  } catch { return false; /* odd ids */ }
}

/**
 * Some kits put the question in a plain <p> or <div> above the control, with no label element at
 * all. Takes the nearest such block, provided no other field sits between it and the control.
 */
function textAbove(parent: Element, start: Element, exclude: Element[], foreign: Element[]): string {
  const blocks = Array.from(parent.querySelectorAll<HTMLElement>("p, span, div, strong, b, em, td, th, dt, li")).filter((c) =>
    !c.contains(start) && !start.contains(c) && !exclude.some((x) => x.contains(c) || c.contains(x)) &&
    !!(c.compareDocumentPosition(start) & 4 /* FOLLOWING */) &&
    Array.from(c.childNodes).some((n) => n.nodeType === 3 && (n.textContent || "").trim().length >= 2) &&
    !c.querySelector(`${CONTROLS}, button, [role='radio'], [role='checkbox'], [role='combobox'], [role='option']`) &&
    !c.closest(`${NOT_SHOWN}, button, a, option, label, legend, [role='option'], [role='radio'], [role='combobox']`) && !inOwnUi(c));
  // Whole blocks only: "Check <b>Yes</b> or <b>No</b> to…" is one question, not three.
  const top = blocks.filter((c) => !blocks.some((o) => o !== c && o.contains(c)));
  for (let i = top.length - 1; i >= 0; i--) {
    const c = top[i];
    if (foreign.some((f) => !!(c.compareDocumentPosition(f) & 4) && !!(f.compareDocumentPosition(start) & 4))) break;
    if (ownedByOther(c, start, exclude)) continue;
    const t = text(c);
    if (t.length >= 2 && t.length <= 400) return t;
  }
  return "";
}

/**
 * Walks up from `start` looking for the nearest label-like element that sits
 * before the control. Stops once an ancestor clearly spans several fields.
 */
function nearbyLabel(start: Element, exclude: Element[], maxDepth = 8): string {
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
        !!(c.compareDocumentPosition(start) & 4 /* FOLLOWING */) &&
        // …and must not be the label of the field next door (an upload's "Drop or select" label, say)
        !ownedByOther(c, start, exclude),
    );
    for (let i = candidates.length - 1; i >= 0; i--) {
      const t = ownText(candidates[i], exclude);
      if (t && t.length <= 400) return t;
    }
    const controls = parent.querySelectorAll(CONTROLS);
    const foreign = Array.from(controls).filter((c) => !start.contains(c) && c !== start && !exclude.includes(c));
    const above = textAbove(parent, start, exclude, foreign);
    if (above) return above;
    // If this ancestor already contains other independent controls, going higher would borrow their labels.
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
    // "Search" / "Select…" describe the widget, not the question: keep looking.
    if (t && !GENERIC.test(t)) return t;
  }
  return "";
}

function optionLabel(input: HTMLElement): string {
  const viaFor = labelFor(input);
  if (viaFor) return cleanLabel(viaFor);
  const wrap = input.closest("label");
  if (wrap) { const t = cleanLabel(text(wrap)); if (t) return t; }
  // "group-label option-label" is the usual order when both are named, so the option's own text comes last.
  const named = labelledByAll(input);
  if (named.length) return cleanLabel(named[named.length - 1]);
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
  // Nor the text of another option in the same list that is not a member (Lever's unnamed "Custom" box).
  const otherOption = (c: Element) => !!c.closest("label")?.querySelector("input[type='checkbox'], input[type='radio']");
  const inside = Array.from(anc.querySelectorAll(LABELISH)).filter((c) => !optionEls.some((o) => o.contains(c) || c.contains(o)) && !otherOption(c));
  for (const c of inside) {
    const t = ownText(c, optionEls);
    if (t && t.length <= 400) return cleanLabel(t);
  }
  return cleanLabel(nearbyLabel(anc, optionEls));
}

/**
 * Some kits draw the asterisk with CSS on an empty element beside the question (Rippling's radio
 * groups carry no other sign of being required). Looks only inside the block that holds this one
 * question: the first ancestor that also holds another field is where the search stops.
 */
function starredInCss(el: HTMLElement): boolean {
  const win = el.ownerDocument.defaultView;
  if (!win) return false;
  const name = el.getAttribute("name");
  const sameQuestion = (c: Element) => c === el || (!!name && c.getAttribute("name") === name);
  for (let n = el.parentElement, depth = 0; n && depth < 8; n = n.parentElement, depth++) {
    if (Array.from(n.querySelectorAll(CONTROLS)).some((c) => !sameQuestion(c))) return false;
    const before = Array.from(n.querySelectorAll<HTMLElement>("p, span, div, label, legend, abbr, sup, i, b")).filter((c) => !c.contains(el) && !!(c.compareDocumentPosition(el) & 4)).slice(-40);
    for (const c of before) {
      for (const pseudo of ["::after", "::before"]) {
        let content = "";
        try { content = win.getComputedStyle(c, pseudo).content || ""; } catch { /* no pseudo-element support */ }
        if (/^["']\s*[*✱]\s*["']$/.test(content)) return true;
      }
    }
  }
  return false;
}

/**
 * A class that names the box a label's words sit in, required or not, rather than a required mark: SmartRecruiters puts
 * every label in <span class="c-spl-form-field-label-required-group"> and marks the required ones with a
 * <span class="c-spl-form-field-required-mark">*</span> inside it. Read as a mark, it made every optional box required,
 * and the optional Facebook and X boxes got "facebook.com" / "x.com", which SmartRecruiters turns down (Sportradar,
 * Versant, Mirantis stopped at Next, 9 Nov 2026).
 */
const REQUIRED_HOLDER = /required[_-]?(group|wrapper|container|holder)$/i;
/** An element's class names, an <svg>'s too (its className is an object, not the names). */
const classes = (n: Element): string[] => (n.getAttribute("class") || "").split(/\s+/).filter(Boolean);

function isRequired(el: HTMLElement, label: string, wrapper?: Element | null): boolean {
  if ((el as HTMLInputElement).required || el.getAttribute("aria-required") === "true") return true;
  if (el.closest("[aria-required='true']")) return true;
  // The required marker lives on the question's own label, which may sit on any of several wrappers
  // (a radio group's <fieldset> is nested inside the field container that carries the question).
  const marked = (lab: Element | null | undefined): boolean =>
    !!lab && (/[*✱]|\(required\)/i.test(text(lab)) ||
      // Some kits draw the asterisk in CSS and only mark the label with a class.
      classes(lab).some((c) => /(^|[_-])required([_-]|$)/i.test(c) && !REQUIRED_HOLDER.test(c)) ||
      Array.from(lab.querySelectorAll("[class*='required' i], [class*='asterisk' i], abbr[title='required' i]")).some((n) =>
        n.matches("abbr, [class*='asterisk' i]") || classes(n).some((c) => /required/i.test(c) && !REQUIRED_HOLDER.test(c))));
  // The control's own <label for> is the surest place to look.
  const id = el.getAttribute("id");
  if (id) {
    try { if (marked((el.getRootNode() as ParentNode).querySelector(`label[for="${cssEscape(id)}"]`))) return true; } catch { /* odd ids */ }
  }
  // A <fieldset> can be a whole section of the form, and a Bootstrap-style "form-group" also holds a
  // date picker's month and year lists: each speaks for this control only when it holds this one question.
  const kind = (el as HTMLInputElement).type;
  const oneQuestion = (box: Element | null | undefined) => (box && Array.from(box.querySelectorAll<HTMLInputElement>(CONTROLS)).every((c) => c === el || el.contains(c) || ((kind === "radio" || kind === "checkbox") && c.type === kind)) ? box : null);
  // The control's own class may say "field" ("text-field"), so start above it.
  const FIELD_WRAP = ".field, li, [class*='field' i], [class*='question' i]";
  const near = el.parentElement?.closest(`${FIELD_WRAP}, [class*='form-group' i]`);
  const wrappers = [wrapper, el.closest("[data-automation-id^='formField-']"), oneQuestion(el.closest("fieldset")), near?.matches(FIELD_WRAP) ? near : oneQuestion(near)];
  for (const w of wrappers) if (marked(w?.querySelector("label, legend, [class*='label' i]"))) return true;
  // A small named group ("Name*" over First and Last; "CV*" over an upload) marks every control in it.
  const group = el.closest("[role='group'][aria-labelledby], [role='radiogroup'][aria-labelledby]");
  if (group && group.querySelectorAll(CONTROLS).length <= 4) {
    const named = (group.getAttribute("aria-labelledby") || "").split(/\s+/).map((gid) => byId(group, gid)).filter((n): n is HTMLElement => !!n);
    if (named.some(marked)) return true;
  }
  return /\*\s*$/.test(label) || starredInCss(el);
}

const BLOCK_ID = /^(education(?:History)?|workHistory|workExperience|employment(?:History)?|experience)[-_](\d+)$/i;

/** Greenhouse numbers the controls of its education and employment blocks and names nothing else: "school--0", "start-month--1"; "company-name-0", "start-date-month-0". */
const GREENHOUSE_EDU = /^(school|degree|discipline|start-(month|year)|end-(month|year))--(\d+)$/;
const GREENHOUSE_JOB = /^(company-name|title|start-date-(?:month|year)|end-date-(?:month|year)|current-role)-(\d+)$/;

/** Headings that mark repeating blocks, e.g. Workday's "Work Experience 2" group. */
function sectionOf(el: HTMLElement, cache: Map<Element, Field["section"]>): Field["section"] {
  // (A checkbox carries its option's number as well: "current-role-0_1".)
  const ident = (el.id || "").replace(/_\d+$/, "") || el.getAttribute("name") || "";
  const gh = GREENHOUSE_EDU.exec(ident);
  if (gh) return { kind: "education", index: Number(gh[4]), heading: `Education ${Number(gh[4]) + 1}` };
  const job = GREENHOUSE_JOB.exec(ident);
  if (job) return { kind: "experience", index: Number(job[2]), heading: `Work experience ${Number(job[2]) + 1}` };
  for (let n: HTMLElement | null = el.parentElement; n; n = n.parentElement) {
    if (cache.has(n)) return cache.get(n)!;
    const auto = n.getAttribute("data-automation-id") || "";
    let heading = "";
    if (n.getAttribute("role") === "group" || n.tagName === "FIELDSET" || n.tagName === "SECTION") {
      // A block is usually named by a heading inside itself ("Work Experience 2"), which labelledBy() skips for controls.
      const named = (n.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => text(byId(n, id))).filter(Boolean).join(" ");
      heading = named || n.getAttribute("aria-label") || text(n.querySelector(":scope > legend, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > div > h3, :scope > div > h4"));
    }
    // Workday block ids: "workExperience-2" → "work Experience 2"
    if (!heading && /^(workExperience|education)-\d+$/i.test(auto)) heading = auto.replace(/([a-z])([A-Z])/g, "$1 $2").replace("-", " ");
    // Dayforce and others number their blocks in the element id: <form id="educationHistory-0">.
    const block = heading ? null : BLOCK_ID.exec(n.id || "");
    if (block) {
      const kind: SectionKind = /^edu/i.test(block[1]) ? "education" : "experience";
      // Zero- or one-based? If a block numbered 0 exists, the first one is 0.
      const zeroBased = Number(block[2]) === 0 || !!byId(n, `${block[1]}${block[0].charAt(block[1].length)}0`);
      const index = Math.max(0, Number(block[2]) - (zeroBased ? 0 : 1));
      const sec = { kind, index, heading: `${kind === "education" ? "Education" : "Work experience"} ${index + 1}` };
      cache.set(n, sec);
      return sec;
    }
    if (heading) {
      const kind = sectionKind(heading) ?? workdayBlockKind(n);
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

/**
 * Workday tenants rename their blocks ("Where have you worked? 1", "Schools Attended 1"), but a block is
 * still a group labelled "…-N-panel", and the controls inside keep their ids ("workExperience-9--jobTitle").
 */
function workdayBlockKind(n: HTMLElement): SectionKind | null {
  if (!/-\d+-panel$/.test(n.getAttribute("aria-labelledby") || "")) return null;
  if (n.querySelector("[id^='workExperience-']")) return "experience";
  if (n.querySelector("[id^='education-']")) return "education";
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

/**
 * An application that opens in a dialog over the job list (UKG Ready) leaves the page behind it in
 * the DOM, search box and pager included. When such a dialog is up, it is the form.
 */
function dialogScope(root: ParentNode): ParentNode {
  if (root.nodeType !== 9 /* DOCUMENT */) return root;
  const dialogs = deepQueryAll(root, "[role='dialog'], [aria-modal='true']").filter((d) => !inOwnUi(d) && !isHidden(d) && !d.matches(COOKIE_UI) && !d.closest(COOKIE_UI) && d.querySelectorAll(CONTROLS).length >= 2);
  return dialogs.length ? dialogs[dialogs.length - 1] : root;
}

/**
 * The heading of the section a shadow-DOM control sits in, read outside its components: up through every
 * component boundary, taking the first heading-like element there (<h3>, <legend>, or a design-system title
 * such as SmartRecruiters' <spl-typography-title>).
 */
function hostHeading(el: HTMLElement): string {
  const up = (n: Element): Element | null => n.parentElement ?? ((n.getRootNode() as ShadowRoot).host ?? null);
  const headingLike = (x: Element) => /^(H[1-5]|LEGEND|LABEL)$/.test(x.tagName) || /TITLE|HEADING|HEADER/.test(x.tagName) || /\b[\w-]*(title|heading)\b/i.test(typeof x.className === "string" ? x.className : "");
  let host: Element | null = (el.getRootNode() as ShadowRoot).host ?? null;
  if (!host) return "";
  for (let p = up(host), d = 0; p && d < 8; p = up(p), d++) {
    const h = Array.from(p.querySelectorAll("*")).find((x) => headingLike(x) && !x.contains(host!) && text(x).length > 1 && text(x).length < 60);
    if (h) return cleanLabel(text(h));
    host = p;
  }
  return "";
}

export function discoverFields(root: ParentNode): Field[] {
  root = dialogScope(root);
  const fields: Field[] = [];
  const consumed = new Set<Element>();
  const secCache = new Map<Element, Field["section"]>();
  const usable = (el: HTMLElement) => !consumed.has(el) && !inOwnUi(el) && !(el as HTMLInputElement).disabled && !inChrome(el) && !accountLeftover(el);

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
    // Workday keeps the chosen row's id in a bare text box beside the button: the same field, not another one.
    const twin = btn.nextElementSibling as HTMLInputElement | null;
    if (twin?.tagName === "INPUT" && !twin.name && !twin.id && !twin.getAttribute("aria-label") && !twin.placeholder) consumed.add(twin);
    const container = btn.closest("[data-automation-id^='formField-']") as HTMLElement | null;
    const label = cleanLabel(text(container?.querySelector("label, legend") ?? null) || controlLabel(btn));
    // iCIMS's dropdown (drivers.ts): its list's search box is part of it, not a question ("— Type to Search —", IDEMIA,
    // 8 Nov 2026); a list kept whole in its hidden <select> gives its rows from there.
    if (btn.matches(ICIMS_DROPDOWN)) {
      btn.nextElementSibling?.querySelectorAll<HTMLElement>("input").forEach((i) => consumed.add(i));
      const native = btn.ownerDocument.getElementById(btn.id.replace(/_icimsDropdown$/, "")) as HTMLSelectElement | null;
      const options = native?.tagName === "SELECT" ? Array.from(native.options).map((o) => cleanLabel(o.textContent || "")) : [];
      if (native) consumed.add(native);
      fields.push(make("listbox_button", btn, label, { required: isRequired(btn, label, container), ...(options.length > 1 ? { options } : {}) }, secCache));
      continue;
    }
    fields.push(make("listbox_button", btn, label, { required: isRequired(btn, label, container) }, secCache));
  }

  // 3a. BambooHR's Fabric select: a toggle button over a hidden native <select>, which carries the label and the options.
  for (const btn of deepQueryAll<HTMLButtonElement>(root, "button.fab-SelectToggle, button[aria-haspopup][data-menu-id]")) {
    if (!usable(btn) || isHidden(btn)) continue;
    const native = btn.closest(".fab-Select, [class*='SelectField' i]")?.querySelector<HTMLSelectElement>("select") ?? null;
    consumed.add(btn);
    if (native) consumed.add(native);
    const label = cleanLabel((native && labelFor(native)) || nearbyLabel(btn, [btn]));
    fields.push(make("listbox_button", btn, label, {
      members: native ? [native] : [],
      options: native ? Array.from(native.options).map((o) => cleanLabel(o.textContent || "")) : [],
      name: native?.name || "",
      required: !!native?.required || isRequired(native ?? btn, label),
    }, secCache));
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
    // Workday repeats a field's name in every block ("I currently work here" under each job): its own
    // field wrapper, not the name, says which boxes belong together.
    const wrap = el.closest("[data-automation-id^='formField-']");
    const key = oneQuestion ? `${t}:@${uid(scope!)}` : el.name ? `${t}:${el.name}${wrap ? `@${uid(wrap)}` : ""}` : scope ? `${t}:@${uid(scope)}` : `${t}:#${uid(el)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(el);
  }
  for (const members of groups.values()) {
    members.forEach((m) => consumed.add(m));
    const t = members[0].type.toLowerCase();
    if (t === "checkbox" && members.length === 1) {
      const el = members[0];
      // An unnamed box in the same list as a named group is that group's "Custom" / "Other" switch
      // (Lever's pronouns), not a yes/no question of its own.
      if (!el.name && (el.closest("ul, fieldset, [role='group']")?.querySelectorAll("input[type='checkbox'][name]").length ?? 0) > 1) continue;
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

  // A text box named like a choice group is that group's write-in ("Custom", "Other: please specify"),
  // not a question of its own (Lever's pronouns).
  const groupNames = new Set(fields.filter((f) => (f.kind === "checkbox_group" || f.kind === "radio") && f.name).map((f) => f.name));

  // 5. Everything else.
  for (const el of inputs) {
    if (!usable(el)) continue;
    const tag = el.tagName;
    const t = (el.type || "").toLowerCase();
    if (tag === "INPUT" && SKIP_INPUT_TYPES.has(t)) continue;
    if (tag === "INPUT" && el.name && groupNames.has(el.name) && t !== "file") continue;
    if (tag === "INPUT" && t === "file") {
      let label = cleanLabel(controlLabel(el) || el.getAttribute("name") || "");
      // A drop zone inside a web component (SmartRecruiters' <spl-dropzone>) says only "Choose a file": what it is
      // for is the heading outside the component ("Resume *", 30 Oct 2026).
      if (!label || /^(choose|select|browse|upload|drop|attach)\b|drop (it|files?|your) here/i.test(label)) label = hostHeading(el) || label;
      fields.push(make("file", el, label, {}, secCache));
      continue;
    }
    // A read-only combobox is a select-only one (Ant Design without search): still a field.
    if (isHidden(el) || ((el as HTMLInputElement).readOnly && el.getAttribute("role") !== "combobox")) continue;
    if (HONEYPOT.test(`${el.getAttribute("name") || ""} ${el.id} ${el.getAttribute("data-automation-id") || ""} ${labelFor(el)}`)) continue;
    // The response boxes CAPTCHA widgets keep in the page are not questions.
    if (/^[gh]-(re)?captcha-response/.test(el.getAttribute("name") || "") || /captcha-response/.test(String(el.className))) continue;
    if (tag === "INPUT" && (t === "search" || /^(q|query|search|keyword)s?$/i.test(el.name || "")) && el.getAttribute("role") !== "combobox") continue;
    // The search box of a component's own list (SmartRecruiters' phone-country <spl-select>, whose <spl-dropdown-search>
    // asks "Search by country/region or code"): part of that list, which is filled through its button. Taken for a field,
    // it failed, and Sportradar, Mirantis and Versant stopped at "ready" instead of submitting (8 Nov 2026).
    if (tag === "INPUT" && inListSearch(el)) continue;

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
