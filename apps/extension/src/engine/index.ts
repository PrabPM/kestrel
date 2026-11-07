import {
  AI_ATTESTATION, KEY_LABELS, MEMORY_AUTO, SENSITIVE_KEYS, bestMemoryMatch, classifyByOptions, classifyField, classifySectionField, displayValue,
  parseYearMonth, pickLocationOption, resolveChoice, resolveFor, resolveSectionValue, resolveValue, salaryAnswer,
  type FieldKey, type FillStats, type Profile, type SavedAnswer,
} from "@kestrel/shared";
import { detectAts, type AtsId, type AtsInfo } from "./ats";
import { discoverFields, type Field, type FieldKind } from "./discover";
import { readValue, setEmployer, writeCheckbox, writeCheckboxGroup, writeChoice, writeDateParts, writeFile, writePromptList, writeText, type Bridge, type WriteResult } from "./drivers";
import { settle } from "./dom";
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
  /** Where the job is, as shown on the page; settles "are you based here or will you relocate?". */
  jobLocation?: string;
  resume?: File | null;
  bridge?: Bridge;
  /** false = report what would happen without touching the page. */
  write?: boolean;
  onItem?: (item: ReportItem) => void;
}

/** How many of the profile's skills go into a pick-several skills list. */
const SKILL_PICKS = 12;
const CHOICE_KINDS: ReadonlySet<FieldKind> = new Set(["select", "radio", "combobox", "listbox_button", "multiselect", "button_group"]);
const DATE_KEYS: ReadonlySet<FieldKey> = new Set(["exp_start", "exp_end", "edu_start", "edu_end", "graduation_date", "today"]);
/** Inside a work or education block these describe the employer or the school, not the candidate. */
const PERSONAL_KEYS: ReadonlySet<FieldKey> = new Set(["address", "city", "state", "postal_code", "country", "location", "phone", "phone_country", "email", "first_name", "last_name", "full_name"]);
const HOOKS = ["data-qa", "data-testid", "test-id", "data-test", "data-automation-id", "data-bi-id"];

/** A dropdown of dialling prefixes ("+1 US", "United States (+1)"), whatever it is labelled. */
function looksLikeDialCodes(f: Field): boolean {
  if (/^\+\d{1,4}\b|\(\+\d{1,4}\)\s*$/.test(readValue(f))) return true;
  return f.options.length >= 5 && f.options.filter((o) => /\+\d{1,4}\b/.test(o)).length / f.options.length > 0.8;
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
    if (sk) return { key: sk, index: f.section.index };
  }
  const c = classifyField({ label: f.label, name: f.name, id: f.id, autocomplete: f.autocomplete, type: f.inputType, choice: CHOICE_KINDS.has(f.kind) || f.kind === "checkbox" || f.kind === "checkbox_group", options: f.options });
  if (CHOICE_KINDS.has(f.kind) && (c.key === "custom" || c.key === "phone" || c.key === "country") && looksLikeDialCodes(f)) return { key: "phone_country", index: 0 };
  if (f.section && PERSONAL_KEYS.has(c.key)) return { key: "custom", index: 0 };
  if (c.key === "custom" || c.key === "restricted" || c.key === "work_authorization" || c.key === "phone" || c.key === "acknowledgement") {
    // A group can sit under a neighbouring field's label (a text-message consent under "Phone"): the options say what it is.
    const byOpts = classifyByOptions(f.options);
    if (byOpts && (c.key === "custom" || byOpts === "us_citizen" || (byOpts === "marketing_consent" && (c.key === "phone" || c.key === "acknowledgement")))) return { key: byOpts, index: 0 };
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
  // A whole date in a text box (a date picker): month/day/year, which pickers read as a local date. An ISO
  // "2026-12-01" is read as midnight UTC and shows as 30 November west of Greenwich (Ashby, 30 Oct 2026).
  if (ym.day && ym.month) return /dd\/mm/.test(hint) ? `${ym.day}/${ym.month}/${ym.year}` : `${ym.month}/${ym.day}/${ym.year}`;
  if (/\byear\b|yyyy$/.test(hint) && !/month|mm/.test(hint)) return ym.year;
  if ((key === "edu_start" || key === "edu_end" || key === "graduation_date") && !ym.month) return ym.year;
  return ym.month ? `${ym.month}/${ym.year}` : ym.year;
}

/** The field's label and the text around it (its question block, at most ~1,500 characters), for statements a tick box refers to. */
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
  const { profile, answers, company, bridge } = input;
  const write = input.write !== false;
  const { soleFile } = facts;
  const { key, why, index } = classify(f, soleFile, ats);
  // "If yes, please provide their name": an optional follow-up to the question above it. Left empty, it is
  // right whichever way that was answered; filled from the profile it can say "NA" under a No (Greenhouse, 30 Oct 2026).
  if (!f.required && (f.kind === "text" || f.kind === "textarea") && /^\s*\(?if (yes|so)\b|^\s*if you (answered|selected|chose|said) ["“'‘]?yes/i.test(f.label)) return null;
  const sensitive = SENSITIVE_KEYS.has(key);
  const item: ReportItem = {
    uid: f.uid, label: (f.kind === "file" && key !== "custom" ? KEY_LABELS[key] : f.label) || KEY_LABELS[key], key, kind: f.kind, required: f.required, sensitive,
    status: "unanswered", options: f.options.length ? f.options : undefined, maxLength: f.maxLength,
    section: f.section?.heading,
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
    return cur ? done("kept", { value: cur }) : done("needs_you", { reason: `${why ?? "Sensitive"} — Kestrel never fills this` });
  }

  const current = readValue(f);
  if (current && f.kind !== "checkbox") return done("kept", { value: current });

  // ---- single checkbox ----------------------------------------------------
  if (f.kind === "checkbox") {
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
      if (AI_ATTESTATION.test(nearbyText(f).toLowerCase())) return done("needs_you", { reason: "AI-use attestation — Kestrel never fills this" });
      if (resolveValue(key, profile).kind !== "value") return done("needs_you", { reason: "An acknowledgement — tick it yourself, or let Kestrel do it under Profile → Standing answers" });
      if (!write) return done("suggested", { suggestion: "checked", source: "profile" });
      return from(await writeCheckbox(f, true), "profile");
    }
    if (key === "marketing_consent" || key === "onsite" || key === "previous_employee" || key === "employee_relations") {
      const r = resolveValue(key, profile);
      if (r.kind !== "value") return f.required ? done("needs_you", { reason: "Tick this yourself if it applies" }) : null;
      const want = r.value === "yes";
      if ((f.el as HTMLInputElement).checked === want) return done("kept", { value: want ? "checked" : "left unchecked, as you set" });
      if (!write) return done("suggested", { suggestion: want ? "checked" : "not checked", source: "profile" });
      return from(await writeCheckbox(f, want), "profile");
    }
    if (current) return done("kept", { value: "checked" });
    // An unknown tick box is a commitment; we only repeat one you made before.
    const hit = bestMemoryMatch(f.label, company, answers);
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
      // Lists that put the profile's question in their own words (a work-authorization status, several
      // flavours of "yes": already there / will relocate): the profile says which row is true.
      let which = (key === "onsite" || key === "relocate") && resolved.value === "yes" ? pickLocationOption(f.label, f.options, profile, input.jobLocation) : -1;
      if (which < 0 && f.options.length) which = resolveChoice(key, f.label, f.options, profile, { jobLocation: input.jobLocation });
      let r = which >= 0 ? await writeChoice(f, "custom", f.options[which], bridge) : await writeChoice(f, key, resolved.value, bridge);
      // A list that only shows its rows once opened: the same reading, now that they are known.
      if (!r.ok && r.noMatch && r.options?.length) {
        const late = resolveChoice(key, f.label, r.options, profile, { jobLocation: input.jobLocation });
        if (late >= 0) r = await writeChoice(f, "custom", r.options[late], bridge);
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
      // Our saved answer does not map onto these options. For eligibility / EEO that is a hard stop…
      if (sensitive) return done("needs_you", { reason: /did not (load|open)/.test(r.reason) ? "This list did not load its options — choose it yourself" : "Your saved answer does not match these options — choose it yourself" });
      // …for everything else the label was probably a differently-shaped question; treat it as one.
      return custom(f, item, input);
    }
    if (key === "acknowledgement") {
      // A text box under an acknowledgement is a typed-name signature; anything longer is not ours to write.
      if (f.kind !== "text") return done("needs_you", { reason: "Acknowledgement — read and complete this one yourself" });
      const name = resolveValue("full_name", profile);
      return name.kind === "value" ? from(await writeText(f, name.value, bridge), "profile") : done("needs_you", { reason: "Add your name to your profile" });
    }
    let value = DATE_KEYS.has(key) ? dateText(f, key, resolved.value) : displayValue(key, resolved.value);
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

/** Employer-specific question: answer memory first, otherwise leave it for the AI draft / the user. */
async function custom(f: Field, item: ReportItem, input: EngineInput): Promise<ReportItem> {
  const write = input.write !== false;
  const hit = bestMemoryMatch(f.label, input.company, input.answers);
  if (!hit) {
    item.status = "unanswered";
    if (item.key !== "custom") item.reason = "Not in your profile yet";
    // A list that only shows its rows once opened: look, so that a drafted answer (and the candidate) can pick from them.
    if (write && !item.options?.length && (f.kind === "combobox" || f.kind === "listbox_button")) {
      const peek = await writeChoice(f, "custom", "\u0000", input.bridge).catch(() => null);
      if (peek && !peek.ok && peek.options?.length && peek.options.length <= 60) item.options = peek.options;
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
    return item;
  }
  // Prose written for a question that names the employer ("Why Stripe?") almost always names it in the
  // answer too, so it is only ever offered for review. Prose written for another employer is never entered
  // by itself either ("Why are you a good fit?" answered for a payments company, given to a health one):
  // only short factual answers travel. Written for this very employer, it is exactly what the candidate prepared.
  const companySpecific = hit.item.normalized.includes("{company}") && !hit.forThisCompany;
  const prose = f.kind === "textarea" || answer.length > 160;
  const auto = hit.score >= MEMORY_AUTO && (isChoice || hit.forThisCompany || (!companySpecific && !prose));
  if (!auto || !write) return Object.assign(item, { status: "suggested" as Status, suggestion: answer, source: "memory" as const });

  const r = f.kind === "checkbox_group" ? await writeCheckboxGroup(f, answer)
    : isChoice ? await writeChoice(f, "custom", answer, input.bridge)
    : await writeText(f, answer, input.bridge);
  if (r.ok) return Object.assign(item, { status: "filled" as Status, value: r.shown, source: "memory" as const });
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
  if (input.write !== false) await prepareSite(doc, ats.id, input.profile);

  // Frameworks replace DOM nodes when they re-render, so a field found earlier may be gone by the
  // time we reach it. Fields are tracked by a stable signature and re-discovered when that happens.
  const scanFields = () => {
    const seen = new Map<string, number>();
    return discoverFields(root).map((f) => {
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
  let uploaded = false;
  let resumeGiven = false;
  const done = new Set<string>();
  const items: ReportItem[] = [];
  const bySig = new Map<string, ReportItem>();
  let rescans = 0;
  // One at a time: only one dropdown can be open at once.
  for (let i = 0; i < queue.length; i++) {
    const { f, sig } = queue[i];
    if (done.has(sig)) continue;
    if (!f.el.isConnected) {
      if (rescans++ >= 8) break;
      queue = scanFields();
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
    if (item) { items.push(item); bySig.set(sig, item); input.onItem?.(item); }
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
      let item: ReportItem | null;
      try {
        item = await fillOne(f, input, facts, ats.id);
      } catch (e) {
        item = { uid: f.uid, label: f.label, key: "custom", kind: f.kind, required: f.required, sensitive: false, status: "failed", reason: e instanceof Error ? e.message : String(e) };
      }
      if (item) { items.push(item); bySig.set(sig, item); input.onItem?.(item); }
    }
  }

  // Last look. A form can quietly clear an earlier answer when a later one lands (a question that
  // depends on the location, say). Anything we reported as filled must still be there; if it is not,
  // enter it once more, and if it still does not hold, say so instead of leaving a false "filled".
  if (input.write !== false && bySig.size) {
    await settle(doc, 400, 2500);
    const live = new Map(scanFields().map((q) => [q.sig, q.f]));
    for (const [sig, item] of bySig) {
      if (item.status !== "filled" || item.kind === "file") continue;
      const f = live.get(sig);
      if (!f || !f.el.isConnected || readValue(f)) continue;
      let again: ReportItem | null = null;
      try { again = await fillOne(f, input, facts, ats.id); } catch { /* reported below */ }
      if (again && again.status === "filled") Object.assign(item, again);
      else Object.assign(item, { status: "failed", value: undefined, reason: "The form cleared this answer after it was entered — set it yourself" });
      input.onItem?.(item);
    }
  }
  // Report in page order regardless of the order we filled in.
  const order = new Map(scanFields().map((q, n) => [q.f.uid, n]));
  items.sort((a, b) => (order.get(a.uid) ?? 1e6) - (order.get(b.uid) ?? 1e6));

  if (scroll && win && (win.scrollX !== scroll.x || win.scrollY !== scroll.y)) win.scrollTo(scroll.x, scroll.y);
  return { ats, step: currentStep(doc, ats.id), items, stats: tally(items) };
}

/** Insert one answer (an accepted suggestion or AI draft) into a previously reported field. */
export async function applyAnswer(doc: Document, uidValue: string, answer: string, bridge?: Bridge, key: FieldKey = "custom"): Promise<WriteResult> {
  const f = discoverFields(doc).find((x) => x.uid === uidValue);
  if (!f) return { ok: false, reason: "This field is no longer on the page" };
  if (f.kind === "checkbox_group") return writeCheckboxGroup(f, answer);
  // `key` says what kind of answer this is, so the right row is found whatever the form calls it ("I agree" for a yes to an acknowledgement).
  if (CHOICE_KINDS.has(f.kind)) return writeChoice(f, key, answer, bridge);
  if (f.kind === "checkbox") return writeCheckbox(f, /^(yes|checked|true)$/i.test(answer));
  return writeText(f, answer, bridge);
}

/** Current answers to employer questions, harvested at submit time so the next application can reuse them. */
export function collectAnswers(doc: Document, report: FillReport): Array<{ question: string; answer: string; kind: "text" | "choice" }> {
  const byUid = new Map(discoverFields(doc).map((f) => [f.uid, f]));
  const out: Array<{ question: string; answer: string; kind: "text" | "choice" }> = [];
  for (const item of report.items) {
    if (item.sensitive || item.key !== "custom" || !item.label) continue;
    const f = byUid.get(item.uid);
    if (!f || f.kind === "file" || f.kind === "checkbox") continue;
    const answer = readValue(f);
    if (!answer || answer.length > 4000) continue;
    out.push({ question: item.label, answer, kind: CHOICE_KINDS.has(f.kind) || f.kind === "checkbox_group" ? "choice" : "text" });
  }
  return out;
}
