import {
  AI_ATTESTATION, EXPORT_STATUS_LIST, KEY_LABELS, MEMORY_AUTO, SENSITIVE_KEYS, bestMemoryMatch, classifyByOptions, classifyField, classifySectionField, displayValue,
  exportControlRow, interviewAiPolicy, matchOption, ownerOnly, parseAnyDate, parseYearMonth, pickLocationOption, resolveChoice, resolveFor, resolveSectionValue, resolveValue, residenceAnswer, roleAbroad, salaryAnswer, socialSite, stateCode,
  type FieldKey, type FillStats, type Profile, type SavedAnswer,
} from "@kestrel/shared";
import { detectAts, type AtsId, type AtsInfo } from "./ats";
import { discoverFields, type Field, type FieldKind } from "./discover";
import { clearChoice, homeCounty, notePlace, readValue, ROWS_KEPT, setEmployer, setHome, writeCheckbox, writeCheckboxGroup, writeChoice, writeDateParts, writeFile, writePromptList, writeText, type Bridge, type WriteResult } from "./drivers";
import { fire, setNativeValue, settle, waitFor } from "./dom";
import { currentStep, fileRole, prepareSite } from "./sites";
import { detectGate } from "./gate";

export type { Bridge } from "./drivers";
export type { Field, FieldKind } from "./discover";
export { detectAts, ATS, type AtsInfo, type AtsId } from "./ats";
export { extractJobMeta, type JobMeta } from "./jobmeta";
export { readValue } from "./drivers";
export { currentStep } from "./sites";
export { detectGate, type Gate } from "./gate";

/**
 * filled      written and read back
 * kept        already had a value; left alone
 * needs_you   a question only you may answer (eligibility, legal, consent) — never guessed
 * suggested   we have a likely answer from memory or AI; one click to insert
 * unanswered  nothing to offer yet
 * failed      we tried and the page did not keep the value
 */
export type Status = "filled" | "kept" | "needs_you" | "suggested" | "unanswered" | "failed";

export interface ReportItem {
  uid: string;
  label: string;
  key: FieldKey;
  kind: FieldKind;
  required: boolean;
  sensitive: boolean;
  status: Status;
  value?: string;
  suggestion?: string;
  source?: "profile" | "memory" | "ai";
  reason?: string;
  options?: string[];
  maxLength?: number | null;
  section?: string;
  /** What the control is and shows, for the agent: its type, its hint, the text around it, what format it takes. */
  inputType?: string;
  placeholder?: string;
  context?: string;
  format?: "number" | "date" | "url" | "email" | "tel";
  /** The list had more rows than were read (a driver's cap): what is in options is not all of it. */
  optionsPartial?: boolean;
  /** The form's own message on this field, read after a press it refused. */
  error?: string;
  /** The agent left it for the candidate: the backup drafter does not write it either. */
  leftByAgent?: boolean;
}

export interface FillReport {
  ats: AtsInfo;
  step: string | null;
  items: ReportItem[];
  stats: FillStats;
}

export interface EngineInput {
  doc: Document;
  root?: ParentNode;
  profile: Profile;
  answers: SavedAnswer[];
  company?: string;
  /** Other names the employer goes by (the queue's name for it, the Workday tenant): answers saved under any of them are its own. */
  companyAliases?: string[];
  /** Where the job is, as shown on the page; settles "are you based here or will you relocate?". */
  jobLocation?: string;
  resume?: File | null;
  bridge?: Bridge;
  /** false = report what would happen without touching the page. */
  write?: boolean;
  onItem?: (item: ReportItem) => void;
  /** Labels of fields the site refused on the last press: entered afresh even though they show a value. */
  redo?: string[];
  /** Fields already reported (the agent's rescan after its answers): left out of this pass altogether. */
  skipUids?: ReadonlySet<string>;
}

/** How many of the profile's skills go into a pick-several skills list. */
const SKILL_PICKS = 12;
const CHOICE_KINDS: ReadonlySet<FieldKind> = new Set(["select", "radio", "combobox", "listbox_button", "multiselect", "button_group"]);
const DATE_KEYS: ReadonlySet<FieldKey> = new Set(["exp_start", "exp_end", "edu_start", "edu_end", "graduation_date", "today"]);
/** Inside a work or education block these describe the employer or the school, not the candidate. */
/** Self-identification questions: never a field of a work-history or education block, whatever block they sit in. */
const DEMOGRAPHIC: ReadonlySet<FieldKey> = new Set(["gender", "race", "hispanic", "veteran", "disability", "lgbtq", "transgender", "orientation", "age", "demographic_other"]);
const PERSONAL_KEYS: ReadonlySet<FieldKey> = new Set(["address", "city", "state", "postal_code", "country", "location", "phone", "phone_country", "email", "first_name", "last_name", "full_name"]);
const HOOKS = ["data-qa", "data-testid", "test-id", "data-test", "data-automation-id", "data-bi-id"];

/** A dropdown of dialling prefixes ("+1 US", "United States (+1)"), whatever it is labelled. */
function looksLikeDialCodes(f: Field): boolean {
  if (/^\+\d{1,4}\b|\(\+\d{1,4}\)\s*$/.test(readValue(f))) return true;
  return f.options.length >= 5 && f.options.filter((o) => /\+\d{1,4}\b/.test(o)).length / f.options.length > 0.8;
}

/**
 * Oracle Recruiting's address lists are one hierarchy, State › County › City › Postal Code (its address-form-v2, read
 * from Oracle's own script on 8 Nov 2026): a list searches only under what the lists above it hold, choosing a row
 * empties every list below it, and choosing a ZIP code fills the empty lists above it. So the ZIP code is chosen first;
 * the town, county and state then come from it. The block around `el`, or null where a form has no such block.
 */
const GEO_ABOVE = /^\s*(city|town|county|borough|state|province)\b/i;
const geoBlock = (el: Element): Element | null => el.closest(".address-form, address-form-v2, address-form");
function oracleGeo(el: Element, soleFile: boolean): { block: Element; zip: Field | null; above: Field[] } | null {
  const block = geoBlock(el);
  if (!block) return null;
  const lists = discoverFields(block).filter((g) => g.kind === "combobox");
  return {
    block,
    zip: lists.find((g) => classify(g, soleFile, "oracle").key === "postal_code") ?? null,
    above: lists.filter((g) => GEO_ABOVE.test(g.label)),
  };
}

/** The queue with each Oracle ZIP-code list ahead of the town, county and state lists of its block. */
function zipFirst<T extends { f: Field }>(queue: T[], soleFile: boolean): T[] {
  const out = [...queue];
  for (const z of queue) {
    if (z.f.kind !== "combobox" || classify(z.f, soleFile, "oracle").key !== "postal_code") continue;
    const block = geoBlock(z.f.el);
    const at = block ? out.findIndex((q) => q !== z && q.f.kind === "combobox" && block.contains(q.f.el) && GEO_ABOVE.test(q.f.label)) : -1;
    const from = out.indexOf(z);
    if (at >= 0 && at < from) { out.splice(from, 1); out.splice(at, 0, z); }
  }
  return out;
}

/**
 * Empties the town and county lists above an Oracle ZIP code (and a state that is not the candidate's), so that its
 * search is no longer confined to their county. True when one was emptied.
 */
async function clearGeoAbove(geo: { block: Element }, profile: Profile, soleFile: boolean): Promise<boolean> {
  let cleared = false;
  for (let n = 0; n < 4; n++) {
    // Read afresh each time: emptying one list empties those below it, and Oracle draws a list anew when it changes.
    const g = oracleGeo(geo.block, soleFile);
    const next = g?.above.find((a) => {
      const v = readValue(a);
      if (!v) return false;
      return !/^\s*(state|province)\b/i.test(a.label) || matchOption("state", profile.basics.region, [v]) < 0;
    });
    if (!next) break;
    if (!(await clearChoice(next))) break;
    cleared = true;
  }
  return cleared;
}

/** After a ZIP code is chosen: Oracle looks up the empty lists above it, drawing each as a skeleton meanwhile. Waits for them. */
async function geoFilled(block: Element, soleFile: boolean): Promise<void> {
  const busy = () => !!block.querySelector(".cx-select--loading, [role='progressbar'][aria-busy='true']");
  const empty = () => (oracleGeo(block, soleFile)?.above ?? []).some((a) => !readValue(a));
  const start = Date.now();
  // Nothing has started 2.5 s on (a background tab draws late): the page is not filling them, and Kestrel will.
  await waitFor(() => !busy() && (!empty() || Date.now() - start > 2500), 10_000, 150);
}

/** The legal first and last names as the form holds them (Oracle checks its e-signature against them), or null. */
function formNames(f: Field, soleFile: boolean): { first: string; last: string } | null {
  const boxes = discoverFields(f.el.ownerDocument).filter((g) => g.kind === "text" && !g.section && g.el !== f.el && !/preferred|maiden|previous|former|other/i.test(g.label));
  const read = (k: FieldKey) => { const b = boxes.find((g) => classify(g, soleFile, "oracle").key === k); return b ? readValue(b) : ""; };
  const last = read("last_name");
  return last ? { first: read("first_name"), last } : null;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** A date asked for in pieces, each its own control ("Start date month", "End date year"): which piece is this one? */
function datePart(f: Field): "month" | "year" | null {
  const l = `${f.label} ${f.id}`.toLowerCase();
  if (/\bmonth\b/.test(l) && !/\byear\b/.test(l)) return "month";
  if (/\byear\b/.test(l) && !/\bmonth\b/.test(l)) return "year";
  return null;
}

/** Does this text box expect a calendar date rather than words? */
function wantsDate(f: Field): boolean {
  return f.inputType === "date" || f.inputType === "month" || /\b(mm|dd|yyyy)\b/i.test(f.el.getAttribute("placeholder") || "") || !!f.el.closest("[class*='datepicker' i], [class*='date-picker' i]");
}

const NUMBER_LABEL = /\b(number only|numbers only|numeric( value)?|digits only|whole number)\b/i;
const LINK_KEYS: ReadonlySet<FieldKey> = new Set(["linkedin", "github", "portfolio", "twitter"]);
/** The shape of answer a control takes, as the page shows it: what the agent is told to give (its format rules, server side). */
function formatOf(f: Field, key: FieldKey): ReportItem["format"] {
  const t = f.inputType;
  if (f.kind === "date_parts" || t === "date" || t === "month" || (f.kind === "text" && wantsDate(f))) return "date";
  if (f.kind !== "text" && f.kind !== "textarea") return undefined;
  if (t === "email" || key === "email") return "email";
  if (t === "tel" || key === "phone") return "tel";
  // Only typed boxes: a prose question that mentions "number" is not a number box.
  if (t === "number" || /numeric|decimal/.test(f.el.getAttribute("inputmode") || "") || (f.kind === "text" && NUMBER_LABEL.test(f.label))) return "number";
  if (t === "url" || LINK_KEYS.has(key)) return "url";
  return undefined;
}

/**
 * A date written any common way, in the shape this box takes (its type, its placeholder): as the filler types dates. At the
 * precision given: "2020-05" into an MM/YYYY box is "05/2020", never a full date with a made-up day; "2020" stays a year.
 */
function dateInto(f: Field, answer: string): string | null {
  const t = answer.trim();
  const d = /^\d{4}$/.test(t) ? { year: t, month: "", day: undefined } : parseAnyDate(t);
  if (!d) return null;
  return dateText(f, "start_date", [d.year, d.month, d.day].filter(Boolean).join("-")) || null;
}

/**
 * "Please specify" right under "How did you hear about us?": where, within the source just chosen. iCIMS shows it as a
 * list ("Contacted by Recruiter" / "Job Posting" under LinkedIn: Urban Outfitters) or a text box (H&R Block), 8 Nov 2026.
 * Only the field straight after a how-heard question: a "Please specify" under anything else stays the candidate's.
 */
const SPECIFY = /^\(?(if (other|yes|so),? )?(please )?specify\)?\s*:?$/i;
function specifiesHowHeard(f: Field): boolean {
  if (!SPECIFY.test(f.label.trim())) return false;
  const all = discoverFields(f.el.ownerDocument);
  const at = all.findIndex((g) => g.el === f.el);
  const before = at > 0 ? all[at - 1] : null;
  return !!before && classifyField({ label: before.label, choice: CHOICE_KINDS.has(before.kind), options: before.options }).key === "how_heard";
}

function classify(f: Field, soleFile: boolean, ats: AtsId): { key: FieldKey; why?: string; index: number } {
  if (f.kind === "file") {
    const role = fileRole(f.el as HTMLInputElement, ats);
    if (role) return { key: role, index: 0 };
    // Upload controls are often labelled just "Attach" or "Upload a file": read everything around them.
    const hooks = [f.el, f.el.closest("label")].flatMap((n) => (n ? HOOKS.map((a) => n.getAttribute(a) || "") : []));
    const hay = `${f.label} ${f.name} ${f.id} ${hooks.join(" ")} ${f.context}`.toLowerCase();
    if (/cover/.test(hay)) return { key: "cover_letter", index: 0 };
    if (/r[ée]sum[ée]|\bcv\b|curriculum/.test(hay)) return { key: "resume", index: 0 };
    if (/transcript|portfolio|certificate|writing sample|reference|photo|picture|avatar/.test(hay)) return { key: "custom", index: 0 };
    // A form's only upload is its resume upload.
    return { key: soleFile && (f.label || f.context) ? "resume" : "custom", index: 0 };
  }
  if (f.section) {
    const sk = classifySectionField(f.section.kind, f.label);
    // A question about the candidate themself (race, gender, veteran status) is that question wherever it sits.
    if (sk && !DEMOGRAPHIC.has(classifyField({ label: f.label }).key)) return { key: sk, index: f.section.index };
  }
  if (specifiesHowHeard(f)) return { key: "how_heard", index: 0 };
  // Workday's Terms and Conditions tick box (its field "acceptTermsAndAgreements" on Voluntary Disclosures), whatever the
  // tenant labels it: GSK's "Please select the tick box to continue.", Travelers' "You must AGREE to proceed." (8 Nov 2026).
  if (ats === "workday" && f.kind === "checkbox" && (/acceptTermsAndAgreements/i.test(`${f.id ?? ""} ${f.name ?? ""}`) || f.el.closest("[data-automation-id='formField-acceptTermsAndAgreements']"))) return { key: "acknowledgement", index: 0 };
  const c = classifyField({ label: f.label, name: f.name, id: f.id, autocomplete: f.autocomplete, type: f.inputType, choice: CHOICE_KINDS.has(f.kind) || f.kind === "checkbox" || f.kind === "checkbox_group", options: f.options });
  if (CHOICE_KINDS.has(f.kind) && (c.key === "custom" || c.key === "phone" || c.key === "country") && looksLikeDialCodes(f)) return { key: "phone_country", index: 0 };
  if (f.section && PERSONAL_KEYS.has(c.key)) return { key: "custom", index: 0 };
  // A sanctions list or a clearance-level list says what it is by its rows, whatever its label says (Databricks, Defense Unicorns).
  if (c.key === "custom" || c.key === "restricted" || c.key === "us_citizen" || c.key === "citizenship") {
    const rows = classifyByOptions(f.options);
    if (rows === "sanctions" || rows === "clearance") return { key: rows, index: 0 };
  }
  if (c.key === "custom" || c.key === "restricted" || c.key === "work_authorization" || c.key === "phone" || c.key === "acknowledgement") {
    // A group can sit under a neighbouring field's label (a text-message consent under "Phone"): the options say what it is.
    const byOpts = classifyByOptions(f.options);
    // A self-identification list under a long legal notice (Sysco's VEVRAA text, 8 Nov 2026) is that question, not an acknowledgement.
    const selfId = (byOpts === "veteran" || byOpts === "disability" || byOpts === "gender" || byOpts === "race") && (c.key === "acknowledgement" || c.key === "restricted");
    if (byOpts && (c.key === "custom" || selfId || byOpts === "us_citizen" || byOpts === "work_permit_kind" || (byOpts === "marketing_consent" && (c.key === "phone" || c.key === "acknowledgement")))) return { key: byOpts, index: 0 };
  }
  return { key: c.key, why: c.why, index: 0 };
}

/** Format a stored YYYY-MM for a free-text date input, following the placeholder when there is one. */
function dateText(f: Field, key: FieldKey, stored: string): string {
  const ym = parseYearMonth(stored);
  if (!ym) return stored;
  if (key === "today") return f.inputType === "date" ? stored : `${ym.month}/${ym.day}/${ym.year}`;
  const hint = `${f.el.getAttribute("placeholder") || ""} ${f.label}`.toLowerCase();
  if (f.inputType === "month") return ym.month ? `${ym.year}-${ym.month}` : "";
  if (f.inputType === "date") return ym.month ? `${ym.year}-${ym.month}-${ym.day ?? "01"}` : "";
  if (/yyyy-mm-dd/.test(hint) && ym.day) return `${ym.year}-${ym.month}-${ym.day}`;
  if (/yyyy-mm/.test(hint)) return ym.month ? `${ym.year}-${ym.month}` : ym.year;
  // A box that asks a month and year, or a year, takes no day, whatever the date holds (an MM/YYYY box given 05/01/2020
  // garbles it against its mask or maxlength).
  if (!/\bdd\b/.test(hint)) {
    const my = /\bmm\s*([/.-])\s*yyyy\b/.exec(hint);
    if (my) return ym.month ? `${ym.month}${my[1]}${ym.year}` : ym.year;
    if (/^\s*yyyy\s*$/i.test(f.el.getAttribute("placeholder") || "") || (/\byyyy\b/.test(hint) && !/\bmm\b|month/.test(hint))) return ym.year;
  }
  // A whole date in a text box (a date picker): month/day/year, which pickers read as a local date. An ISO
  // "2026-12-01" is read as midnight UTC and shows as 30 November west of Greenwich (Ashby, 30 Oct 2026).
  if (ym.day && ym.month) return /dd\/mm/.test(hint) ? `${ym.day}/${ym.month}/${ym.year}` : `${ym.month}/${ym.day}/${ym.year}`;
  if (/\byear\b|yyyy$/.test(hint) && !/month|mm/.test(hint)) return ym.year;
  if ((key === "edu_start" || key === "edu_end" || key === "graduation_date") && !ym.month) return ym.year;
  return ym.month ? `${ym.month}/${ym.year}` : ym.year;
}

/** The field's label and the text around it (its question block, at most ~1,500 characters), for statements a tick box refers to. */
/**
 * The block asks, in its own question, whether the candidate wants updates or messages from the employer ("Would you like to
 * receive updates about the interview process…?"). Only that question is read, never the rest of the block; an opt-out,
 * an AI-use promise, or a question the classifier puts elsewhere (eligibility, background checks) is never it.
 */
function asksForUpdates(near: string): boolean {
  if (AI_ATTESTATION.test(near.toLowerCase()) || interviewAiPolicy(near.toLowerCase())) return false;
  const ask = near.split(/(?<=[?])\s+/).map((s) => s.trim()).filter((s) => s.endsWith("?")).pop();
  if (!ask) return false;
  const sentence = ask.split(/(?<=[.!])\s+/).pop() ?? ask;
  if (!/\b(would you like|do you want|do you wish|may we|can we|do you (agree|consent) to (receive|be contacted))\b/i.test(sentence)) return false;
  if (!/\b(updates?|messages?|texts?|sms|notifications?|alerts?|communications?)\b/i.test(sentence)) return false;
  if (/\bopt[- ]?out\b|unsubscribe|\bstop\b|\bnot\b|n't\b/i.test(sentence)) return false;
  const k = classifyField({ label: sentence, choice: false }).key;
  return k === "custom" || k === "marketing_consent";
}

function nearbyText(f: Field): string {
  let n: HTMLElement | null = f.el;
  let best = f.label;
  for (let up = 0; up < 5 && n?.parentElement; up++) {
    n = n.parentElement;
    const t = (n.textContent || "").replace(/\s+/g, " ").trim();
    // Its own block only: one that holds other questions' controls is the form, not this tick box's statement.
    if (t.length > 1500 || n.querySelectorAll("input, select, textarea, [role='combobox'], [role='radio']").length > 1) break;
    best = t;
  }
  return `${f.label} ${best}`;
}

function tally(items: ReportItem[]): FillStats {
  const s: FillStats = { total: items.length, filled: 0, kept: 0, needsYou: 0, suggested: 0, unanswered: 0, failed: 0 };
  for (const i of items) {
    if (i.status === "filled") s.filled++;
    else if (i.status === "kept") s.kept++;
    else if (i.status === "needs_you") s.needsYou++;
    else if (i.status === "suggested") s.suggested++;
    else if (i.status === "unanswered") s.unanswered++;
    else s.failed++;
  }
  return s;
}

/** What the rest of the form says about one field: facts that change how it is filled. */
interface FormFacts {
  /** The form has a single upload control. */
  soleFile: boolean;
  /** An address box with no city, state or postcode beside it: it wants the whole address on one line. */
  loneAddress: boolean;
}

async function fillOne(f: Field, input: EngineInput, facts: FormFacts, ats: AtsId): Promise<ReportItem | null> {
  const { profile, answers, company, companyAliases, bridge } = input;
  const write = input.write !== false;
  const { soleFile } = facts;
  const { key, why, index } = classify(f, soleFile, ats);
  // "If yes, please provide their name": an optional follow-up to the question above it. Left empty, it is
  // right whichever way that was answered; filled from the profile it can say "NA" under a No (Greenhouse, 30 Oct 2026).
  if (!f.required && (f.kind === "text" || f.kind === "textarea") && /^\s*\(?if (yes|so)\b|^\s*if you (answered|selected|chose|said) ["“'‘]?yes/i.test(f.label)) return null;
  const sensitive = SENSITIVE_KEYS.has(key);
  const placeholder = (f.el.getAttribute("placeholder") || "").trim().slice(0, 60);
  // A tick box or a short label says little by itself ("I acknowledge the above", "Yes"): the text around it says what.
  const around = (f.kind === "checkbox" || f.label.length < 30 ? nearbyText(f).slice(f.label.length + 1) : f.context || "").replace(/\s+/g, " ").trim().slice(0, 300);
  const item: ReportItem = {
    uid: f.uid, label: (f.kind === "file" && key !== "custom" ? KEY_LABELS[key] : f.label) || KEY_LABELS[key], key, kind: f.kind, required: f.required, sensitive,
    status: "unanswered", options: f.options.length ? f.options : undefined, maxLength: f.maxLength,
    section: f.section?.heading,
    ...(f.inputType && f.inputType !== "text" ? { inputType: f.inputType } : {}),
    ...(placeholder ? { placeholder } : {}),
    ...(around && around !== f.label ? { context: around } : {}),
    ...(formatOf(f, key) ? { format: formatOf(f, key) } : {}),
  };
  const done = (status: Status, extra: Partial<ReportItem> = {}): ReportItem => Object.assign(item, { status }, extra);
  const from = (r: WriteResult, source: ReportItem["source"]): ReportItem =>
    r.ok ? done("filled", { value: r.shown, source }) : done("failed", { reason: r.reason });

  // ---- files --------------------------------------------------------------
  if (f.kind === "file") {
    if (key === "resume") {
      const cur = readValue(f);
      if (cur) return done("kept", { value: cur });
      if (!input.resume) return done("unanswered", { reason: "No resume on file — upload one in Kestrel" });
      if (!write) return done("suggested", { suggestion: input.resume.name, source: "profile" });
      return from(await writeFile(f, input.resume, bridge), "profile");
    }
    // Cover letters, transcripts, portfolios: only surface the ones the employer requires.
    return f.required && f.label ? done("unanswered", { reason: "Attach this file yourself" }) : null;
  }

  if (!f.label && key === "custom") return null; // unlabeled noise (search boxes, honeypots)
  // A middle name is left empty: the candidate has none to give (owner, 8 Nov 2026: "leave middle empty"). Oracle marks
  // it required at some employers (GCI, Photon, Subaru); if the site then refuses the page, its own message says so.
  if ((f.kind === "text" || f.kind === "combobox") && /^\s*middle\s*(name|initial)s?\b/i.test(f.label)) return null;
  // A name prefix says a gender the candidate otherwise declines: given only where the form will not go on without it.
  if (key === "prefix" && !f.required) return null;

  // A pick-several list of skills (Workday's "Professional Skills"): the profile's skills, those it has rows for.
  if (f.kind === "multiselect" && !f.section && /\bskills?\b/i.test(f.label) && profile.skills.length) {
    const cur = readValue(f);
    if (cur) return done("kept", { value: cur });
    if (!write) return done("suggested", { suggestion: profile.skills.slice(0, SKILL_PICKS).join("; "), source: "profile" });
    const r = await writePromptList(f, profile.skills, SKILL_PICKS, bridge);
    return r.ok ? done("filled", { value: r.shown, source: "profile" }) : done("unanswered", { reason: r.reason, options: r.options });
  }

  // ---- questions that are never ours to answer ----------------------------
  if (key === "restricted") {
    const cur = readValue(f);
    if (cur) return done("kept", { value: cur });
    // An export-control status list (NGC's "For purposes of complying with Federal Export Control laws, please select one of
    // the following", 8 Nov 2026) has one row a citizen's record settles: the one stating U.S. citizenship. Its rows show only
    // once it is opened. Nothing else on it, and nothing else of this kind, is ever chosen.
    if (write && why === "Clearance / export control" && CHOICE_KINDS.has(f.kind) && f.kind !== "multiselect" && EXPORT_STATUS_LIST.test(f.label) && profile.eligibility.usCitizen === "yes") {
      let rows = f.options.filter((o) => o.trim());
      if (!rows.length) { const peek = await writeChoice(f, "custom", " ", bridge).catch(() => null); rows = peek && !peek.ok ? peek.options ?? [] : []; }
      const at = exportControlRow(f.label, rows, profile);
      if (at >= 0) {
        const r = await writeChoice(f, "custom", rows[at], bridge);
        if (r.ok) return done("filled", { value: r.shown, source: "profile" });
      }
      if (rows.length && !item.options?.length) item.options = rows;
    }
    return done("needs_you", { reason: `${why ?? "Sensitive"} — Kestrel never fills this` });
  }

  let current = readValue(f);
  // A field the site named when it refused the step: whatever it shows, the site does not hold it. Entered afresh.
  const plain = (t: string) => t.replace(/\*/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  const named = (label: string) => !!input.redo?.some((l) => plain(l) === plain(label));
  // Oracle's address lists (oracleGeo): its ZIP code goes first, and its town, county and state come from it.
  const geo = ats === "oracle" && f.kind === "combobox" && write ? oracleGeo(f.el, facts.soleFile) : null;
  const geoZip = !!geo?.zip && geo.zip.el === f.el && key === "postal_code";
  // Named in a refusal, the ZIP code or a list above it: the address is entered afresh from the ZIP code, never by choosing
  // a list above it again, which would empty the ZIP code.
  if (geoZip && current && [f, ...geo!.above].some((g) => named(g.label))) {
    await clearGeoAbove(geo!, profile, facts.soleFile);
    if (readValue(f)) await clearChoice(f);
    current = readValue(f);
  }
  if (current && named(f.label) && write && !(geo?.zip && !geoZip && geo.above.some((a) => a.el === f.el))) {
    if (f.kind === "text" || f.kind === "textarea") { const box = f.el as HTMLInputElement; setNativeValue(box, ""); fire(box, "input"); }
    current = "";
  }
  // A country the site chose itself (Workday sets Country and the phone's country code from the browser's locale:
  // India, for this candidate) is not the candidate's answer: kept, it made Workday demand a 6-digit Indian PIN for a
  // U.S. ZIP code (HP, Csiweb, Walmart, 8 Nov 2026). When it is not the profile's country, Kestrel chooses again.
  if (current && (key === "country" || key === "phone_country") && CHOICE_KINDS.has(f.kind)) {
    const want = resolveValue(key, profile);
    if (want.kind === "value" && matchOption(key, want.value, [current]) < 0) current = "";
  }
  // A name or phone the site filled in itself, from the résumé it parsed (Oracle's "Import profile"), is not the record: the
  // owner's résumé reads "Prabhjot S. A." and an older number, so ADI, Hilton and Photon held Last Name "A", that number and
  // a signature "Prabhjot A" (8 Nov 2026). One that disagrees with the profile is entered again from it.
  if (current && write && f.kind === "text" && (key === "first_name" || key === "last_name" || key === "phone") && !agreesWithProfile(key, current, profile)) {
    const box = f.el as HTMLInputElement;
    setNativeValue(box, "");
    fire(box, "input");
    current = "";
  }
  // Oracle's e-signature ("Full Name") must share a word with the Last Name the form holds (its own check, read from its
  // script on 8 Nov 2026), and Photon refused one: "The e-signature isn't valid". It is signed with the names as the form
  // holds them, and a signature left there that shares no word with that last name is signed again.
  const signer = ats === "oracle" && key === "full_name" && f.kind === "text" && write ? formNames(f, facts.soleFile) : null;
  if (current && signer && !signer.last.toLowerCase().split(/\s+/).some((w) => current.toLowerCase().split(/\s+/).includes(w))) current = "";
  if (current && f.kind !== "checkbox") {
    // A bare "Yes" an earlier fill put in Oracle's "Length of Willing to Relocate" (a whole number) or "Relocation
    // Reason": Oracle then refused the page, "Enter a whole number" (Photon, 8 Nov 2026). Both are optional: emptied.
    if (write && !f.required && (f.kind === "text" || f.kind === "textarea") && /^(yes|no)$/i.test(current.trim()) && /\b(length|how long|duration|reason)\b/i.test(f.label)) {
      const box = f.el as HTMLInputElement | HTMLTextAreaElement;
      setNativeValue(box, "");
      fire(box, "input");
      fire(box, "change");
      return done("unanswered", { reason: "Emptied: an earlier fill had put a Yes / No here" });
    }
    // A ZIP or town already chosen (an earlier pass over this form): its county still answers a County list below.
    if (key === "postal_code" || key === "city") notePlace(key, current);
    return done("kept", { value: current });
  }

  // ---- single checkbox ----------------------------------------------------
  if (f.kind === "checkbox") {
    // Oracle's "Use for communication" beside the email address (its row is "email-preferred-channel--checkbox"): where the
    // site verifies phone numbers it wants one channel to write to, and the email the candidate applies with is that
    // channel. Emerson's run stopped on it as a question for the candidate (8 Nov 2026).
    if (ats === "oracle" && f.el.closest(".email-preferred-channel--checkbox")) {
      if (current) return done("kept", { value: "checked" });
      if (!write) return done("suggested", { suggestion: "checked", source: "profile" });
      return from(await writeCheckbox(f, true), "profile");
    }
    if (key === "exp_current") {
      const r = resolveSectionValue(key, index, profile);
      if (r.kind !== "value") return done("unanswered", { reason: "No matching role in your profile" });
      const want = r.value === "yes";
      if ((f.el as HTMLInputElement).checked === want) return done("kept", { value: want ? "checked" : "not checked" });
      if (!write) return done("suggested", { suggestion: want ? "checked" : "not checked", source: "profile" });
      return from(await writeCheckbox(f, want), "profile");
    }
    if (key === "acknowledgement") {
      if (current) return done("kept", { value: "checked" });
      // "I acknowledge and understand the above", where the above forbids AI-written answers: a promise only the candidate
      // can make. Makai Labs' was ticked (Ashby, UAT 30 Oct 2026, Ishwarya).
      // A rule for interviews only is the candidate's standing answer to give (ai_policy: Santander, 8 Nov 2026), never assumed.
      const near = nearbyText(f).toLowerCase();
      // Reported as restricted, not as an acknowledgement: Autopilot ticks every open acknowledgement under its consent rule,
      // and ticked this one (agent, 9 Nov 2026).
      if (AI_ATTESTATION.test(near) && !(interviewAiPolicy(near) && resolveValue("ai_policy", profile).kind === "value")) return done("needs_you", { key: "restricted", sensitive: true, reason: "AI-use attestation — Kestrel never fills this" });
      if (resolveValue(key, profile).kind !== "value") return done("needs_you", { reason: "An acknowledgement — tick it yourself, or let Kestrel do it under Profile → Standing answers" });
      if (!write) return done("suggested", { suggestion: "checked", source: "profile" });
      return from(await writeCheckbox(f, true), "profile");
    }
    if (key === "marketing_consent" || key === "onsite" || key === "previous_employee" || key === "employee_relations" || key === "arbitration") {
      const r = resolveValue(key, profile);
      if (r.kind !== "value") return f.required ? done("needs_you", { reason: "Tick this yourself if it applies" }) : null;
      const want = r.value === "yes";
      if ((f.el as HTMLInputElement).checked === want) return done("kept", { value: want ? "checked" : "left unchecked, as you set" });
      if (!write) return done("suggested", { suggestion: want ? "checked" : "not checked", source: "profile" });
      return from(await writeCheckbox(f, want), "profile");
    }
    if (current) return done("kept", { value: "checked" });
    // A lone required "Yes" under a question about receiving updates or messages ("Would you like to receive updates about
    // the interview process…?", Prosper, 9 Nov 2026): the candidate's standing answer on updates and marketing settles it.
    if (f.required && /^\s*(yes|i agree|i consent|agree|opt[- ]?in)\s*\*?\s*$/i.test(f.label) && asksForUpdates(nearbyText(f))) {
      const r = resolveValue("marketing_consent", profile);
      if (r.kind === "value" && r.value === "yes") {
        if (!write) return done("suggested", { suggestion: "checked", source: "profile" });
        return from(await writeCheckbox(f, true), "profile");
      }
    }
    // An unknown tick box is a commitment; we only repeat one you made before.
    const hit = bestMemoryMatch(f.label, company, answers, companyAliases);
    if (hit && hit.score >= MEMORY_AUTO && /^(yes|checked|true)$/i.test(hit.item.answer)) {
      if (!write) return done("suggested", { suggestion: "checked", source: "memory" });
      return from(await writeCheckbox(f, true), "memory");
    }
    return f.required ? done("needs_you", { reason: "Tick this yourself if it applies" }) : null;
  }

  // ---- profile-backed keys ------------------------------------------------
  const resolved = key.startsWith("exp_") || key.startsWith("edu_") ? resolveSectionValue(key, index, profile) : resolveFor(key, f.label, profile);

  if (resolved.kind === "value") {
    if (!write) {
      if (DATE_KEYS.has(key) && f.kind !== "date_parts" && !dateText(f, key, resolved.value)) return done("unanswered", { reason: "Your profile has only the year for this date — enter it yourself" });
      if (key === "start_date" && wantsDate(f) && !parseYearMonth(resolved.value)?.month) return done("unanswered", { reason: "This box wants a calendar date — pick it yourself" });
      return done("suggested", { suggestion: displayValue(key, resolved.value), source: "profile" });
    }

    if (f.kind === "date_parts") {
      const ym = parseYearMonth(resolved.value);
      if (!ym) return done("unanswered", { reason: "Date not in your profile" });
      return from(await writeDateParts(f, ym, bridge), "profile");
    }
    // A date split over two controls (Greenhouse's education block): the month from a list, the year typed.
    const part = (key === "edu_start" || key === "edu_end" || key === "exp_start" || key === "exp_end") ? datePart(f) : null;
    if (part) {
      const ym = parseYearMonth(resolved.value);
      const want = part === "year" ? ym?.year : ym?.month;
      if (!want) return done("unanswered", { reason: part === "month" ? "Your profile has only the year for this date — pick the month yourself" : "Date not in your profile" });
      if (!CHOICE_KINDS.has(f.kind)) return from(await writeText(f, want, bridge), "profile");
      const name = MONTHS[Number(want) - 1] ?? "";
      for (const say of part === "month" ? [name, name.slice(0, 3), want, String(Number(want))] : [want]) {
        const r = await writeChoice(f, "custom", say, bridge);
        if (r.ok) return done("filled", { value: r.shown, source: "profile" });
        if (!r.noMatch) return done("failed", { reason: r.reason });
      }
      return done("unanswered", { reason: "This list has no row for that date — pick it yourself" });
    }
    // An address is typed, never picked: a box that suggests addresses as you type (Paylocity, Breezy,
    // Teamtailor) still takes the text, and the nearest suggestion to a real address is someone else's.
    if (key === "address" && (f.kind === "combobox" || f.kind === "text")) {
      const b = profile.basics;
      const line = facts.loneAddress ? [b.address, b.city, [b.region, b.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ") : resolved.value;
      return from(await writeText(f, line, bridge), "profile");
    }
    if (CHOICE_KINDS.has(f.kind) || f.kind === "checkbox_group") {
      // "Permanent or temporary right to work" is answered from the candidate's citizenship, which speaks for home only.
      if (key === "work_permit_kind" && roleAbroad(profile, input.jobLocation)) return done("unanswered", { reason: "This asks about your right to work in another country — answer it yourself" });
      // Lists that put the profile's question in their own words (a work-authorization status, several
      // flavours of "yes": already there / will relocate): the profile says which row is true.
      let which = (key === "onsite" || key === "relocate") && resolved.value === "yes" ? pickLocationOption(f.label, f.options, profile, input.jobLocation) : -1;
      if (which < 0 && f.options.length) which = resolveChoice(key, f.label, f.options, profile, { jobLocation: input.jobLocation });
      let r = which >= 0 ? await writeChoice(f, "custom", f.options[which], bridge) : await writeChoice(f, key, resolved.value, bridge);
      // An Oracle ZIP code its search did not find: a town and county an earlier attempt left confine the search to their
      // county ("30320, Atlanta, Clayton" for a Fulton County ZIP code: Nokia, Hilton, ADI, 8 Nov 2026). Emptied, it is searched again.
      if (geoZip && !r.ok && r.noMatch && (await clearGeoAbove(geo!, profile, facts.soleFile))) r = await writeChoice(f, key, resolved.value, bridge);
      // Chosen: Oracle now fills the town, county and state above it. Choosing one of them meanwhile would empty the ZIP code.
      if (geoZip && r.ok) await geoFilled(geo!.block, facts.soleFile);
      // A list that only shows its rows once opened: the same reading, now that they are known.
      if (!r.ok && r.noMatch && r.options?.length) {
        const late = resolveChoice(key, f.label, r.options, profile, { jobLocation: input.jobLocation });
        if (late >= 0) r = await writeChoice(f, "custom", r.options[late], bridge);
      }
      // "Where are you located?" offered as a list of states (Cobalt, 8 Nov 2026) or countries: the part of
      // "Atlanta, Georgia, United States" that is one of its rows, the most specific first.
      if (!r.ok && r.noMatch && (key === "location" || key === "city")) {
        const rows = r.options?.length ? r.options : f.options;
        for (const part of resolved.value.split(",").map((x) => x.trim()).filter(Boolean)) {
          const i = rows.findIndex((o) => o.trim().toLowerCase() === part.toLowerCase());
          if (i >= 0) { r = await writeChoice(f, "custom", rows[i], bridge); break; }
        }
      }
      // A self-identification list under a legal notice, read as an acknowledgement by its label because Workday's list
      // shows its rows only once opened (Sysco's VEVRAA text, 8 Nov 2026; classify() catches it when the rows are known).
      if (!r.ok && r.noMatch && r.options?.length && key === "acknowledgement") {
        const asks = classifyByOptions(r.options.filter((o) => o.trim() && !/^select one$/i.test(o.trim())));
        const want = asks === "veteran" || asks === "disability" || asks === "gender" || asks === "race" ? resolveValue(asks, profile) : null;
        if (asks && want?.kind === "value") {
          const again = await writeChoice(f, asks, want.value, bridge);
          if (again.ok) return done("filled", { key: asks, value: again.shown, source: "profile" });
        }
      }
      // Rows shown only once opened that say what the list asks, read as classify() reads them when they are on the page from
      // the start (8 Nov 2026): a U.S.-person question whose rows are a citizenship list ("US Citizen / Lawful Permanent
      // Resident / Protected Person / None", Muon Space), and a question worded about citizenship whose rows are clearance
      // levels ("None / Public Trust / … / TS/SCI", Defense Unicorns) or a sanctions list.
      if (!r.ok && r.noMatch && r.options?.length && (key === "us_person" || key === "us_citizen" || key === "citizenship")) {
        const asks = classifyByOptions(r.options.filter((o) => o.trim() && !/^select( one)?\.*$/i.test(o.trim())));
        const fits = key === "us_person" ? asks === "us_citizen" : asks === "clearance" || asks === "sanctions";
        const want = fits && asks ? resolveFor(asks, f.label, profile) : null;
        if (asks && want?.kind === "value") {
          const again = await writeChoice(f, asks, want.value, bridge);
          if (again.ok) return done("filled", { key: asks, value: again.shown, source: "profile" });
        }
      }
      // U.S. forms that ask "Ethnicity" and "Race" separately mean Hispanic-or-not by the first.
      if (!r.ok && r.noMatch && key === "race" && /ethnic/i.test(f.label) && !/\brace\b/i.test(f.label)) {
        const h = resolveValue("hispanic", profile);
        if (h.kind === "value") r = await writeChoice(f, "hispanic", h.value, bridge);
      }
      if (r.ok) return done("filled", { value: r.shown, source: "profile" });
      if (!r.noMatch) return done("failed", { reason: r.reason });
      // What the list did offer goes with the item: the candidate (or a draft) can choose from it.
      if (r.options?.length && !item.options?.length) item.options = r.options;
      // Declined, but a required list has no way to decline (Thrivent, Texas Capital, 8 Nov 2026): the candidate's
      // own answer for exactly that case, when they have given one. Optional lists stay unanswered.
      if (sensitive && resolved.value === "decline" && f.required && (key === "gender" || key === "hispanic")) {
        const d = profile.demographics;
        const fallback = key === "gender" ? d.genderIfRequired : d.hispanicIfRequired;
        if (fallback) {
          const again = await writeChoice(f, key, fallback, bridge);
          if (again.ok) return done("filled", { value: again.shown, source: "profile", reason: "This list has no way to decline: your answer for that case" });
        }
      }
      // Our saved answer does not map onto these options. For eligibility / EEO that is a hard stop…
      if (sensitive) {
        return done("needs_you", {
          reason: /did not (load|open)/.test(r.reason) ? "This list did not load its options — choose it yourself"
            : resolved.value === "decline" ? "Your profile says you prefer not to answer, and this list has no such option — choose it yourself"
            : "Your saved answer does not match these options — choose it yourself",
        });
      }
      // …for everything else the label was probably a differently-shaped question; treat it as one. Its reason, if
      // nothing remembered answers it, is the list's, not "not in your profile" (ADI, 8 Nov 2026: the ZIP was there).
      return custom(f, item, input, /did not (load|open)/.test(r.reason) ? "This list did not load its options — choose it yourself" : `Your saved answer (${resolved.value.slice(0, 40)}) is not one of this list's options — choose it yourself`);
    }
    if (key === "acknowledgement") {
      // A text box under an acknowledgement is a typed-name signature; anything longer is not ours to write.
      if (f.kind !== "text") return done("needs_you", { reason: "Acknowledgement — read and complete this one yourself" });
      const name = resolveValue("full_name", profile);
      return name.kind === "value" ? from(await writeText(f, name.value, bridge), "profile") : done("needs_you", { reason: "Add your name to your profile" });
    }
    let value = DATE_KEYS.has(key) ? dateText(f, key, resolved.value) : displayValue(key, resolved.value);
    if (signer) value = `${signer.first || profile.basics.firstName} ${signer.last}`.trim();
    // A date box wants a full date; the profile may only know the year, or hold words ("two weeks after offer").
    if (DATE_KEYS.has(key) && !value) return done("unanswered", { reason: "Your profile has only the year for this date — enter it yourself" });
    if (key === "start_date" && wantsDate(f) && !parseYearMonth(resolved.value)?.month) return done("unanswered", { reason: "This box wants a calendar date — pick it yourself" });
    if (key === "exp_location" && /^(city|town)$/i.test(f.label.trim())) value = value.split(",")[0].trim();
    if (key === "salary") {
      // In the period the question asks for (a year, a month, an hour); a number-only box gets the middle of the range.
      // Workday's number questions are plain text boxes that keep only the digits of what is typed: a range
      // "$150,000–$200,000" became 150000200000, "too large" (Evolent, 30 Oct 2026). One figure there.
      const numeric = f.inputType === "number" || /numeric|decimal/.test(f.el.getAttribute("inputmode") || "") || ats === "workday";
      const question = `${f.label} ${f.el.getAttribute("placeholder") || ""}`;
      const said = salaryAnswer(profile, question, numeric);
      if (!said) return done("unanswered", { reason: "This asks for pay in a different currency from your salary expectation — answer it yourself" });
      const w = await writeText(f, said, bridge);
      // Any other box that strips a range down to its digits gets the single figure instead.
      const box = f.el as HTMLInputElement;
      if (w.ok && !numeric && /^\d{9,}$/.test((box.value || "").replace(/[,.\s]/g, ""))) {
        const one = salaryAnswer(profile, question, true);
        if (one) return from(await writeText(f, one, bridge), "profile");
      }
      return from(w, "profile");
    }
    return from(await writeText(f, value, bridge, { typeahead: key === "location" || key === "city" }), "profile");
  }

  if (resolved.kind === "empty") {
    if (key === "acknowledgement") return done("needs_you", { reason: "An acknowledgement — complete it yourself, or let Kestrel do it under Profile → Standing answers" });
    if (sensitive) return done("needs_you", { reason: "Set your answer once in your profile and Kestrel will reuse it. It is never guessed." });
    if (key === "exp_end" && profile.experience[index]?.current) return null; // current role has no end date
    // Fall through to memory: the user may have answered this on an earlier form.
  }

  // A required Facebook or X box the record has no profile for: "facebook.com" / "x.com" (socialSite). The full address
  // where the box is a URL box, or where the site turned the bare one down; optional boxes stay empty. The full address
  // ends in "/": SmartRecruiters takes "https://facebook.com/" as a Facebook profile URL and turns down
  // "https://facebook.com" (Sportradar, 9 Nov 2026), so it gets the full address from the start. Its X box takes only a
  // handle, never an address: a required one there is the candidate's to fill, unless they saved a handle for it.
  if (f.required && (f.kind === "text" || f.kind === "textarea")) {
    const site = socialSite(key, f.label);
    const saved = site === "x.com" && ats === "smartrecruiters" ? bestMemoryMatch(f.label, company, answers, companyAliases) : null;
    if (site === "x.com" && ats === "smartrecruiters" && !(saved && saved.score >= MEMORY_AUTO)) return done("needs_you", { reason: "SmartRecruiters takes only an X handle here, not an address — enter yours" });
    if (site && !saved) {
      const say = named(f.label) || (f.el as HTMLInputElement).type === "url" || ats === "smartrecruiters" ? `https://${site}/` : site;
      if (!write) return done("suggested", { suggestion: say, source: "profile" });
      return from(await writeText(f, say, bridge), "profile");
    }
  }

  // "Do you live in the Bay Area?", "Is the position within the state of Maryland?": Yes / No from where the candidate
  // lives, or where the posting is, when the question names a place Kestrel can place.
  if (key === "custom" && CHOICE_KINDS.has(f.kind) && f.kind !== "multiselect") {
    const real = f.options.map((o) => o.trim()).filter(Boolean);
    const yesNo = !real.length || (real.length <= 3 && real.some((o) => /^yes\b/i.test(o)) && real.some((o) => /^no\b/i.test(o)));
    // An answer the candidate saved for this question comes first (custom() below uses it).
    const saved = bestMemoryMatch(f.label, company, answers, companyAliases);
    const said = yesNo && !(saved && saved.score >= MEMORY_AUTO) ? residenceAnswer(f.label, profile, input.jobLocation) : null;
    if (said) {
      if (!write) return done("suggested", { suggestion: said === "yes" ? "Yes" : "No", source: "profile" });
      const r = await writeChoice(f, "custom", said === "yes" ? "Yes" : "No", bridge);
      if (r.ok) return done("filled", { value: r.shown, source: "profile" });
    }
  }

  // A County list under the address (Oracle's "County", "County/Borough"): the county of the row chosen for the
  // candidate's ZIP code or town a moment ago ("30318, Atlanta, Fulton, GA"). GCI and Subaru stopped on it (8 Nov 2026).
  if (key === "custom" && CHOICE_KINDS.has(f.kind) && /^\s*county\b/i.test(f.label) && homeCounty()) {
    if (!write) return done("suggested", { suggestion: homeCounty(), source: "profile" });
    const r = await writeChoice(f, "city", homeCounty(), bridge);
    if (r.ok) return done("filled", { value: r.shown, source: "profile" });
  }

  return custom(f, item, input);
}

/** Does this text name that employer ("AtoB", "Ramp's", "Lead Bank")? Short or generic names count only as whole words. */
function namesEmployer(text: string, company?: string): boolean {
  if (!company) return false;
  const core = company.replace(/\b(inc|llc|ltd|corp|corporation|co|company|technologies|labs|group|holdings)\b\.?/gi, "").replace(/[^\p{L}\p{N}\s&.-]/gu, "").trim();
  if (core.length < 2) return false;
  const esc = core.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}('s)?([^\\p{L}\\p{N}]|$)`, "iu").test(text);
}

/**
 * Whether a name or phone already in a box is the profile's: the same number (its last ten digits), or a name made only of
 * the candidate's own words that keeps the field's own end of it ("Prabhjot" + "Singh Ahluwalia" splits the same name).
 */
function agreesWithProfile(key: "first_name" | "last_name" | "phone", current: string, p: EngineInput["profile"]): boolean {
  if (key === "phone") {
    const digits = (s: string) => s.replace(/\D/g, "").slice(-10);
    const want = digits(p.basics.phone || "");
    return !want || digits(current) === want;
  }
  const words = (s: string) => s.toLowerCase().split(/[\s.,'’-]+/).filter((w) => w.length > 1);
  const own = words(key === "first_name" ? p.basics.firstName : p.basics.lastName);
  if (!own.length) return true;
  const full = words(`${p.basics.firstName} ${p.basics.lastName}`);
  const cur = words(current);
  return cur.length > 0 && cur.every((w) => full.includes(w)) && cur.includes(key === "first_name" ? own[0] : own[own.length - 1]);
}

/** "Address Line 2", "Address 3", "Home Address - Line 2": the lines after the street. */
const LATER_ADDRESS_LINE = /\baddress\b.{0,12}\b(line\s*)?[23]\b|\b(line\s*)?[23]\b.{0,6}\baddress\b/i;
/** A line of the address after the street: the record has none, and nothing (agent, drafter) makes one up. */
export const laterAddressLine = (label: string): boolean => LATER_ADDRESS_LINE.test(label);

/** Employer-specific question: answer memory first, otherwise leave it for the AI draft / the user. */
async function custom(f: Field, item: ReportItem, input: EngineInput, why?: string): Promise<ReportItem> {
  const write = input.write !== false;
  // Only the candidate answers these (proficiency, debarment, cover letters…): not from memory, not as a suggestion.
  const own = ownerOnly(f.label, { company: input.company, languages: input.profile.extras.languages });
  if (own?.always) return Object.assign(item, { status: "needs_you" as Status, reason: own.reason });
  const found = bestMemoryMatch(f.label, input.company, input.answers, input.companyAliases);
  // A later address line saved as the whole address, street included, repeated the street there (Photon's Address Line 2
  // and 3, 8 Nov 2026). The record has no second line: such an answer is never used.
  const street = (input.profile.basics.address || "").trim().toLowerCase();
  const hit = found && street && LATER_ADDRESS_LINE.test(f.label) && found.item.answer.toLowerCase().includes(street) ? null : found;
  // What the record does not settle (a bond refused, past pay) is answered from memory only in the candidate's own words:
  // never from an answer the agent or the drafter once wrote.
  if (own && hit && hit.item.source !== "user") return Object.assign(item, { status: "unanswered" as Status, reason: own.reason });
  // A list that only shows its rows once opened: look, so that a drafted answer (and the candidate) can pick from them.
  // Also when a saved answer is only offered: BDX's "How many years of relevant experience…" (Workday, 8 Nov 2026) went to
  // the agent with no rows, because a loosely similar saved answer had skipped the look.
  const peekRows = async () => {
    if (!write || item.options?.length || (f.kind !== "combobox" && f.kind !== "listbox_button")) return;
    // Probed with a space: a list that opens only on typing (react-select, when the tab is in the background and the click's
    // focus never lands) shows every row for it, where a sentinel character filtered them all away and the agent was given
    // no options (InterSystems' "Job Location", Greenhouse, 8 Nov 2026). A space matches no row, so nothing is chosen.
    const peek = await writeChoice(f, "custom", " ", input.bridge).catch(() => null);
    if (peek && !peek.ok && peek.options?.length) { item.options = peek.options; if (peek.options.length >= ROWS_KEPT) item.optionsPartial = true; }
  };
  if (!hit) {
    item.status = "unanswered";
    if (item.key !== "custom") item.reason = why ?? "Not in your profile yet";
    const probed = !item.options?.length;
    await peekRows();
    // Rows that say what the list asks, as classify() reads them when they are on the page from the start: Recar's and
    // Thyssenkrupp's "You answered 'Yes' to the previous question. Please choose the answer below…" offers "I have an active
    // temporary work permit" / "I am authorized to work permanently in the country", shown only once opened (8 Nov 2026).
    const asks = probed && item.options?.length ? classifyByOptions(item.options.filter((o) => o.trim() && !/^select one$/i.test(o.trim()))) : null;
    const want = asks ? resolveFor(asks, f.label, input.profile) : null;
    if (asks && want?.kind === "value") {
      const r = await writeChoice(f, asks, want.value, input.bridge);
      if (r.ok) return Object.assign(item, { key: asks, sensitive: SENSITIVE_KEYS.has(asks), status: "filled" as Status, value: r.shown, source: "profile" as const, reason: undefined });
    }
    return item;
  }
  const answer = hit.item.answer;
  const isChoice = CHOICE_KINDS.has(f.kind) || f.kind === "checkbox_group";
  // An answer that names the employer it was written for is that employer's alone: another one must
  // never see it, not even as a suggestion (Lead Bank was given AtoB's "Additional information", 30 Oct 2026).
  // Leaving it out lets a fresh draft be written for this employer instead.
  const other = (hit.item as { company?: string }).company;
  if (!hit.forThisCompany && !isChoice && namesEmployer(answer, other)) {
    item.status = "unanswered";
    await peekRows();
    return item;
  }
  // Prose written for a question that names the employer ("Why Stripe?") almost always names it in the
  // answer too, so it is only ever offered for review. Prose written for another employer is never entered
  // by itself either ("Why are you a good fit?" answered for a payments company, given to a health one):
  // only short factual answers travel. Written for this very employer, it is exactly what the candidate prepared.
  const companySpecific = hit.item.normalized.includes("{company}") && !hit.forThisCompany;
  const prose = f.kind === "textarea" || answer.length > 160;
  const auto = hit.score >= MEMORY_AUTO && (isChoice || hit.forThisCompany || (!companySpecific && !prose));
  if (!auto || !write) {
    await peekRows();
    return Object.assign(item, { status: "suggested" as Status, suggestion: answer, source: "memory" as const });
  }

  const r = f.kind === "checkbox_group" ? await writeCheckboxGroup(f, answer)
    : isChoice ? await writeChoice(f, "custom", answer, input.bridge)
    : await writeText(f, answer, input.bridge);
  if (r.ok) return Object.assign(item, { status: "filled" as Status, value: r.shown, source: "memory" as const });
  // The saved answer is not one of the rows: the rows the list showed go with it, for the agent to choose from.
  const rows = r.ok ? undefined : r.options;
  if (rows?.length && !item.options?.length) { item.options = rows; if (rows.length >= ROWS_KEPT) item.optionsPartial = true; }
  else await peekRows();
  return Object.assign(item, { status: "suggested" as Status, suggestion: answer, source: "memory" as const, reason: r.reason });
}

/** Discover, classify and (unless `write: false`) fill every field on the current page / step. */
export async function runAutofill(input: EngineInput): Promise<FillReport> {
  const { doc } = input;
  const root = input.root ?? doc;
  const loc = doc.defaultView?.location ?? { hostname: "", pathname: "" };
  const ats = detectAts(loc, doc);
  const win = doc.defaultView;
  const scroll = win ? { x: win.scrollX, y: win.scrollY } : null;

  // A sign-in page, an email check, a consent notice or a bot check is the candidate's alone: its
  // email box and its "I agree" are not application fields. (A long form that also asks for a new
  // account's password is still an application; the password boxes are skipped as always.)
  const wall = detectGate(doc, ats.id);
  if (wall && wall.kind !== "password") return { ats, step: currentStep(doc, ats.id), items: [], stats: tally([]) };

  // The employer, as the page names it and (on Workday) as the tenant's address does.
  setEmployer([input.company, ats.id === "workday" ? loc.hostname.split(".")[0] : ""].filter(Boolean).join(" "));
  setHome(input.profile.basics.region, stateCode(input.profile.basics.region));
  if (input.write !== false) await prepareSite(doc, ats.id, input.profile);

  // Frameworks replace DOM nodes when they re-render, so a field found earlier may be gone by the
  // time we reach it. Fields are tracked by a stable signature and re-discovered when that happens.
  const scanFields = () => {
    const seen = new Map<string, number>();
    return discoverFields(root).filter((f) => !input.skipUids?.has(f.uid)).map((f) => {
      const base = `${f.kind}|${f.name}|${f.label}|${f.section?.index ?? ""}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      return { f, sig: `${base}#${n}` };
    });
  };
  let queue = scanFields();
  const soleFile = queue.filter((q) => q.f.kind === "file").length === 1;
  const keys = new Set(queue.map((q) => classify(q.f, soleFile, ats.id).key));
  const facts: FormFacts = { soleFile, loneAddress: keys.has("address") && !keys.has("city") && !keys.has("state") && !keys.has("postal_code") };
  // Uploads go first: several ATSs parse the resume and re-render the form with their own prefill.
  // We let that finish, then fill around it (prefilled values are kept, not fought over).
  queue.sort((a, b) => Number(b.f.kind === "file") - Number(a.f.kind === "file"));
  const ordered = <T extends { f: Field }>(q: T[]) => (ats.id === "oracle" && input.write !== false ? zipFirst(q, soleFile) : q);
  queue = ordered(queue);
  let uploaded = false;
  let resumeGiven = false;
  const done = new Set<string>();
  const items: ReportItem[] = [];
  const bySig = new Map<string, ReportItem>();
  /** The control each item was made from: a redraw can take it away (below). */
  const fieldOf = new Map<ReportItem, Field>();
  let rescans = 0;
  // One at a time: only one dropdown can be open at once.
  for (let i = 0; i < queue.length; i++) {
    const { f, sig } = queue[i];
    if (done.has(sig)) continue;
    if (!f.el.isConnected) {
      if (rescans++ >= 8) break;
      queue = ordered(scanFields());
      i = -1;
      continue;
    }
    done.add(sig);
    // One resume per form: a second upload control for it (Dayforce has "import" and "attach") is the same file slot.
    if (f.kind === "file" && resumeGiven && classify(f, soleFile, ats.id).key === "resume") continue;
    let item: ReportItem | null;
    try {
      item = await fillOne(f, input, facts, ats.id);
    } catch (e) {
      item = { uid: f.uid, label: f.label, key: "custom", kind: f.kind, required: f.required, sensitive: false, status: "failed", reason: e instanceof Error ? e.message : String(e) };
    }
    if (item) { items.push(item); bySig.set(sig, item); fieldOf.set(item, f); input.onItem?.(item); }
    // Workday draws Name, Address and Phone again for the country just chosen: India's "Local Given Name(s)" and states
    // go, the United States' come. Filled before that, GSK's State was tried on India's list and Guidewire's Phone was
    // left (8 Nov 2026). So: wait for the redraw (if any), then go on with what the page now shows.
    if (input.write !== false && ats.id === "workday" && item?.status === "filled" && (item.key === "country" || item.key === "phone_country")) {
      const others = queue.map((q) => q.f.el).filter((el) => el !== f.el && el.isConnected);
      if (await waitFor(() => others.some((el) => !el.isConnected), 2500, 100)) await settle(doc, 500, 5000);
      queue = scanFields();
      i = -1;
      continue;
    }
    if (f.kind === "file" && item?.status === "filled") uploaded = true;
    if (f.kind === "file" && item?.key === "resume") resumeGiven = true;
    const nextIsFile = queue[i + 1]?.f.kind === "file";
    if (uploaded && !nextIsFile) {
      uploaded = false;
      await settle(doc, 600, 6000);
    }
  }
  // Answers can reveal follow-up questions ("where will you work from?" → "can you come to that office?").
  // Look again until the form stops growing.
  for (let pass = 0; pass < 4; pass++) {
    if (input.write !== false) await settle(doc, 350, 1500);
    const fresh = scanFields().filter((q) => !done.has(q.sig));
    if (!fresh.length) break;
    for (const { f, sig } of fresh) {
      done.add(sig);
      if (!f.el.isConnected) continue;
      // The same control read again, now with its label or required mark drawn: one question, not a second one.
      // SmartRecruiters draws them after its boxes, and every box was reported twice; the agent's answer to "X (fka
      // Twitter)" went to the first, unlabelled copy and the second stayed a blocker (Mirantis, 8 Nov 2026).
      const twin = items.find((i) => i.uid === f.uid);
      if (twin && (twin.status === "filled" || twin.status === "kept")) {
        // (An upload keeps the name its role gives it: its label can change to the file's name once it has one.)
        Object.assign(twin, { label: twin.kind === "file" ? twin.label : f.label || twin.label, required: twin.required || f.required });
        bySig.set(sig, twin);
        continue;
      }
      let item: ReportItem | null;
      try {
        item = await fillOne(f, input, facts, ats.id);
      } catch (e) {
        item = { uid: f.uid, label: f.label, key: "custom", kind: f.kind, required: f.required, sensitive: false, status: "failed", reason: e instanceof Error ? e.message : String(e) };
      }
      if (item && twin) {
        // Still open: the better-informed reading replaces the first.
        const old = twin as unknown as Record<string, unknown>;
        for (const k of Object.keys(old)) if (!(k in item)) delete old[k];
        Object.assign(twin, item);
        bySig.set(sig, twin);
        fieldOf.set(twin, f);
        input.onItem?.(twin);
        continue;
      }
      if (item) { items.push(item); bySig.set(sig, item); fieldOf.set(item, f); input.onItem?.(item); }
    }
  }

  // Last look. A form can quietly clear an earlier answer when a later one lands (a question that
  // depends on the location, say). Anything we reported as filled must still be there; if it is not,
  // enter it once more, and if it still does not hold, say so instead of leaving a false "filled".
  let latest: ReturnType<typeof scanFields> | null = null;
  if (input.write !== false && bySig.size) {
    await settle(doc, 400, 2500);
    const scan = scanFields();
    let wrote = false;
    const live = new Map(scan.map((q) => [q.sig, q.f]));
    for (const [sig, item] of bySig) {
      if (item.status !== "filled" || item.kind === "file") continue;
      const f = live.get(sig);
      // What was entered counts as there even when it is worded like an empty list's prompt: Greenhouse showed the clearance
      // level "None" as chosen, and this look read it as the prompt, so the run stopped on "cleared" (Defense Unicorns, 8 Nov 2026).
      if (!f || !f.el.isConnected || readValue(f, item.value)) continue;
      wrote = true;
      let again: ReportItem | null = null;
      try { again = await fillOne(f, input, facts, ats.id); } catch { /* reported below */ }
      if (again && again.status === "filled") { Object.assign(item, again); fieldOf.set(item, f); }
      else Object.assign(item, { status: "failed", value: undefined, reason: "The form cleared this answer after it was entered — set it yourself" });
      input.onItem?.(item);
    }
    // Items whose control a redraw took away (the old blocks Guidewire's report listed beside the new ones, its "Local
    // Given Name(s)"): one for a field drawn again now names the new control and, if it had no answer, is tried there
    // once; one for a field no longer asked is dropped, so it cannot hold the run up as a question nobody can answer.
    const after = wrote ? scanFields() : scan;
    wrote = false;
    const now = new Map(after.map((q) => [q.sig, q.f]));
    const claimed = new Set([...fieldOf.values()].filter((f) => f.el.isConnected).map((f) => f.uid));
    for (const [sig, item] of [...bySig]) {
      const was = fieldOf.get(item);
      // (An upload control that gives way to the file's name once it is sent is not a question gone.)
      if (!was || was.el.isConnected || item.kind === "file") continue;
      const f = now.get(sig);
      if (!f || claimed.has(f.uid)) { items.splice(items.indexOf(item), 1); bySig.delete(sig); fieldOf.delete(item); continue; }
      claimed.add(f.uid);
      fieldOf.set(item, f);
      item.uid = f.uid;
      if (item.status === "filled" || item.status === "kept") continue;
      wrote = true;
      let again: ReportItem | null = null;
      try { again = await fillOne(f, input, facts, ats.id); } catch { /* keeps what it had */ }
      if (again) { Object.assign(item, again); input.onItem?.(item); }
    }
    for (const { f, sig } of after) {
      if (done.has(sig) || claimed.has(f.uid) || !f.el.isConnected) continue;
      done.add(sig);
      wrote = true;
      let item: ReportItem | null;
      try { item = await fillOne(f, input, facts, ats.id); } catch { item = null; }
      if (item) { items.push(item); bySig.set(sig, item); fieldOf.set(item, f); input.onItem?.(item); }
    }
    latest = wrote ? null : after;
  }
  // Report in page order regardless of the order we filled in.
  const order = new Map((latest ?? scanFields()).map((q, n) => [q.f.uid, n]));
  items.sort((a, b) => (order.get(a.uid) ?? 1e6) - (order.get(b.uid) ?? 1e6));

  if (scroll && win && (win.scrollX !== scroll.x || win.scrollY !== scroll.y)) win.scrollTo(scroll.x, scroll.y);
  return { ats, step: currentStep(doc, ats.id), items, stats: tally(items) };
}

/** Insert one answer (an accepted suggestion or AI draft) into a previously reported field. */
export async function applyAnswer(doc: Document, uidValue: string, answer: string, bridge?: Bridge, key: FieldKey = "custom"): Promise<WriteResult> {
  const f = discoverFields(doc).find((x) => x.uid === uidValue);
  if (!f) return { ok: false, reason: "This field is no longer on the page" };
  // Workday's date group (month, day, year boxes): the agent's "2026-12-01" in its parts. Typed into the group's wrapper as
  // text, it threw, and the run hung with no result (agent, 9 Nov 2026).
  if (f.kind === "date_parts") {
    const d = /^\d{4}$/.test(answer.trim()) ? { year: answer.trim(), month: "" } : parseAnyDate(answer);
    return d ? writeDateParts(f, d, bridge) : { ok: false, reason: "Give the date as YYYY-MM-DD" };
  }
  if (f.kind === "checkbox_group") return writeCheckboxGroup(f, answer);
  // `key` says what kind of answer this is, so the right row is found whatever the form calls it ("I agree" for a yes to an acknowledgement).
  if (CHOICE_KINDS.has(f.kind)) return writeChoice(f, key, answer, bridge);
  if (f.kind === "checkbox") return writeCheckbox(f, /^(yes|checked|true)$/i.test(answer));
  // A date box takes the date in its own shape (12/01/2026 into a type=date box would be refused, ISO into a picker misread).
  if (f.kind === "text" && wantsDate(f)) return writeText(f, dateInto(f, answer) ?? answer, bridge);
  return writeText(f, answer, bridge);
}

/**
 * Several answers for one field (the agent's "English | Hindi"): a pick-several list takes them all, added one after the
 * other, where writing each alone cleared the one before (Workday's multiselect clears its chips first: only Hindi was left).
 */
export async function applyAnswers(doc: Document, uidValue: string, values: string[], bridge?: Bridge, key: FieldKey = "custom"): Promise<WriteResult> {
  const f = discoverFields(doc).find((x) => x.uid === uidValue);
  if (!f) return { ok: false, reason: "This field is no longer on the page" };
  const vs = values.map((v) => v.trim()).filter(Boolean);
  if (f.kind === "multiselect" && vs.length > 1) return writePromptList(f, vs, vs.length, bridge);
  if (f.kind === "checkbox_group") return writeCheckboxGroup(f, vs.join("; "));
  return applyAnswer(doc, uidValue, vs.join(" | "), bridge, key);
}

/** Current answers to employer questions, harvested at submit time so the next application can reuse them. */
export function collectAnswers(doc: Document, report: FillReport): Array<{ uid: string; question: string; answer: string; kind: "text" | "choice" }> {
  const byUid = new Map(discoverFields(doc).map((f) => [f.uid, f]));
  const out: Array<{ uid: string; question: string; answer: string; kind: "text" | "choice" }> = [];
  for (const item of report.items) {
    if (item.sensitive || item.key !== "custom" || !item.label) continue;
    const f = byUid.get(item.uid);
    if (!f || f.kind === "file" || f.kind === "checkbox") continue;
    const answer = readValue(f);
    if (!answer || answer.length > 4000) continue;
    out.push({ uid: item.uid, question: item.label, answer, kind: CHOICE_KINDS.has(f.kind) || f.kind === "checkbox_group" ? "choice" : "text" });
  }
  return out;
}
