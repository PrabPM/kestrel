import { classifyField, parseAnyDate, type AgentField, type Profile } from "@kestrel/shared";

/**
 * What a field accepts, and a model's answer put into that shape or refused with what to give instead. A form refuses a
 * range in a number box ("too large": Evolent, Nabancard, Belron), a date it cannot read, a link that is not the
 * candidate's, a bare "Yes" where it asked for a thing; the model hears that here, before anything is typed.
 */

export type Format = NonNullable<AgentField["format"]>;

const TEXTY = new Set(["text", "textarea", "combobox", "date_parts", ""]);
const NUMBER_LABEL = /\b(number only|numbers only|numeric( value)?|digits only|whole number)\b/i;
const PHONE_LABEL = /\b(phone|mobile|cell(ular)?|telephone)\b(?:.{0,20}\bnumber\b)?/i;
const NOT_MINE = /\b(reference|referee|referr\w*|manager|supervisor|emergency|recruiter|their|his|her|employer'?s?|company)\b/i;
const SOCIAL = /^\s*(facebook|instagram|tiktok|x( \(fka twitter\))?|twitter|threads|mastodon|bluesky)( (profile|url|handle|link))?\s*\*?:?\s*$/i;
const LINK_KEYS = new Set(["linkedin", "github", "portfolio", "twitter"]);

/** The format a field asks for: what the extension read off the control, else what its label and kind say. */
export function formatOf(f: AgentField): Format | undefined {
  if (f.format) return f.format;
  const t = (f.inputType ?? "").toLowerCase();
  if (f.kind === "date_parts" || t === "date" || t === "month") return "date";
  if (t === "number") return "number";
  if (t === "url") return "url";
  if (t === "email") return "email";
  if (t === "tel") return "tel";
  if (f.options?.some((o) => o.trim())) return undefined;
  if (!TEXTY.has(f.kind)) return undefined;
  const key = classifyField({ label: f.label }).key;
  // Before "numeric": Walmart's "…10-digit mobile phone number … using numeric values only" is the phone (8 Nov 2026).
  if (key === "phone" || (PHONE_LABEL.test(f.label) && /\b(your|confirm|enter|provide)\b/i.test(f.label) && !NOT_MINE.test(f.label))) return "tel";
  if (NUMBER_LABEL.test(f.label)) return "number";
  if (LINK_KEYS.has(key) || SOCIAL.test(f.label)) return "url";
  return undefined;
}

/** "150,000", "$150k", "USD 150000" → "150000"; null for a range or words. */
export function oneNumber(value: string): string | null {
  const t = value.trim().replace(/\b(usd|us\$|eur|gbp|inr|cad|aud|sgd|dollars?|per (year|annum|month|hour)|annually|\/(yr|year|mo|month|hr|hour))\b/gi, " ").replace(/[$€£₹,\s]/g, "");
  const m = /^(\d+(?:\.\d+)?)([km])?$/i.exec(t);
  if (!m) return null;
  const n = Number(m[1]) * (m[2] ? (m[2].toLowerCase() === "k" ? 1e3 : 1e6) : 1);
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** Limits the label itself states: "(max 500 characters)", "300 characters or less", "150 words or fewer". */
export function statedLimits(label: string): { chars?: number; words?: number } {
  const l = label.replace(/,(?=\d{3}\b)/g, "");
  const chars = /\b(?:max(?:imum)?(?: of)?|up to|limit(?:ed to)?|no more than)\s*(\d{2,5})\s*(?:characters|chars)\b|\b(\d{2,5})\s*(?:characters|chars)\s*(?:or (?:less|fewer)|max(?:imum)?|limit)\b/i.exec(l);
  const words = /\b(?:max(?:imum)?(?: of)?|up to|limit(?:ed to)?|no more than)\s*(\d{1,4})\s*words\b|\b(\d{1,4})\s*words\s*(?:or (?:less|fewer)|max(?:imum)?|limit)\b/i.exec(l);
  return { ...(chars ? { chars: Number(chars[1] ?? chars[2]) } : {}), ...(words ? { words: Number(words[1] ?? words[2]) } : {}) };
}

/** Cut prose at the last sentence that ends within the limits. */
function trimProse(value: string, chars?: number, words?: number): string {
  let t = value.trim();
  if (words) {
    const w = t.split(/\s+/);
    if (w.length > words) t = w.slice(0, words).join(" ");
  }
  if (chars && t.length > chars) t = t.slice(0, chars);
  if (t !== value.trim()) {
    const end = Math.max(t.lastIndexOf(". "), t.lastIndexOf("? "), t.lastIndexOf("! "), /[.!?]$/.test(t) ? t.length - 1 : -1);
    t = end > t.length * 0.4 ? t.slice(0, end + 1) : t.slice(0, Math.max(t.lastIndexOf(" "), 1)).replace(/[,;:]$/, "") + ".";
  }
  return t;
}

const AUX = /^(are|do|does|did|have|has|is|was|were|will|would|can|could|should|may|might|shall)\b/i;
/** Openings that also take a yes or a no ("Willing to relocate?", "Please confirm you are 18 or older"). */
const YESNO_OPEN = /^(please )?(confirm|indicate|state)\b.{0,40}\b(you|whether|if)\b|^(willing|able|open|comfortable|interested|eligible|authori[sz]ed)\b/i;
/** Does a text box's question take a plain yes or no? Its asking sentence starts like one, or the label says so. */
export function takesYesNo(label: string): boolean {
  if (/\byes\s*\/\s*no\b|\(y\/n\)|yes or no/i.test(label)) return true;
  const parts = label.replace(/^\s*\d+[.)]\s*/, "").split(/(?<=[?.!:])\s+/).map((x) => x.replace(/^(if (so|yes|no)|and|or|also|otherwise),?\s+/i, "").trim()).filter(Boolean);
  return parts.some((p) => AUX.test(p) || YESNO_OPEN.test(p));
}

const bare = (s: string) => s.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");

/**
 * The value as the field takes it, or the reason it is refused (the model is told). `evidence`: everything of the record
 * the model was shown, where a link or an email must appear.
 */
export function fit(f: AgentField, value: string, evidence: string, profile?: Profile): { value: string } | string {
  const v = value.trim();
  const fmt = formatOf(f);
  const empty = /^(n\/?a|none|null|nil|-+|not applicable)$/i.test(v);
  if (empty && !f.required) return "An optional field is left empty, never \"N/A\": use leave_for_candidate (or nothing) instead.";

  if (fmt === "number" && !empty) {
    const n = oneNumber(v);
    if (n === null) return `"${v.slice(0, 60)}" is not one number. Give one number, digits only.`;
    return { value: n };
  }
  if (fmt === "date") {
    const d = parseAnyDate(v);
    if (!d) return `"${v.slice(0, 60)}" is not a date Kestrel can read. Give the date as YYYY-MM-DD.`;
    return { value: `${d.year}-${d.month}-${d.day ?? "01"}` };
  }
  if (fmt === "tel" && !empty) {
    const digits = v.replace(/\D/g, "");
    const own = (profile?.basics.phone ?? "").replace(/\D/g, "");
    if (!own) return "The record holds no phone number: leave this for the candidate.";
    if (digits !== own && digits !== own.slice(-10)) return "That is not the phone number in the candidate's record: use the record's number.";
    // Walmart (8 Nov 2026): "…using numeric values only".
    if (/\b(digits?|numeric|numbers? only)\b/i.test(f.label)) return { value: /\b10[- ]digit|without (the )?country code/i.test(f.label) ? own.slice(-10) : digits };
    return { value: v };
  }
  if ((fmt === "url" || fmt === "email") && !empty) {
    const social = SOCIAL.exec(f.label);
    // The owner's rule for required Facebook and X boxes the record has no profile for (9 Nov 2026).
    if (f.required && social && /^(facebook\.com|x\.com|https?:\/\/(www\.)?(facebook|x)\.com\/?)$/i.test(v)) {
      const site = /^facebook/i.test(social[1]) ? "facebook.com" : /^(x|twitter)\b/i.test(social[1]) ? "x.com" : "";
      if (site && bare(v) === site) return { value: v };
    }
    if (/\s/.test(v) || !/[.@]/.test(v)) return fmt === "email" ? "Give an email address from the candidate's record." : "Give a link from the candidate's record (a full https:// address), or leave the field.";
    if (!evidence.toLowerCase().includes(bare(v))) return `"${v.slice(0, 80)}" is not in the candidate's record: links and email addresses come only from it. Use the record's, or leave the field.`;
    return { value: v };
  }

  // A bare Yes or No where the box asks for a thing ("What % of travel are you open to?", "Current employer").
  if (!f.options?.some((o) => o.trim()) && /^(yes|no)[.!]?$/i.test(v) && !takesYesNo(f.label)) return `"${f.label.slice(0, 80)}" asks for a thing, not a yes or no: answer what it asks, or leave it.`;

  const { chars, words } = statedLimits(f.label);
  const max = Math.min(chars ?? Infinity, f.maxLength ?? Infinity);
  const prose = f.kind === "textarea" || v.length > 160 || /[.!?]\s+\S/.test(v);
  if (!prose) {
    if (Number.isFinite(max) && v.length > max) return `The field takes at most ${max} characters; this is ${v.length}. Shorten it.`;
    if (words && v.split(/\s+/).length > words) return `The field takes at most ${words} words. Shorten it.`;
    return { value: v };
  }
  return { value: trimProse(v, Number.isFinite(max) ? max : undefined, words) };
}
