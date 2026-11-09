import type { Profile } from "./schema";
import type { FieldKey } from "./taxonomy";

/**
 * Resolves a canonical field key to the value the profile holds for it, and
 * picks the matching choice when the control is a select / radio group.
 */

const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
  CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas",
  KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts",
  MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico",
  NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota",
  TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington",
  WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

const COUNTRY_ALIASES: Array<[RegExp, string[]]> = [
  [/^(us|usa|u\.s\.a?\.?|united states( of america)?|america)$/i, ["united states", "united states of america", "usa", "us", "u.s."]],
  [/^(uk|u\.k\.|united kingdom|great britain|england)$/i, ["united kingdom", "uk", "great britain"]],
  [/^(in|india)$/i, ["india"]],
  [/^(ca|canada)$/i, ["canada"]],
];

/** Dialling prefix and ISO code per country, for the code picker beside a phone number. */
const DIAL_CODES: Array<{ re: RegExp; names: string[]; dial: string; iso: string }> = [
  { re: /^(us|usa|u\.s\.a?\.?|united states( of america)?|america)$/i, names: ["united states", "united states of america", "usa"], dial: "1", iso: "us" },
  { re: /^(ca|canada)$/i, names: ["canada"], dial: "1", iso: "ca" },
  { re: /^(uk|gb|u\.k\.|united kingdom|great britain|england)$/i, names: ["united kingdom", "great britain"], dial: "44", iso: "gb" },
  { re: /^(in|india)$/i, names: ["india"], dial: "91", iso: "in" },
  { re: /^(au|australia)$/i, names: ["australia"], dial: "61", iso: "au" },
  { re: /^(de|germany|deutschland)$/i, names: ["germany"], dial: "49", iso: "de" },
  { re: /^(fr|france)$/i, names: ["france"], dial: "33", iso: "fr" },
  { re: /^(ie|ireland)$/i, names: ["ireland"], dial: "353", iso: "ie" },
  { re: /^(nl|netherlands|the netherlands)$/i, names: ["netherlands"], dial: "31", iso: "nl" },
  { re: /^(es|spain)$/i, names: ["spain"], dial: "34", iso: "es" },
  { re: /^(sg|singapore)$/i, names: ["singapore"], dial: "65", iso: "sg" },
  { re: /^(mx|mexico)$/i, names: ["mexico"], dial: "52", iso: "mx" },
  { re: /^(br|brazil|brasil)$/i, names: ["brazil"], dial: "55", iso: "br" },
  { re: /^(nz|new zealand)$/i, names: ["new zealand"], dial: "64", iso: "nz" },
];

/** The dialling-code entry for a country as the profile names it, if we know it. */
export function dialCode(country: string): { dial: string; iso: string; names: string[] } | null {
  return DIAL_CODES.find((d) => d.re.test(country.trim())) ?? null;
}

/**
 * Picks the row for the candidate's country in a dialling-code list. Rows come as
 * "United States (+1)", "+1 US", "US +1" or a bare "+1"; several countries share a prefix,
 * so the country itself has to be named unless the prefix is the only thing on offer.
 */
function dialIndex(country: string, options: string[]): number {
  const d = dialCode(country);
  if (!d) return -1;
  // Text beside the prefix: "United States (+1)" → "united states", "+1 US" → "us".
  const rest = options.map((o) => norm(o.replace(/\(?\+\s?\d[\d\s-]*\)?/g, " ")));
  const hasDial = options.map((o) => new RegExp(`\\+\\s?${d.dial}(?!\\d)`).test(o));
  let hits = rest.map((r, i) => (d.names.includes(r) ? i : -1)).filter((i) => i >= 0);
  if (hits.length === 1) return hits[0];
  hits = rest.map((r, i) => (hasDial[i] && r === d.iso ? i : -1)).filter((i) => i >= 0);
  if (hits.length === 1) return hits[0];
  hits = rest.map((r, i) => (hasDial[i] && r === "" ? i : -1)).filter((i) => i >= 0);
  return hits.length === 1 ? hits[0] : -1;
}

const norm = (s: string) =>
  s.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9+#' ]+/g, " ").replace(/\s+/g, " ").trim();
/** Text as lists compare it: lower case, curly quotes straightened, punctuation as spaces. */
export const normText = norm;

/** The row a list shows when nothing has been chosen. */
const NO_CHOICE = /^(no selection|not selected|none selected|nothing selected|select( one| an option)?|please select|choose( one)?|[-–—\s]*(select|choose|none)?[-–—\s]*|[-–—\s]+no answer[-–—\s]+)$/i;
// "Undeclared (United States of America)" is Workday's decline row in some tenants' ethnicity lists (Amcor, 8 Nov 2026).
// "Not Declaring (United States of America)" is Travelers' (8 Nov 2026).
const DECLINE = /decline|not declaring|prefer not|rather not|choose not|do not wish|don'?t wish|not wish|do not want|don'?t want|not to (say|answer|disclose|identify|specify|self)|no answer|not specified|not disclosed|undisclosed|undeclared|non-?disclosure|wish to remain anonymous|not provided/i;
const NEGATED = /\b(not|no|don'?t|do not|never|none|neither)\b/i;

export type Resolved =
  | { kind: "value"; value: string }
  | { kind: "empty" } // profile has nothing for this key
  | { kind: "none" }; // not a profile-backed key

/** The free-text value for a key (used for text inputs and as the needle for choices). */
export function resolveValue(key: FieldKey, p: Profile): Resolved {
  const b = p.basics;
  // The role the candidate holds now: one marked current, or a latest role with no end date. A role that has ended is
  // not "current": an intern since August 2025 was entered as "currently at Cardinal Health" (UAT 30 Oct 2026, Ishwarya).
  const cur = currentRole(p);
  const edu = p.education[0];
  const v = (s: string | null | undefined): Resolved => (s ? { kind: "value", value: s } : { kind: "empty" });

  switch (key) {
    case "first_name": return v(b.firstName);
    case "last_name": return v(b.lastName);
    case "full_name": return v([b.firstName, b.lastName].filter(Boolean).join(" "));
    case "preferred_name": return v(b.preferredName || b.firstName);
    case "pronouns": return v(b.pronouns);
    case "email": return v(b.email);
    case "phone": return v(b.phone);
    case "phone_country": return v(b.phone ? b.country : "");
    case "address": return v(b.address);
    case "city": return v(b.city);
    case "state": return v(b.region);
    case "postal_code": return v(b.postalCode);
    case "country": return v(b.country);
    case "location": return v([b.city, b.region, b.country].filter(Boolean).join(", "));
    case "linkedin": return v(b.linkedin);
    case "github": return v(b.github);
    case "portfolio": return v(b.portfolio || b.github); // a personal website or portfolio: GitHub when there is no other
    case "twitter": return v(b.twitter);
    case "current_company": return v(p.extras.currentCompany || cur?.company);
    case "current_title": return v(p.extras.currentTitle || cur?.title);
    case "years_experience": return v(p.extras.yearsExperience != null ? String(p.extras.yearsExperience) : "");
    case "school": return v(edu?.school);
    case "degree": return v(edu?.degree);
    case "field_of_study": return v(edu?.field);
    case "graduation_date": return v(edu?.endDate);
    case "gpa": return v(edu?.gpa);
    case "salary": { const r = salaryRange(p); return v(r ? (r.min === r.max ? String(r.min) : `${r.min}-${r.max}`) : ""); }
    case "start_date": return v(p.extras.earliestStart);
    case "notice_period": return v(p.extras.noticePeriod);
    case "how_heard": return v(p.extras.howHeard);
    case "phone_type": return v(p.basics.phone ? "Mobile" : "");
    case "today": { const d = new Date(); return v(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`); }
    case "relocate": return v(p.extras.willingToRelocate);
    case "relocation_assistance": return v(p.extras.needsRelocationAssistance);
    case "work_authorization": return v(p.eligibility.authorizedToWork);
    case "sponsorship": return v(p.eligibility.needsSponsorship);
    case "over_18": return v(p.eligibility.over18);
    case "us_citizen": return v(p.eligibility.usCitizen);
    // A citizen is a U.S. person; nothing else about a candidate settles it.
    case "us_person": return v(p.eligibility.usPerson ?? (p.eligibility.usCitizen === "yes" ? "yes" : null));
    // A citizen is never on a student visa's OPT or CPT; for anyone else the record does not say.
    case "student_visa": return v(p.eligibility.usCitizen === "yes" ? "no" : null);
    // A citizen has no immigration petition of their own pending or approved; for anyone else the record does not say.
    case "immigration_pending": return v(p.eligibility.usCitizen === "yes" ? "no" : null);
    // A citizen's authorization is permanent; for anyone else the record does not say which.
    case "work_permit_kind": return v(p.eligibility.usCitizen === "yes" ? "permanent" : null);
    case "discharged": return v(p.standing.discharged);
    // Asked together ("non-compete, confidentiality and/or NDA"): yes if either is, no only when neither is.
    case "confidentiality": { const c = p.standing.confidentiality, n = p.standing.nonCompete; return v(c === "yes" || n === "yes" ? "yes" : c === "no" && n === "no" ? "no" : null); }
    case "arbitration": return v(p.standing.arbitration === "yes" ? "yes" : null);
    case "ai_screening": return v(p.standing.aiScreening);
    // Only ever "yes", and only when the candidate has said so: a promise about their own conduct in interviews.
    case "ai_policy": return v(p.standing.aiPolicy === "yes" ? "yes" : null);
    case "drivers_license": return v(p.standing.driversLicense);
    // Ties to a sanctioned country: none, when neither citizenship nor home is one of them.
    case "sanctions": { const SANCTIONED = /\b(cuba|iran|north korea|syria|russia|belarus|crimea)\b/i; const where = `${p.eligibility.citizenship ?? ""} ${p.basics.country ?? ""}`; return v(where.trim() && !SANCTIONED.test(where) ? "none" : null); }
    case "prefix": { const g = p.demographics.gender === "male" || p.demographics.gender === "female" ? p.demographics.gender : p.demographics.genderIfRequired; return v(g === "male" ? "Mr." : g === "female" ? "Ms." : null); }
    case "clearance": return v(p.eligibility.holdsClearance);
    case "clearance_willing": return v(p.eligibility.clearanceWilling);
    case "citizenship": return v(p.eligibility.citizenship);
    case "non_compete": return v(p.standing.nonCompete);
    case "background_check": return v(p.standing.backgroundCheck);
    case "conviction": return v(p.standing.conviction);
    case "conflict_of_interest": return v(p.standing.conflictOfInterest);
    case "government_employee": return v(p.standing.governmentEmployee);
    case "regulatory_history": return v(p.standing.regulatoryHistory);
    case "other_citizenship": return v(p.eligibility.otherCitizenship);
    case "lgbtq": return v(p.demographics.lgbtq);
    case "transgender": return v(p.demographics.transgender);
    case "orientation": {
      const d = p.demographics;
      return v(d.orientation ?? (d.lgbtq === "no" ? "heterosexual" : d.lgbtq === "decline" ? "decline" : null));
    }
    case "age": {
      const a = p.demographics.age;
      if (a === "decline" || (a == null && p.demographics.gender === "decline")) return v("decline");
      return typeof a === "number" ? v(String(a)) : { kind: "empty" };
    }
    // Only ever "decline", and only for a candidate who declines the questions they were asked (gender at least).
    case "demographic_other": return p.demographics.gender === "decline" ? v("decline") : { kind: "empty" };
    // Only ever "yes": declining an acknowledgement is not something to do on someone's behalf.
    case "acknowledgement": return v(p.standing.acknowledge === "yes" ? "yes" : "");
    case "previous_employee": return v(p.standing.previouslyEmployed);
    case "employee_relations": return v(p.standing.relatedToEmployee);
    case "marketing_consent": return v(p.standing.acceptsMarketing);
    case "onsite": return v(p.standing.worksOnsite);
    case "remote": return v(p.standing.worksRemote);
    // "NA" answers "were you referred?" with No; typed into "Referred by" it is noise (Point72, UAT 30 Oct 2026).
    case "referral_name": return v(NOT_REFERRED.test(p.standing.referredBy.trim()) ? "" : p.standing.referredBy);
    case "was_referred": return v(p.standing.referredBy ? (NOT_REFERRED.test(p.standing.referredBy.trim()) ? "no" : "yes") : "");
    case "gender": return v(p.demographics.gender);
    case "race": return v(p.demographics.race);
    case "hispanic": return v(p.demographics.hispanic);
    case "veteran": return v(p.demographics.veteran);
    case "disability": return v(p.demographics.disability);
    default: return { kind: "none" };
  }
}

/** Value for a field inside the Nth repeating block ("Work Experience 2" → index 1). */
/**
 * "Are you authorized to work in the U.S. without sponsorship?" is one question with the opposite polarity
 * to "Do you need sponsorship?": its Yes means authorized AND no sponsorship needed. Read either way it
 * contains "sponsor", so it is caught here by its "without", before a plain sponsorship answer (No) lands.
 */
export const WITHOUT_SPONSORSHIP = /(authori[sz]ed|eligible|able|permitted|legally|right) to (work|be employed).{0,140}without.{0,40}sponsor|without.{0,40}sponsor\w*.{0,100}(authori[sz]ed|eligible|able|permitted) to work|(work|employment|employed)\b.{0,80}without (the )?(need (of|for) |needing |requiring |requirement (of|for) |any |current or future |now or in the future )?(\w+ ){0,3}sponsor/i;

const NOT_REFERRED = /^(n\/?a|none|no|nil|-|not applicable)$/i;

/** The role held now: one marked current, else a latest role with no end date. Never a role that has ended. */
export function currentRole(p: Profile): Profile["experience"][number] | undefined {
  return p.experience.find((e) => e.current) ?? (p.experience[0] && !p.experience[0].endDate ? p.experience[0] : undefined);
}

/**
 * The sentence a long label actually asks. "This position requires candidates to be authorized to work in the US without
 * sponsorship… Will you now, or in the future, require sponsorship…?" asks the second sentence; read whole, its preamble
 * made it an "authorized without sponsorship?" question and the answer Yes was given (Aperia, UAT 30 Oct 2026).
 */
export function askedPart(question: string): string {
  // Abbreviations ("e.g. H-1B", "U.S. citizen") are not sentence ends.
  const plain = question.replace(/\s+/g, " ").replace(/\b(e\.g|i\.e|etc|vs|inc|no|u\.s\.a|u\.s|d\.c)\./gi, (m) => m.replace(/\./g, ""));
  const parts = plain.split(/(?<=[.?!])\s+(?=[A-Z(])/);
  const asked = parts.filter((s) => /\?\s*$/.test(s.trim()));
  return asked.length ? asked[asked.length - 1] : question;
}

/** Does this ask where the candidate lives now ("located in the tri-state area", "local to", "within commuting distance")? */
const ASKS_RESIDENCE = /\b(are you|do you|currently) (currently )?(located|based|living|live|reside|residing|local)\b|\blocal to\b|\b(live|reside|located|based) (with)?in (a )?(commut\w+ distance|the (\w+[- ])?(area|region|metro))|tri-?state|within (a )?(reasonable )?commut\w* (distance|range)|commuting distance/i;

/** The U.S. time zone most of each state keeps. */
const ZONE: Record<string, "eastern" | "central" | "mountain" | "pacific"> = Object.fromEntries([
  ...["CT", "DE", "DC", "FL", "GA", "IN", "KY", "ME", "MD", "MA", "MI", "NH", "NJ", "NY", "NC", "OH", "PA", "RI", "SC", "VT", "VA", "WV"].map((s) => [s, "eastern"]),
  ...["AL", "AR", "IL", "IA", "KS", "LA", "MN", "MS", "MO", "NE", "ND", "OK", "SD", "TN", "TX", "WI"].map((s) => [s, "central"]),
  ...["AZ", "CO", "ID", "MT", "NM", "UT", "WY"].map((s) => [s, "mountain"]),
  ...["CA", "NV", "OR", "WA"].map((s) => [s, "pacific"]),
]) as Record<string, "eastern" | "central" | "mountain" | "pacific">;
/** Places questions name, and the states they are in. */
const METROS: Array<[RegExp, string[]]> = [
  [/\b(san francisco|sf bay|bay area|silicon valley|san jose|oakland|palo alto|mountain view|sunnyvale|menlo park|los angeles|playa vista|santa monica|san diego|irvine|orange county)\b/i, ["CA"]],
  [/\b(new york|nyc|manhattan|brooklyn)\b/i, ["NY"]], [/\btri-?state\b/i, ["NY", "NJ", "CT"]], [/\b(seattle|bellevue|redmond)\b/i, ["WA"]],
  [/\b(boston|cambridge, ma)\b/i, ["MA"]], [/\bchicago\b/i, ["IL"]], [/\b(austin|dallas|houston|san antonio)\b/i, ["TX"]], [/\b(denver|boulder)\b/i, ["CO"]],
  [/\b(washington,? d\.?c\.?|d\.?c\.? metro|dmv area)\b/i, ["DC", "MD", "VA"]], [/\batlanta\b/i, ["GA"]], [/\bmiami\b/i, ["FL"]], [/\b(philadelphia|pittsburgh)\b/i, ["PA"]],
  [/\bphoenix\b/i, ["AZ"]], [/\bsalt lake\b/i, ["UT"]], [/\bminneapolis\b/i, ["MN"]], [/\bdetroit\b/i, ["MI"]], [/\bnashville\b/i, ["TN"]], [/\b(raleigh|durham|charlotte)\b/i, ["NC"]],
];
/** The U.S. states a piece of text names: by name, by a two-letter code after a comma ("Pittsburgh, PA"), or by a city in METROS. */
function statesNamed(text: string): Set<string> {
  const out = new Set<string>();
  for (const [code, name] of Object.entries(US_STATES)) {
    // "Washington" alone is as often the city: only "Washington State" / "state of Washington" count.
    if (code === "WA" ? /\bwashington state\b|\bstate of washington\b/i.test(text) : new RegExp(`\\b${name}\\b`, "i").test(text)) out.add(code);
    if (new RegExp(`,\\s*${code}\\b`).test(text)) out.add(code);
  }
  for (const [re, codes] of METROS) if (re.test(text)) codes.forEach((c) => out.add(c));
  return out;
}

/**
 * "Do you live in the San Francisco Bay Area?", "Are you located in San Francisco or New York City?", "Are you located in
 * the eastern time zone?", "Do you currently reside within the continental United States?", and "Is the position you are
 * applying to within the state of Maryland?": answered from where the candidate lives (or where the posting is), when the
 * question names a place Kestrel can place. Null when it cannot tell. Prosper, Unify, ŌURA, Lila and F.N.B. stopped on these (8 Nov 2026).
 */
export function residenceAnswer(question: string, p: Profile, jobLocation = ""): "yes" | "no" | null {
  const q = question.replace(/\s+/g, " ");
  // About the posting, not the candidate.
  if (/\b(position|role|job|opening)\b.{0,50}\b(in|within|located|based)\b/i.test(q) && !/\byou (live|reside|are (located|based))\b/i.test(q)) {
    const asked = statesNamed(q);
    const there = statesNamed(jobLocation);
    if (!asked.size || !there.size) return null;
    return [...asked].some((s) => there.has(s)) ? "yes" : "no";
  }
  if (!/\b(live|living|reside|residing|located|based|local)\b/i.test(q)) return null;
  const us = /^(united states|usa|us|u\.s\.a?\.?)$/i.test(p.basics.country.trim());
  const home = us ? stateCode(p.basics.region) : "";
  const city = p.basics.city.trim().toLowerCase();
  if (!home && !city) return null;
  const asked = statesNamed(q);
  // A time zone.
  const word = /\b(eastern|central|mountain|pacific)\b(?=.{0,20}\b(time|zone|timezone)\b)/i.exec(q)?.[1];
  const abbr = /\b(EST|EDT|CST|CDT|MST|MDT|PST|PDT)\b/.exec(q)?.[1];
  if ((word || abbr) && home && ZONE[home]) {
    const z = word ? word.toLowerCase() : { E: "eastern", C: "central", M: "mountain", P: "pacific" }[abbr![0] as "E" | "C" | "M" | "P"];
    return ZONE[home] === z ? "yes" : "no";
  }
  const named = asked.size > 0 || (!!city && new RegExp(`\\b${city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(q));
  if (named) return (home && asked.has(home)) || (city && q.toLowerCase().includes(city)) ? "yes" : "no";
  // The country alone.
  if (/\b(continental|contiguous|lower 48)\b/i.test(q) && us) return home === "AK" || home === "HI" ? "no" : "yes";
  if (/\b(the )?(united states|u\.s\.a?\.?|usa|us)\b/.test(q.replace(/\bUS\b/g, "us")) && /\b(in|within)\b/i.test(q) && !ANY_COUNTRY_OTHER.test(q)) return us ? "yes" : "no";
  // Another country alone ("Do you currently reside within Canada?", ABC Fitness, 8 Nov 2026): not where a U.S. resident lives.
  // A question that also asks about moving there is a relocation question, not this one.
  if (us && ANY_COUNTRY_OTHER.test(q) && !/\b(united states|u\.s\.a?\.?|usa|america)\b/i.test(q) && !/\bUS\b/.test(q) && /\b(in|within)\b/i.test(q) && !/\b(willing|relocat\w*|move|moving|open to|able to|plan to|intend)\b/i.test(q)) return "no";
  return null;
}
/** A country other than the U.S. named beside it ("the US or Canada"): the location rules answer those. */
const ANY_COUNTRY_OTHER = /\b(canada|mexico|united kingdom|u\.?k\.?|england|ireland|germany|france|spain|italy|netherlands|poland|portugal|sweden|india|singapore|australia|japan|china|brazil|israel|emea|europe|european union|apac|latam)\b/i;

/** An export-control status list ("For purposes of complying with Federal Export Control laws, please select one of the following"). */
export const EXPORT_STATUS_LIST = /\bexport (control|administration|regulation|compliance)s?\b|\bitar\b|\bear\b.{0,40}\bregulation/i;

/**
 * The row of an export-control status list that says the candidate is a U.S. citizen, for a candidate whose record says
 * they are one; -1 for anything else (NGC, 8 Nov 2026). Only a row that states U.S. citizenship, and only one: a
 * permanent-resident, protected-individual or "U.S. person" row is never read off a citizenship.
 */
export function exportControlRow(question: string, options: string[], p: Profile): number {
  if (!EXPORT_STATUS_LIST.test(question) || p.eligibility.usCitizen !== "yes") return -1;
  const hits = options.map((o, i) => {
    const t = o.trim();
    return /^(i am )?(an? )?(u\.?s\.?a?\.?|united states)( of america)? citizen\b/i.test(t) && !/\b(not|non-?)\s?(a )?(u\.?s\.? )?citizen|\bdual\b|\bother than\b/i.test(t) ? i : -1;
  }).filter((i) => i >= 0);
  return hits.length === 1 ? hits[0] : -1;
}

/**
 * Where a Workday posting is, from its address: "/job/Pittsburgh-PA/Senior-Product-Manager_2026-01932" → "Pittsburgh, PA",
 * "/job/USA---Pennsylvania---Philadelphia/…" → "USA, Pennsylvania, Philadelphia". The apply pages show no location, so
 * F.N.B.'s "Is the position you are applying to within the state of Maryland?" had nothing to go on (8 Nov 2026). "" when
 * the address names none.
 */
export function workdayJobPlace(url: string): string {
  let path = "";
  try { path = new URL(url).pathname; } catch { return ""; }
  const seg = path.split("/").filter(Boolean);
  const at = seg.indexOf("job");
  // The place is the segment after "job", with the posting's own segment ("Title_R123") after it.
  if (at < 0 || seg.length < at + 3) return "";
  const raw = decodeURIComponent(seg[at + 1]);
  if (/_[A-Za-z]*-?\d/.test(raw) || /^(apply|details)$/i.test(raw)) return "";
  return raw.split(/-{2,}/).map((part) => part.replace(/-([A-Z]{2})$/, ", $1").replace(/-/g, " ").trim()).filter(Boolean).join(", ");
}

/** On-site questions that are really "do you live there?": answered from where the candidate lives, never from willingness. */
export function onsiteAnswer(question: string, p: Profile, jobLocation = ""): Resolved {
  const stance = p.standing.worksOnsite;
  if (!ASKS_RESIDENCE.test(question)) return stance ? { kind: "value", value: stance } : { kind: "empty" };
  const home = [p.basics.city, p.basics.region].filter((s) => s && s.length > 2).map((s) => s.toLowerCase());
  if (!home.length) return { kind: "empty" };
  const place = `${question} ${jobLocation}`.toLowerCase();
  // Lives there: then it is the willingness question after all. Anywhere else: No ("Are you local to NYC?" for Atlanta).
  if (home.some((h) => place.includes(h))) return stance ? { kind: "value", value: stance } : { kind: "empty" };
  return { kind: "value", value: "no" };
}

/**
 * What goes in a required Facebook or X box when the record holds no such profile: the network's own address, as the
 * owner asked (9 Nov 2026: "for fb and x if mandatory we just say facebook.com and x.com"), so the form's link check
 * passes. Workday refused "N/A" ("Error-Facebook Invalid URL", Q2, 8 Nov 2026), and Mirantis requires both. Null for
 * any other box: other networks, and questions about these ones ("Do you have a Facebook account?").
 */
export function socialSite(key: FieldKey, label: string): string | null {
  const l = label.replace(/\*/g, "").replace(/\((required|optional)\)/gi, "").replace(/\s+/g, " ").trim();
  if (/^(your )?facebook( (profile|page|account))?( (url|link|address))?:?$/i.test(l)) return "facebook.com";
  if (key === "twitter" && !/\?$/.test(l) && !/^(do|does|are|have|is)\b/i.test(l)) return "x.com";
  return null;
}

/** The profile's answer to a question, where the question's own wording changes what that answer is. */
export function resolveFor(key: FieldKey, question: string, p: Profile): Resolved {
  if (key === "work_authorization" || key === "sponsorship") {
    const asked = askedPart(question);
    // "Are you legally authorized to work in Sweden?" (UAT 30 Oct 2026): the profile speaks for the candidate's own
    // country only. Another country, with no mention of the candidate's own, is No.
    if (key === "work_authorization" && !/^\s*(in )?(what|which) countr/i.test(asked)) {
      const own = COUNTRY_WORDS.find(([c]) => c.test((p.basics.country || "").trim()))?.[1];
      const named = asked.replace(/\b(u\.?s\.?a?\.?)(?=\W|$)/gi, "United States");
      if (own && !own.test(named) && ANY_COUNTRY.test(named)) return { kind: "value", value: "no" };
    }
    // "In what countries do you have the unrestricted right to work?" asks for a place, not a yes ("Yes" was typed: Elastic,
    // UAT 30 Oct 2026). A citizen can name their own country; anything finer is the candidate's to say.
    if (/^\s*(in )?(what|which) countr/i.test(asked)) {
      const c = p.eligibility.usCitizen === "yes" && p.eligibility.authorizedToWork === "yes" ? (p.eligibility.citizenship || "United States") : "";
      return c ? { kind: "value", value: c } : { kind: "empty" };
    }
    // The question asked is the plain "will you need sponsorship?", whatever the preamble says.
    const needsQuestion = !WITHOUT_SPONSORSHIP.test(asked) && /\b(require|need)\w*\b.{0,60}\bsponsor|\b(require|need)\b.{0,20}\b(work|employment) (authori[sz]ation|permit|visa)/i.test(asked);
    if (needsQuestion) return resolveValue("sponsorship", p);
    if (WITHOUT_SPONSORSHIP.test(question)) {
      const auth = p.eligibility.authorizedToWork;
      const spons = p.eligibility.needsSponsorship;
      if (auth === "yes" && spons === "no") return { kind: "value", value: "yes" };
      if (auth === "no" || spons === "yes") return { kind: "value", value: "no" };
      return { kind: "empty" };
    }
    return resolveValue(key, p);
  }
  // "Current or previous", "most recent": the latest role is right. "Current" alone: only a role held now.
  if ((key === "current_company" || key === "current_title") && /\b(most recent|latest|previous|prior|last|or (most recent|previous))\b/i.test(question)) {
    const e = currentRole(p) ?? p.experience[0];
    const own = key === "current_company" ? p.extras.currentCompany : p.extras.currentTitle;
    const v = own || (key === "current_company" ? e?.company : e?.title);
    return v ? { kind: "value", value: v } : { kind: "empty" };
  }
  if (key === "onsite") return onsiteAnswer(question, p);
  // "Have you ever held a security clearance?" (NGC, 8 Nov 2026) asks more than whether one is held now: one held now is a
  // yes, and a no needs the record's no to holding one now and to government work, where a clearance comes from.
  if (key === "clearance" && /\b(ever|previously|in the past|have you (held|had)|had)\b/i.test(question)) {
    const now = p.eligibility.holdsClearance;
    if (now === "yes") return { kind: "value", value: "yes" };
    return now === "no" && p.standing.governmentEmployee === "no" ? { kind: "value", value: "no" } : { kind: "empty" };
  }
  // "Have you been employed by Deloitte?": Yes only when that is one of the candidate's own employers; otherwise the
  // standing answer, which is about this employer and is No for almost everyone (SoFi, UAT 30 Oct 2026).
  if (key === "previous_employee") {
    const q = question.toLowerCase();
    const mine = p.experience.map((e) => e.company.trim().toLowerCase()).filter((c) => c.length >= 3);
    if (mine.some((c) => new RegExp(`\\b${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(q))) return { kind: "value", value: "yes" };
  }
  // One GPA is for one degree: "GPA (Undergraduate)" and "GPA (Doctorate)" took her M.S. GPA (SpaceX, UAT 30 Oct 2026).
  if (key === "gpa") {
    const asked = question.toLowerCase();
    const level = /undergrad|bachelor|\bb\.?(s|a)\.?\b/.test(asked) ? "bachelor" : /doctor|ph\.?d/.test(asked) ? "doctor" : /graduate|master|\bm\.?(s|a)\.?\b/.test(asked) ? "master" : "";
    if (level) {
      const of = (degree: string) => (/doctor|ph\.?d/i.test(degree) ? "doctor" : /master|\bm\.?(s|a|eng|ba)\b|mba/i.test(degree) ? "master" : /bachelor|\bb\.?(s|a|tech|eng)\b|undergrad/i.test(degree) ? "bachelor" : "");
      const hit = p.education.find((e) => of(e.degree) === level && e.gpa);
      return hit ? { kind: "value", value: hit.gpa } : { kind: "empty" };
    }
  }
  // "City, State & Zip" in one box was given the ZIP alone (Lever, UAT 30 Oct 2026).
  if ((key === "postal_code" || key === "city" || key === "state" || key === "location") && /\bcity\b.{0,15}\bstate\b.{0,15}\b(zip|postal)/i.test(question)) {
    const b = p.basics;
    const line = [b.city, [stateCode(b.region), b.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    return line ? { kind: "value", value: line } : { kind: "empty" };
  }
  return resolveValue(key, p);
}

/** "Georgia" → "GA" for a U.S. state; anything else as given. */
export function stateCode(region: string): string {
  const hit = Object.entries(US_STATES).find(([, n]) => n.toLowerCase() === region.trim().toLowerCase());
  return hit ? hit[0] : region;
}

export function resolveSectionValue(key: FieldKey, index: number, p: Profile): Resolved {
  const v = (s: string | null | undefined): Resolved => (s ? { kind: "value", value: s } : { kind: "empty" });
  const e = p.experience[index];
  const d = p.education[index];
  switch (key) {
    case "exp_title": return v(e?.title);
    case "exp_company": return v(e?.company);
    case "exp_location": return v(e?.location);
    case "exp_start": return v(e?.startDate);
    case "exp_end": return e?.current ? { kind: "empty" } : v(e?.endDate);
    case "exp_current": return e ? { kind: "value", value: e.current ? "yes" : "no" } : { kind: "empty" };
    case "exp_description": return v(e?.bullets.map((b) => `• ${b}`).join("\n"));
    case "edu_school": return v(d?.school);
    case "edu_degree": return v(d?.degree);
    case "edu_field": return v(d?.field);
    case "edu_gpa": return v(d?.gpa);
    case "edu_start": return v(d?.startDate);
    case "edu_end": return v(d?.endDate);
    default: return { kind: "none" };
  }
}

/** "2021-03" → { year: "2021", month: "03" }; tolerates "2021", "2021-03-09" and "03/2021". */
export function parseYearMonth(s: string): { year: string; month: string; day?: string } | null {
  let m = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/.exec(s.trim());
  if (m) return { year: m[1], month: (m[2] ?? "").padStart(m[2] ? 2 : 0, "0"), day: m[3]?.padStart(2, "0") };
  m = /^(\d{1,2})\/(\d{4})$/.exec(s.trim());
  if (m) return { year: m[2], month: m[1].padStart(2, "0") };
  return null;
}

const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/**
 * Any common way of writing a date, as { year, month, day? }: "2026-12-01", "12/01/2026" (U.S. order), "12/2026",
 * "December 1, 2026", "1 Dec 2026", "Dec 2026". Null for anything else ("next month", "ASAP").
 */
export function parseAnyDate(s: string): { year: string; month: string; day?: string } | null {
  const t = s.trim().replace(/(\d)(st|nd|rd|th)\b/gi, "$1").replace(/\s+/g, " ");
  const two = (n: string | number) => String(n).padStart(2, "0");
  const ok = (y: number, m: number, d?: number) => y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && (d === undefined || (d >= 1 && d <= 31));
  let m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?(?:T.*)?$/.exec(t);
  if (m && ok(+m[1], +m[2], m[3] ? +m[3] : undefined)) return { year: m[1], month: two(m[2]), ...(m[3] ? { day: two(m[3]) } : {}) };
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m && ok(+m[3], +m[1], +m[2])) return { year: m[3], month: two(m[1]), day: two(m[2]) };
  m = /^(\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m && ok(+m[2], +m[1])) return { year: m[2], month: two(m[1]) };
  const mon = (w: string) => MONTH_NAMES.indexOf(w.slice(0, 3).toLowerCase()) + 1;
  m = /^([a-z]{3,9})\.? (\d{1,2}),? (\d{4})$/i.exec(t);
  if (m && mon(m[1]) && ok(+m[3], mon(m[1]), +m[2])) return { year: m[3], month: two(mon(m[1])), day: two(m[2]) };
  m = /^(\d{1,2}) ([a-z]{3,9})\.?,? (\d{4})$/i.exec(t);
  if (m && mon(m[2]) && ok(+m[3], mon(m[2]), +m[1])) return { year: m[3], month: two(mon(m[2])), day: two(m[1]) };
  m = /^([a-z]{3,9})\.?,? (\d{4})$/i.exec(t);
  if (m && mon(m[1]) && ok(+m[2], mon(m[1]))) return { year: m[2], month: two(mon(m[1])) };
  return null;
}

function yesNoIndex(value: string, options: string[]): number {
  const yes: number[] = [];
  const no: number[] = [];
  const other = { yes: [] as number[], no: [] as number[] };
  options.forEach((o, i) => {
    const n = norm(o);
    if (!n || DECLINE.test(n)) return; // blank placeholder rows are not answers
    if (/^(yes|y|true)\b/.test(n)) yes.push(i);
    else if (/^(no|n|false)\b/.test(n)) no.push(i);
    else if (NEGATED.test(n)) other.no.push(i);
    else other.yes.push(i);
  });
  // Rows that say yes or no outright come first. A list with none ("I am authorized" / "I am not authorized")
  // is read by its wording instead; beside a real Yes and No, a third row ("Complicated", "Not sure") is neither.
  let pool = value === "yes" ? yes : no;
  if (!yes.length && !no.length) pool = value === "yes" ? other.yes : other.no;
  if (pool.length > 1) {
    // "Yes" beside "Yes, but I may need flexibility": the plain one is the unqualified answer.
    const bare = pool.filter((i) => /^(yes|no|y|n|true|false)[.!]?$/.test(norm(options[i])));
    if (bare.length === 1) return bare[0];
  }
  // Exactly one candidate, or we refuse: an ambiguous yes/no is not ours to pick.
  return pool.length === 1 ? pool[0] : -1;
}

const CHOICE_PATTERNS: Partial<Record<FieldKey, Record<string, RegExp>>> = {
  gender: {
    male: /^(male|man|cis(gender)? (male|man))\b/i,
    female: /^(female|woman|cis(gender)? (female|woman))\b/i,
    non_binary: /non-?binary|gender ?queer|non-?conforming|gender ?fluid/i,
  },
  race: {
    american_indian: /american indian|alaska(n)? native|native american|indigenous/i,
    asian: /^(east |south |southeast )?asian\b/i,
    black: /black|african american/i,
    hispanic: /hispanic|latin[oax]/i,
    pacific_islander: /hawaiian|pacific islander/i,
    white: /^white\b|caucasian/i,
    two_or_more: /two or more|multiple|multi-?racial|mixed/i,
  },
  us_citizen: {
    // Status lists ("U.S. Citizen", "Permanent Resident", "H-1B"…) as well as plain yes/no.
    yes: /^(yes\b|(u\.?s\.?|united states) citizen|citizen\b)/i,
    no: /^no\b/i,
  },
  hispanic: {
    yes: /^(yes|hispanic or latin[oax]?)\b/i,
    no: /^no\b|not hispanic/i,
  },
  veteran: {
    yes: /^(yes\b|i am a (protected )?veteran|i identify as (one or more|a) )/i,
    // Anchored: "I identify as a veteran, just not a protected veteran" must not read as "no".
    no: /^(no\b|i am not\b|not a\b)/i,
  },
  disability: {
    yes: /^yes\b/i,
    no: /^no\b/i,
  },
};

const DEGREE_PATTERNS: Array<[RegExp, RegExp]> = [
  [/business administration|\bmba\b/i, /\bmba\b|business administration/i],
  [/ph\.?d|doctor/i, /ph\.?d|doctor/i],
  // Not "MBA": that row is for the degree above, and a Master of Science is not one.
  [/master|m\.?s\.?c?\b|m\.?a\b|m\.?eng/i, /master|\bm\.?s\.?c?\b|\bm\.?a\.?\b|graduate degree/i],
  // Whole words on the form's side: "MBA" ends in "BA".
  [/bachelor|b\.?s\.?c?\b|b\.?a\b|b\.?tech|b\.?e\b|undergrad/i, /bachelor|\bb\.?s\.?c?\b|\bb\.?a\.?\b|undergraduate/i],
  [/associate/i, /associate/i],
  [/high school|ged|secondary/i, /high school|ged|secondary/i],
];

const DEGREE_FLAVOURS: Array<[RegExp, RegExp]> = [
  [/science|techn|engineer|\bb\.?s\.?c?\b|\bm\.?s\.?c?\b|\bb\.?e\b|\bb\.?tech|\bm\.?tech|\bm\.?eng|\bb\.?eng/i, /science|engineer|techn|\b[bm]\.?s\.?c?\b|\b[bm]\.?e\.?\b|\b[bm]\.?eng\b/i],
  [/\barts?\b|\bb\.?a\b|\bm\.?a\b/i, /\barts?\b|\b[bm]\.?a\.?\b/i],
];

/**
 * "How did you hear about us?" lists name the same few sources in different words
 * ("Company Website", "Career Site", "Our careers page"). A saved answer and an option match
 * when they fall in the same family.
 */
const SOURCE_FAMILIES: RegExp[] = [
  /carr?eer'?s? ?(site|page|website|portal)|(company|corporate|employer|our|organi[sz]ation'?s?) (carr?eer'?s? )?(web ?)?(site|page)|^(web ?site|company web ?page)$/i,
  /linked ?in/i,
  /\bindeed\b/i,
  /glassdoor/i,
  /referr|current employee|friend|family|word of mouth|colleague/i,
  /recruiter|staffing|agency|head ?hunter/i,
  /job board|job site|online (job )?(board|posting|ad)/i,
  /job fair|career fair|campus|university|school|college/i,
  /google|search engine|web search/i,
  /social media|facebook|instagram|twitter|tiktok/i,
];

/** Where people find postings: what "Job Posting" means under a source, or on a list of sources. */
const JOB_BOARD = /^(linked ?in|indeed|glassdoor|zip ?recruiter|monster|dice|built ?in|wellfound|angel ?list|handshake|job board|job site|online job board)$/i;

const COMPANY_NOISE = /^(inc|corp|corporation|company|group|holdings|limited|careers?|jobs|international|global|technolog(y|ies)|solutions|services|united|states|america)$/;

function sourceIndex(value: string, options: string[], employer = ""): number {
  const family = SOURCE_FAMILIES.find((re) => re.test(value.trim()));
  if (!family) return -1;
  const hits = options.map((o, i) => (o && family.test(o.trim()) ? i : -1)).filter((i) => i >= 0);
  // Two rows of the same family ("Employee Referral", "Friend or Family Member") is the form being finer than the answer: ask.
  if (hits.length) return hits.length === 1 ? hits[0] : -1;
  // "The company's careers page" is also the row that simply names the employer or its site ("ACME.COM").
  if (family === SOURCE_FAMILIES[0]) {
    // "Acme website", "Acme's careers page", "acme.com": the employer's own site, named after the employer.
    const site = options.map((o, i) => (o && /\b(web ?site|web ?page|carr?eer'?s? ?(page|site))\b/i.test(o) && !/job (board|site)|linkedin|indeed|glassdoor/i.test(o) ? i : -1)).filter((i) => i >= 0);
    if (site.length === 1) return site[0];
    if (employer) {
      const words = employer.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !COMPANY_NOISE.test(w) && !/^\d+$/.test(w));
      const own = options.map((o, i) => (o && words.some((w) => o.toLowerCase().includes(w)) ? i : -1)).filter((i) => i >= 0);
      if (own.length === 1) return own[0];
      const ownSite = own.filter((i) => site.includes(i));
      if (ownSite.length === 1) return ownSite[0];
    }
  }
  return -1;
}

function tokenSet(s: string): Set<string> {
  return new Set(norm(s).split(" ").filter((t) => t.length > 1));
}

/** Generic closest-option match for free values (country, school, how-heard...). */
function fuzzyIndex(value: string, options: string[]): number {
  const v = norm(value);
  if (!v) return -1;
  const ns = options.map(norm);
  let i = ns.indexOf(v);
  if (i >= 0) return i;
  i = ns.findIndex((o) => o.startsWith(v + " ") || v.startsWith(o + " "));
  if (i >= 0) return i;
  const vt = tokenSet(value);
  let best = -1;
  let bestScore = 0;
  ns.forEach((o, idx) => {
    const ot = tokenSet(o);
    if (!ot.size) return;
    let inter = 0;
    for (const t of vt) if (ot.has(t)) inter++;
    const score = inter / (vt.size + ot.size - inter);
    if (score > bestScore) { bestScore = score; best = idx; }
  });
  return bestScore >= 0.6 ? best : -1;
}

/**
 * Picks the option index that expresses the profile's answer for `key`.
 * Returns -1 when nothing matches confidently; callers must then leave the
 * control untouched and flag it. `context.employer` names who the application
 * is to, for lists that offer the employer itself as an answer.
 */
export function matchOption(key: FieldKey, value: string, options: string[], context: { employer?: string } = {}): number {
  if (!value || !options.length) return -1;
  // A clearance-level list: "None" is the no (read before "None" is taken for the list's empty row, below).
  if (key === "clearance" && value === "no" && options.some((o) => /\b(secret|public trust|confidential|ts\/sci)\b/i.test(o))) { const i = options.findIndex((o) => /^(none|no( clearance)?|n\/a|not applicable)\b/i.test(o.trim()) && !/^no,? (but|i)/i.test(o.trim())); if (i >= 0) return i; }
  // "No, but I held a US Security Clearance in the past 24 months" / "No, I have no US Security Clearance or it was active
  // longer than two years ago" (Muon Space, 8 Nov 2026): the record's no is the plain row. The "but I held one" row needs a
  // past clearance the record never states.
  if (key === "clearance" && value === "no" && options.some((o) => /^no,?\s+but\b/i.test(o.trim()))) {
    const plain = options.map((o, i) => (/^no\b/i.test(o.trim()) && !/^no,?\s+but\b/i.test(o.trim()) ? i : -1)).filter((i) => i >= 0);
    if (plain.length === 1) return plain[0];
  }
  // A country list for a second citizenship, "Otherwise, select None" (TRM Labs, 8 Nov 2026): the record's no is that row.
  if (key === "other_citizenship" && value === "no" && !options.some((o) => /^no\b/i.test(o.trim()))) {
    const hits = options.map((o, i) => (/^(none|n\/a|not applicable)\.?$/i.test(o.trim()) ? i : -1)).filter((i) => i >= 0);
    if (hits.length === 1) return hits[0];
  }
  // "No Selection" is the list's empty row, not a way of saying no.
  options = options.map((o) => (NO_CHOICE.test(o.trim()) ? "" : o));

  // "Do you have a LinkedIn profile?" asked as Yes / No: the profile holding the link is the answer (CSI, 30 Oct 2026).
  if ((key === "linkedin" || key === "github" || key === "portfolio" || key === "twitter") && isYesNoList(options.map((o) => o.toLowerCase()))) return yesNoIndex("yes", options);

  if (key === "work_permit_kind") {
    const hits = options.map((o, i) => (o && /\bpermanent(ly)?\b/i.test(o) && !/\b(not|temporar)/i.test(o) ? i : -1)).filter((i) => i >= 0);
    return value === "permanent" && hits.length === 1 ? hits[0] : -1;
  }
  if (key === "orientation" && value !== "decline") {
    const re = ({ heterosexual: /heterosexual|straight/i, gay_lesbian: /\bgay\b|lesbian/i, bisexual: /bisexual/i, queer: /\bqueer\b/i, asexual: /asexual/i, other: /^other|self[- ]?describe|not listed/i } as Record<string, RegExp>)[value];
    const hits = re ? options.map((o, i) => (o && re.test(o) && !/\bnot\b/i.test(o) ? i : -1)).filter((i) => i >= 0) : [];
    return hits.length === 1 ? hits[0] : -1;
  }
  if (key === "age" && /^\d+$/.test(value)) {
    // Bands as forms write them: "30-39", "30 to 39", "Under 30", "60+", "60 or older".
    const n = Number(value);
    return options.findIndex((o) => {
      let m = /(\d{2})\s*(?:-|–|to)\s*(\d{2})/.exec(o);
      if (m) return n >= Number(m[1]) && n <= Number(m[2]);
      m = /(?:under|less than|below|younger than)\s*(\d{2})/i.exec(o);
      if (m) return n < Number(m[1]);
      m = /(\d{2})\s*(?:\+|(?:years )?(?:and|or) (?:over|older|above))/i.exec(o);
      if (m) return n >= Number(m[1]);
      return false;
    });
  }

  if (value === "decline") {
    const hits = options.map((o, i) => (DECLINE.test(o) ? i : -1)).filter((i) => i >= 0);
    return hits.length >= 1 ? hits[0] : -1;
  }

  if (key === "pronouns") {
    // "he/him" must find "He/Him/His" but not "She/Her": compare the leading pronoun as a whole word.
    const head = value.toLowerCase().split(/[\/\s,]+/)[0];
    const hits = options.map((o, i) => (o.trim().toLowerCase().split(/[\/\s,]+/)[0] === head ? i : -1)).filter((i) => i >= 0);
    return hits.length === 1 ? hits[0] : -1;
  }

  if (key === "phone_country") return dialIndex(value, options);

  if (key === "sanctions" && value === "none") { const i = options.findIndex((o) => /^none of the above\.?$/i.test(o.trim())); return i; }
  if (key === "prefix") { const want = value.replace(/\./g, "").toLowerCase(); const hits = options.map((o, i) => (o.trim().replace(/\./g, "").toLowerCase() === want ? i : -1)).filter((i) => i >= 0); return hits.length === 1 ? hits[0] : -1; }
  // "U.S. Citizen or U.S. National / Permanent Resident / …" (Katalyst): a U.S. citizenship is the first.
  if (key === "citizenship" && /^(u\.?s\.?a?\.?|united states( of america)?|american)$/i.test(value.trim())) { const i = options.findIndex((o) => /^(u\.?s\.?|united states) (citizen|national)/i.test(o.trim())); if (i >= 0) return i; }
  // "Yes, I want to opt out" / "No, I do not want to opt out" (MSK): allowing AI screening is the "do not opt out" row.
  if (key === "ai_screening") {
    const optOut = options.some((o) => /opt[- ]?out/i.test(o));
    const re = optOut
      // "Opt-In" / "Opt-Out" as the rows themselves (Urban Outfitters' AEDT consent, 8 Nov 2026).
      ? (value === "yes" ? /\b(do not|don'?t|not) (want|wish|choose) to opt[- ]?out\b|^no\b|^opt(ed)?[- ]?in\b/i : /^yes\b|\bi (want|wish|choose) to opt[- ]?out\b|^opt(ed)?[- ]?out\b/i)
      : (value === "yes" ? /^(yes|i (consent|agree|allow|accept))\b/i : /^(no|i (do not|don'?t) (consent|agree))\b/i);
    const hits = options.map((o, i) => (o && re.test(o.trim()) ? i : -1)).filter((i) => i >= 0);
    return hits.length === 1 ? hits[0] : -1;
  }
  // Text-message and job-alert opt-ins are worded as the act, not Yes / No: "Opt-In to receive text messages from Walmart" /
  // "Opt-Out from…", or a single "I understand and agree" (Walmart, 1-800 Contacts, 8 Nov 2026).
  if (key === "marketing_consent" && !isYesNoList(options.map((o) => o.toLowerCase()))) {
    const re = value === "yes" ? /^(opt(ed)?[- ]?in|subscribe|sign me up|i (would like|want) to (receive|be contacted)|i (understand and )?(agree|consent|accept))\b/i : /^(opt(ed)?[- ]?out|unsubscribe|do not|don'?t|no\b|i (do not|don'?t) (want|wish|agree|consent))/i;
    const hits = options.map((o, i) => (o && re.test(o.trim()) && (value === "no" || !/\b(do not|don'?t|not)\b/i.test(o)) ? i : -1)).filter((i) => i >= 0);
    if (hits.length === 1) return hits[0];
  }
  if (key === "acknowledgement" || key === "arbitration" || key === "ai_policy") {
    // The affirmative option: "Yes", "I agree", "I acknowledge", "Accept", "Opt-In". Never the refusal.
    const hits = options.map((o, i) => (/^(yes|i (agree|acknowledge|consent|accept|confirm|understand|certify|attest|have read|do)|agree[ds]?|accept(ed|s)?|acknowledged?|confirm(ed)?|consent|understood|opt(ed)?[- ]?in)\b/i.test(o.trim()) && !/\b(do not|don'?t|not|decline|disagree)\b/i.test(o) ? i : -1)).filter((i) => i >= 0);
    return hits.length === 1 ? hits[0] : -1;
  }

  const patterns = CHOICE_PATTERNS[key];
  if (patterns && patterns[value]) {
    const re = patterns[value];
    const hits = options.map((o, i) => (re.test(o.trim()) && !DECLINE.test(o) ? i : -1)).filter((i) => i >= 0);
    // "no" patterns for veteran also match yes-options that contain "not"; require a single hit.
    // Several matches ("East Asian", "South Asian") means the form is finer-grained than the saved answer: ask.
    if (hits.length === 1) return hits[0];
    if (key === "hispanic" || key === "veteran" || key === "disability" || key === "us_citizen") return yesNoIndex(value, options);
    return -1;
  }

  if (value === "yes" || value === "no") return yesNoIndex(value, options);

  if (key === "state") {
    const abbr = value.trim().toUpperCase();
    const full = US_STATES[abbr] ?? value;
    const entry = Object.entries(US_STATES).find(([, n]) => n.toLowerCase() === value.trim().toLowerCase());
    const code = US_STATES[abbr] ? abbr : entry?.[0];
    const ns = options.map((o) => o.trim().toLowerCase());
    let i = ns.indexOf(full.toLowerCase());
    if (i < 0 && code) i = ns.indexOf(code.toLowerCase());
    if (i >= 0) return i;
    // The name with a country or a code around it: "(US) California", "California (CA)", "US - California".
    const whole = new RegExp(`(^|[\\s(,/-])${full.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[\\s),/-])`);
    const named = ns.map((o, n) => (whole.test(o) && o.length <= full.length + 14 ? n : -1)).filter((n) => n >= 0);
    return named.length === 1 ? named[0] : fuzzyIndex(full, options);
  }

  if (key === "country") {
    for (const [re, names] of COUNTRY_ALIASES) {
      if (re.test(value.trim())) {
        // The country itself first; only then a longer row that starts with it ("United States (US)"),
        // and of those the shortest, so "United States Minor Outlying Islands" never wins.
        const exact = options.findIndex((o) => names.includes(norm(o)));
        if (exact >= 0) return exact;
        const longer = options.map((o, i) => ({ i, n: norm(o) })).filter(({ n }) => names.some((name) => n.startsWith(name + " "))).sort((a, b) => a.n.length - b.n.length);
        if (longer.length) return longer[0].i;
      }
    }
    return fuzzyIndex(value, options);
  }

  if (key === "degree" || key === "edu_degree") {
    for (const [mine, theirs] of DEGREE_PATTERNS) {
      if (mine.test(value)) {
        let hits = options.map((o, i) => (o && theirs.test(o) ? i : -1)).filter((i) => i >= 0);
        if (!hits.length) continue;
        // "Master's Degree" beside "Master of Business Administration (M.B.A.)": an M.S. is the first, an MBA the
        // second (Greenhouse gave a Georgia Tech M.S. the MBA row, 30 Oct 2026).
        const biz = (x: string) => /business administration|\bm\.?\s?b\.?\s?a\b/i.test(x);
        if (hits.length > 1) { const same = hits.filter((i) => biz(options[i]) === biz(value)); if (same.length) hits = same; }
        // The degree by its own name first ("Master of Science" → "Master of Science (MS)", not "Master of Engineering":
        // Workday, CSI, 30 Oct 2026); then the row sharing its subject word (B.Tech → Bachelor of Engineering).
        const bare = (x: string) => x.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
        const named = hits.find((i) => bare(options[i]) === bare(value) || (bare(value).length > 8 && bare(options[i]).startsWith(bare(value))));
        if (named !== undefined) return named;
        const word = /science/i.test(value) ? /science/i : /engineer|techn/i.test(value) ? /engineer/i : /\barts?\b/i.test(value) ? /\barts?\b/i : null;
        const near = word ? hits.find((i) => word.test(options[i])) : undefined;
        if (near !== undefined) return near;
        // Several rows of the level ("B.A." and "B.S."): a science, technology or engineering degree is the
        // science row, an arts degree the arts row.
        const flavour = DEGREE_FLAVOURS.find(([own]) => own.test(value));
        const fit = flavour ? hits.find((i) => flavour[1].test(options[i])) : undefined;
        if (fit !== undefined) return fit;
        // The plain row before a qualified one: "Master's Degree", not "Accelerated Master's" (Capco, UAT 30 Oct 2026).
        const QUALIFIED = /accelerated|dual|joint|combined|executive|integrated|honou?rs|post[- ]?|pursuing|in progress|incomplete|some |current(ly)? (enrolled|pursuing)|candidate/i;
        const plain = hits.find((i) => !QUALIFIED.test(options[i]));
        return plain ?? hits[0];
      }
    }
  }

  if (key === "phone_type") {
    // "Mobile" is "Cell", "Cellular" or "Mobile" on a form; where a form splits it by use ("Home Cellular",
    // "Work Cellular"), a candidate's own phone is the personal one.
    const mobile = /mobile|cell/i.test(value);
    const kind = (o: string) => (mobile ? /mobile|cell/i.test(o) : new RegExp(`\\b${value.trim().replace(/[^a-z ]/gi, "")}\\b`, "i").test(o) && !/mobile|cell/i.test(o));
    let hits = options.map((o, i) => (o && kind(o) ? i : -1)).filter((i) => i >= 0);
    if (hits.length > 1) { const own = hits.filter((i) => !/work|business|office|company/i.test(options[i])); if (own.length) hits = own; }
    return hits.length === 1 ? hits[0] : hits.length ? -1 : fuzzyIndex(value, options);
  }

  if (key === "how_heard") {
    const exact = fuzzyIndex(value, options);
    if (exact >= 0) return exact;
    const family = sourceIndex(value, options, context.employer);
    if (family >= 0) return family;
    // Found on a job board the list does not name: its job-posting row. iCIMS's "Please specify" under a LinkedIn source
    // offers "Contacted by Recruiter" / "Job Posting" (Urban Outfitters, 8 Nov 2026). Not a "Job Board" row: on Workday that
    // is a branch, and LinkedIn may not be under it (workday-source-branches.test.ts).
    if (JOB_BOARD.test(value.trim())) {
      const posting = options.map((o, i) => (o && /^(online )?job (posting|listing|advert(isement)?|ad)s?$|^online (job )?(posting|ad)s?$/i.test(o.trim()) ? i : -1)).filter((i) => i >= 0);
      if (posting.length === 1) return posting[0];
    }
    // No row for where the candidate found the role: "Other" says so truthfully, and is the row meant for it.
    const other = options.map((o, i) => (/^other\b/i.test(o.trim()) ? i : -1)).filter((i) => i >= 0);
    return other.length === 1 ? other[0] : -1;
  }

  if (key === "notice_period") return noticeIndex(value, options);

  if (key === "address") return addressIndex(value, options);

  return fuzzyIndex(value, options);
}

/** Street words as an address lookup spells them and as a person types them. */
const STREET_WORDS: Record<string, string> = {
  street: "st", avenue: "ave", av: "ave", road: "rd", drive: "dr", boulevard: "blvd", lane: "ln", court: "ct", place: "pl", parkway: "pkwy",
  highway: "hwy", terrace: "ter", circle: "cir", square: "sq", trail: "trl", northwest: "nw", northeast: "ne", southwest: "sw",
  southeast: "se", north: "n", south: "s", east: "e", west: "w", apartment: "apt", suite: "ste",
};
const streetLine = (s: string) => norm(s.split(",")[0]).split(" ").map((w) => STREET_WORDS[w] ?? w).join(" ");

/**
 * The row of an address lookup that is the candidate's own address: the same street line however it abbreviates
 * ("1264 Barnes Street NW, Atlanta, GA, USA" for "1264 Barnes St NW"), never the nearest of several. iCIMS's Address
 * offers "— Enter Manually —" and what its lookup found for what was typed (Urban Outfitters, H&R Block, 8 Nov 2026).
 */
function addressIndex(value: string, options: string[]): number {
  const want = streetLine(value);
  if (!/\d/.test(want) || want.split(" ").length < 2) return fuzzyIndex(value, options);
  const hits = options.map((o, i) => (o && streetLine(o) === want ? i : -1)).filter((i) => i >= 0);
  return hits.length === 1 ? hits[0] : -1;
}

/** "2 weeks", "30 days", "1 month", "immediately" → days. */
function noticeDays(s: string): number | null {
  const t = s.toLowerCase();
  if (/immediate|right away|none|no notice|asap|\b0\b/.test(t)) return 0;
  const m = /(\d+(?:\.\d+)?)\s*(day|week|month)/.exec(t);
  if (!m) return null;
  return Math.round(Number(m[1]) * (m[2] === "day" ? 1 : m[2] === "week" ? 7 : 30));
}

/** A notice period against a list of ranges: "0 to 1 month | 2 months | 3+ months", "Immediate | Within 30 days | 30 - 60 Days". */
function noticeIndex(value: string, options: string[]): number {
  const exact = fuzzyIndex(value, options);
  if (exact >= 0) return exact;
  const days = noticeDays(value);
  if (days == null) return -1;
  const unit = (u: string) => (u.startsWith("day") ? 1 : u.startsWith("week") ? 7 : 30);
  const hits = options.map((o, i) => {
    const t = o.toLowerCase();
    if (!t.trim()) return -1;
    if (/immediate|right away|no notice|available now/.test(t)) return days === 0 ? i : -1;
    let m = /(\d+)\s*(?:-|–|to)\s*(\d+)\s*(day|week|month)/.exec(t);
    if (m) return days >= Number(m[1]) * unit(m[3]) && days <= Number(m[2]) * unit(m[3]) ? i : -1;
    m = /(?:within|less than|under|up to|<)\s*(\d+)\s*(day|week|month)/.exec(t);
    if (m) return days <= Number(m[1]) * unit(m[2]) ? i : -1;
    m = /(\d+)\s*\+\s*(day|week|month)|(?:more than|over|>)\s*(\d+)\s*(day|week|month)/.exec(t);
    if (m) return days >= Number(m[1] ?? m[3]) * unit(m[2] ?? m[4]) ? i : -1;
    m = /^(\d+)\s*(day|week|month)s?$/.exec(t.trim());
    if (m) return Math.abs(days - Number(m[1]) * unit(m[2])) <= 3 ? i : -1;
    return -1;
  }).filter((i) => i >= 0);
  // Ranges that touch ("0 to 1 month", "Within 30 days") can both hold: the first is the tighter one.
  return hits.length ? hits[0] : -1;
}

/**
 * "When are you available to start?" offered as "1 Week … 5 Weeks" (Synechron, 8 Nov 2026): the first row that is not
 * sooner than the candidate can start, which is the later of their earliest start date and their notice period.
 */
function startOption(p: Profile, options: string[], now = new Date()): number {
  const until = (() => { const ym = parseYearMonth(p.extras.earliestStart ?? ""); if (!ym?.month) return null; const d = new Date(Number(ym.year), Number(ym.month) - 1, Number(ym.day ?? 1)); return Math.max(0, Math.ceil((d.getTime() - now.getTime()) / 86_400_000)); })();
  const notice = noticeDays(p.extras.noticePeriod ?? "");
  if (until == null && notice == null) return -1;
  const need = Math.max(until ?? 0, notice ?? 0);
  const unit = (u: string) => (u.startsWith("day") ? 1 : u.startsWith("week") ? 7 : 30);
  const rows = options.map((o, i) => {
    const t = o.toLowerCase().trim();
    if (/^(immediate(ly)?|right away|asap|now)\b/.test(t)) return { i, days: 0 };
    const m = /^(?:within |in |up to )?(\d+)\s*(day|week|month)s?$/.exec(t);
    if (m) return { i, days: Number(m[1]) * unit(m[2]) };
    // Open-ended: "After 2 weeks", "More than 30 days", "4+ weeks" (Availity, 9 Nov 2026). It covers any start later than
    // its bound, and is taken only when no bounded row reaches the candidate's start.
    const open = /^(?:after|more than|over|longer than|beyond)\s+(\d+)\s*(day|week|month)s?$/.exec(t) ?? /^(\d+)\s*\+\s*(day|week|month)s?$/.exec(t);
    return open ? { i, days: Number(open[1]) * unit(open[2]), open: true } : null;
  }).filter((r): r is { i: number; days: number; open?: boolean } => !!r && (r.open ? need > r.days || (/\+/.test(options[r.i]) && need >= r.days) : r.days >= need))
    // A bounded row that reaches the start first, the nearest; else the open row with the latest bound the start passes.
    .sort((a, b) => Number(!!a.open) - Number(!!b.open) || (a.open ? b.days - a.days : a.days - b.days));
  return rows.length ? rows[0].i : -1;
}

const COUNTRY_WORDS: Array<[RegExp, RegExp]> = [
  [/united states|^usa?$|u\.s\.?a?\.?$|america/i, /\b(united states|u\.?s\.?a?\.?|america)\b/i],
  [/canada/i, /\bcanada\b/i],
  [/united kingdom|^uk$|great britain|england/i, /\b(united kingdom|u\.?k\.?|great britain|england|britain)\b/i],
  [/germany|deutschland/i, /\b(germany|deutschland)\b/i],
  [/india/i, /\bindia\b/i],
  [/australia/i, /\baustralia\b/i],
  [/ireland/i, /\bireland\b/i],
  [/france/i, /\bfrance\b/i],
  [/netherlands/i, /\b(netherlands|holland)\b/i],
  [/singapore/i, /\bsingapore\b/i],
];
const ANY_COUNTRY = /\b(united states|u\.?s\.?a?\.?|america|canada|mexico|united kingdom|u\.?k\.?|england|ireland|germany|france|spain|italy|netherlands|poland|portugal|sweden|india|singapore|australia|japan|china|brazil|israel|emea|europe|european union|eu\b|apac|latam)\b/i;

/**
 * True when the role's location names only countries other than the candidate's own ("Berlin, Germany" for a candidate
 * in the United States). The record's citizenship speaks for the right to work at home only.
 */
export function roleAbroad(p: Profile, jobLocation?: string): boolean {
  const here = (p.basics.country || "").trim();
  const mine = COUNTRY_WORDS.find(([own]) => own.test(here))?.[1] ?? null;
  const loc = (jobLocation || "").trim();
  if (!mine || !loc) return false;
  // "Remote - US or Canada" names the candidate's own country: not abroad.
  return !mine.test(loc) && ANY_COUNTRY.test(loc);
}

/**
 * Lists that ask one of the profile's questions in their own words, where "yes" and "no" are not on
 * offer: a work-authorization status, "do you live here or will you move?", "are you based in the US
 * or Canada?". Each answer follows from what the candidate set, and only when exactly one row is
 * consistent with it. Returns -1 otherwise: the candidate is asked.
 */
export function resolveChoice(key: FieldKey, question: string, options: string[], p: Profile, ctx: { jobLocation?: string; now?: Date } = {}): number {
  if (key === "salary") return salaryOption(p, question, options);
  if (key === "start_date") return startOption(p, options, ctx.now);
  const o = options.map((x) => (NO_CHOICE.test(x.trim()) ? "" : x.toLowerCase().replace(/[’‘]/g, "'")));
  const only = (keep: (x: string, i: number) => boolean) => { const hits = o.map((x, i) => (x && keep(x, i) ? i : -1)).filter((i) => i >= 0); return hits.length === 1 ? hits[0] : -1; };
  const q = question.toLowerCase();
  const here = (p.basics.country || "").trim();
  const mine = COUNTRY_WORDS.find(([own]) => own.test(here))?.[1] ?? null;
  const usRole = /united states|\bu\.?s\.?a?\b|america/i.test(`${q} ${ctx.jobLocation ?? ""}`) || (!ANY_COUNTRY.test(`${q} ${ctx.jobLocation ?? ""}`.replace(/\bu\.?s\.?a?\b/gi, "")) && !!mine && /united states/i.test(here));

  if (key === "work_authorization" || key === "sponsorship") {
    // A plain Yes and No mean opposite things under these two questions: they are answered from the
    // profile's own yes or no for that question, never read as statements here.
    if (o.some((x) => /^(yes|no|y|n|true|false)[.!]?$/.test(x.trim()))) return -1;
    const auth = p.eligibility.authorizedToWork;
    const spons = p.eligibility.needsSponsorship;
    if (auth !== "yes" || spons !== "no" || !mine) return -1; // anything else is a finer story than the profile tells
    const NEEDS = /(need|require|requires)\w*.{0,40}sponsor|sponsorship (now|in the future)|seeking (work )?authori[sz]ation|not (currently )?(authori[sz]ed|eligible|legally)|do not (currently )?have|don't (currently )?have|i (am not|do not|don't)\b.{0,30}(authori[sz]|right to work|eligible)|visa (is )?(tied|dependent|expir)|temporary|student visa|\bopt\b|\bh-?1b\b|\btn\b|only for (my )?current employer|current employer|transfer required|^no\b|doesn't apply|does not apply|n\/a|not applicable|outside (of )?the/;
    // A row that names a country other than the candidate's own, alone or beside it ("Canada & the United States").
    const OTHER_COUNTRY = (x: string) => ANY_COUNTRY.test(x.replace(new RegExp(mine.source, "gi"), " ")) || /another country|other countr|not listed|elsewhere/.test(x);
    // "…and won't need sponsorship" says the opposite of the words it contains.
    const NO_NEED = /(won't|will not|do not|don't|does not|doesn't|never|not|no|without)( currently| now| ever)? (need|require|requiring|needing)\w*( \w+){0,3} sponsor\w*|(no|without) (visa )?sponsorship( (is )?(needed|required))?/g;
    const saysNoNeed = new RegExp(NO_NEED.source);
    const sponsorQ = key === "sponsorship" || /sponsor/.test(q);
    // "No, I do not require sponsorship now or in the future" says it plainly: free, whatever its leading No. Under a
    // sponsorship question a row that opens with Yes, or that speaks of holding a visa, is the opposite: Realm's
    // "Yes, I currently hold a visa status that would require a transfer to a new employer" was chosen (UAT 30 Oct 2026).
    const free = (x: string) => {
      if (OTHER_COUNTRY(x) || /both countries|in both/.test(x)) return false;
      if (saysNoNeed.test(x)) return true;
      if (sponsorQ && /^yes\b/.test(x)) return false;
      if (/\b(hold|holding|on) (a |an )?(\w+ )?visa\b|visa (status|holder)|\btransfer\b/.test(x)) return false;
      return !NEEDS.test(x.replace(NO_NEED, " "));
    };
    // A question about the right to work somewhere else is not one the profile answers.
    if (!mine.test(q) && OTHER_COUNTRY(q)) return -1;
    // Rows that only a citizen or permanent resident can pick are for those who said they are one.
    const citizenOnly = (x: string) => /\bcitizen|nationality|permanent (resident|residen|basis)|green card|passport/.test(x);
    const pool = o.map((x, i) => (x && free(x) ? i : -1)).filter((i) => i >= 0);
    if (pool.length === 1) return citizenOnly(o[pool[0]]) && !(p.eligibility.usCitizen === "yes" && usRole) ? -1 : pool[0];
    if (pool.length > 1 && p.eligibility.usCitizen === "yes" && usRole) {
      // "Yes - US Citizen" beside "Yes - Green Card holder": a citizen is the first (Koalafi, UAT 30 Oct 2026).
      const isCitizen = pool.filter((i) => /\b(u\.?s\.?a?\.?|united states|american)\s*citizen/.test(o[i]) && !/non-?\s?citizen|not a citizen/.test(o[i]));
      if (isCitizen.length === 1) return isCitizen[0];
      const citizen = pool.filter((i) => citizenOnly(o[i]) && !/non-?\s?citizen|not a citizen/.test(o[i]));
      if (citizen.length === 1) return citizen[0];
      // "Authorized for any employer" beside narrower rows.
      const any = pool.filter((i) => /any employer|no restriction|without (restriction|sponsorship)|unrestricted|won't need|will not need|do not (need|require)|don't (need|require)/.test(o[i]));
      if (any.length === 1) return any[0];
    }
    return -1;
  }

  if (key === "location" || key === "country") {
    // "Are you based in the US or Canada?" / "Do you currently reside in the country where this position is located?"
    if (!isYesNoList(o)) return -1;
    if (!mine) return -1;
    const named = ANY_COUNTRY.test(q);
    if (named) return yesNoIndex(mine.test(q) ? "yes" : "no", options);
    return -1;
  }

  if (key === "onsite" || key === "relocate") {
    const which = pickLocationOption(question, options, p, ctx.jobLocation);
    if (which >= 0) return which;
    // "Yes | No | I already live there": the third row is for those who do.
    const home = [p.basics.city, p.basics.region].filter(Boolean).map((s) => s.toLowerCase());
    const livesThere = home.some((h) => h.length > 2 && `${q} ${(ctx.jobLocation ?? "").toLowerCase()}`.includes(h));
    const already = only((x) => /already (live|located|based|in)\b|i('m| am) (already|currently) (in|based|located)|currently (live|located|based)/.test(x) && !/\bnot\b/.test(x));
    if (livesThere && already >= 0) return already;
    // "Are you located in the tri-state area and able to commute…?": where the candidate lives, not whether they would.
    const on = key === "onsite" ? onsiteAnswer(question, p, ctx.jobLocation) : null;
    const stance = key === "onsite" ? (on?.kind === "value" ? on.value : null) : p.extras.willingToRelocate;
    if (stance === "yes" || stance === "no") return yesNoIndex(stance, options.map((x, i) => (i === already ? "" : x)));
    return -1;
  }
  return -1;
}

function isYesNoList(o: string[]): boolean {
  const real = o.filter(Boolean);
  return real.length >= 2 && real.length <= 4 && real.some((x) => /^(yes|y|true)\b/.test(x)) && real.some((x) => /^(no|n|false)\b/.test(x));
}

/**
 * "Can you work from our NYC office?" often offers several kinds of yes:
 *   No | Yes, I already live there | Yes, I will relocate
 * The profile settles which one is true: where the person lives, and whether they will move.
 * Returns -1 when it does not.
 */
export function pickLocationOption(question: string, options: string[], p: Profile, jobLocation = ""): number {
  const o = options.map((x) => x.toLowerCase().replace(/[\u2019\u2018]/g, "'"));
  const idx = (re: RegExp, not?: RegExp) => o.map((x, i) => (re.test(x) && !(not && not.test(x)) ? i : -1)).filter((i) => i >= 0);
  // "…willing to relocate", including when the option opens with "No, I'm not based there but…".
  const move = idx(/relocat|willing to move|will move/, /(not|un)\s*(willing|able|open|planning) to (relocat|move)|(can(no|')t|won't|will not|unable to) relocat|no relocation/);
  // "…based / located / living there", but not "not based there".
  const local = idx(/\b(based|located|living|live|reside)\b/, /not (currently )?(based|located|living)|n't (based|located|live)|relocat/);
  if (move.length + local.length < 1 || options.length < 2) return -1;
  const home = [p.basics.city, p.basics.region].filter(Boolean).map((s) => s.toLowerCase());
  const place = `${question} ${jobLocation}`.toLowerCase();
  const livesThere = home.some((h) => h.length > 2 && place.includes(h));
  if (livesThere) return local.length === 1 ? local[0] : -1;
  if (p.extras.willingToRelocate === "yes" && move.length === 1) return move[0];
  return -1;
}

/** Human-readable form of a stored canonical value, for text inputs and the UI. */
export function displayValue(key: FieldKey, value: string): string {
  if (key === "phone_country") { const d = dialCode(value); return d ? `+${d.dial}` : value; }
  if (value === "yes") return "Yes";
  if (value === "no") return "No";
  if (value === "decline") return key === "pronouns" ? "Prefer not to say" : "I prefer not to answer";
  if (key === "pronouns") return value.replace(/(^|\/)([a-z])/g, (_, a, b) => a + b.toUpperCase());
  if (key === "gender") return ({ male: "Male", female: "Female", non_binary: "Non-binary" } as Record<string, string>)[value] ?? value;
  if (key === "race") {
    return ({
      american_indian: "American Indian or Alaska Native", asian: "Asian", black: "Black or African American",
      hispanic: "Hispanic or Latino", pacific_islander: "Native Hawaiian or Other Pacific Islander",
      white: "White", two_or_more: "Two or more races",
    } as Record<string, string>)[value] ?? value;
  }
  return value;
}


// ---- pay ----------------------------------------------------------------------------------------------------

export interface SalaryRange { min: number; max: number; currency: string }
export type PayPeriod = "year" | "month" | "hour";

/** "150k", "150,000", "$150K" → 150000. */
function money(s: string, k: boolean): number { const n = Number(s.replace(/[,\s]/g, "")); return Math.round(k ? n * 1000 : n); }

/** The candidate's yearly range: the range fields, or what the old free-text field said. Null when there is none. */
export function salaryRange(p: Profile): SalaryRange | null {
  const e = p.extras;
  const currency = (e.salaryCurrency || "USD").toUpperCase();
  if (e.salaryMin != null || e.salaryMax != null) {
    const min = e.salaryMin ?? e.salaryMax!, max = e.salaryMax ?? e.salaryMin!;
    return min > 0 ? { min: Math.min(min, max), max: Math.max(min, max), currency } : null;
  }
  const t = (e.salaryExpectation || "").toLowerCase();
  const nums = [...t.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k)?/g)].map((m) => ({ n: m[1], k: !!m[2] }));
  if (!nums.length) return null;
  const allK = nums.some((x) => x.k); // "150-200k": the k belongs to both
  const vals = nums.slice(0, 2).map((x) => money(x.n, x.k || (allK && Number(x.n.replace(/,/g, "")) < 1000)));
  const min = Math.min(...vals), max = Math.max(...vals);
  return min > 0 ? { min, max, currency } : null;
}

/** What a question means by pay: a year unless it says month or hour. */
export function payPeriod(question: string): PayPeriod {
  const q = question.toLowerCase();
  // "What is your Desired Annual Gross /Monthly Gross Salary?" offers either (NCR, 8 Nov 2026): the year, as the record holds it.
  const either = /\b(annual|annually|yearly|per year|per annum)\b[^?]{0,30}(\/|\bor\b)[^?]{0,12}\b(monthly|per month)\b|\b(monthly|per month)\b[^?]{0,30}(\/|\bor\b)[^?]{0,12}\b(annual|annually|yearly|per year|per annum)\b/.test(q);
  if (/per month|monthly|a month|\/\s*(month|mo)\b|per mensem/.test(q) && !either) return "month";
  // "Desired salary range/hourly rate" offers either: a salaried candidate's yearly figure is the answer (DLH, UAT 30 Oct 2026).
  if (/per hour|hourly|an hour|\/\s*(hour|hr)\b|hourly rate/.test(q) && !/salary (range|expectation|requirement)s?\s*(\/|or)|(annual|yearly|per year|a year)\b.{0,20}(\/|or)|(\/|or)\s*(annual|yearly|salary)/.test(q)) return "hour";
  return "year";
}

// Specific dollars before plain "dollars": "Canadian dollars" is CAD. "C$", "A$", "S$" as words of their own: "US$" holds "S$"
// (NCR's "US Dollar (US$)" was read as Singapore dollars, 8 Nov 2026).
const CURRENCIES: Array<[RegExp, string]> = [
  [/\bcad\b|\bc\$|canadian dollars?/, "CAD"], [/\baud\b|\ba\$|australian dollars?/, "AUD"], [/\bsgd\b|\bs\$|singapore dollars?/, "SGD"],
  [/\busd\b|us\s?\$|u\.s\. dollars?|\bdollars?\b/, "USD"], [/\beur\b|€|euros?\b/, "EUR"], [/\bgbp\b|£|pounds? sterling/, "GBP"],
  [/\binr\b|₹|rupees?\b|\blpa\b|\bctc\b/, "INR"], [/\bphp\b|₱|pesos?\b/, "PHP"],
];
/** The currency a question names, if it names one. */
export function questionCurrency(question: string): string | null {
  const q = question.toLowerCase();
  return CURRENCIES.find(([re]) => re.test(q))?.[1] ?? null;
}

const per = (yearly: number, period: PayPeriod) => period === "month" ? Math.round(yearly / 12 / 100) * 100 : period === "hour" ? Math.round(yearly / 2080) : yearly;
/** A yearly figure in another period, rounded as the filler types it (a month to the hundred, an hour to the dollar). */
export const perPeriod = per;

/**
 * A range the question itself states ("Salary range for this role: $90,000 - $120,000"), as yearly figures. Null when it
 * states none, or when it asks whether a range suits her (that is a yes/no, answered elsewhere).
 */
export function statedRange(question: string): { min: number; max: number } | null {
  const q = question.replace(/\s+/g, " ");
  if (/\b(fit|work for you|suit|comfortable|acceptable|okay|ok with|align|within)\b.{0,60}\?|\?.{0,10}$/.test(q) && /\b(does|do|is|are|would|will)\b.{0,40}(fit|work|suit|comfortable|acceptable|align)/i.test(q)) return null;
  const m = /\$\s?(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:-|–|—|to)\s*\$?\s?(\d[\d,]*(?:\.\d+)?)\s*(k)?/i.exec(q);
  if (!m) return null;
  const k = !!(m[2] || m[4]);
  const a = money(m[1], k && Number(m[1].replace(/,/g, "")) < 1000), b = money(m[3], k && Number(m[3].replace(/,/g, "")) < 1000);
  const min = Math.min(a, b), max = Math.max(a, b);
  return min >= 10000 ? { min, max } : null;
}

/** A single figure inside the range the question states: the middle of where it meets her range, or its floor when it sits above hers. */
function figureInStated(r: SalaryRange, s: { min: number; max: number }): number | null {
  const lo = Math.max(r.min, s.min), hi = Math.min(r.max, s.max);
  if (lo <= hi) return Math.round((lo + hi) / 2 / 500) * 500;
  return s.min > r.max ? s.min : null;
}

/**
 * The answer to a pay question, in the period it asks for. `numeric`: the box takes a number only, so the middle
 * of the range; otherwise the range itself. Null when the question asks in a currency the expectation is not in.
 */
export function salaryAnswer(p: Profile, question: string, numeric: boolean): string | null {
  const r = salaryRange(p);
  if (!r) return null;
  const asked = questionCurrency(question);
  if (asked && asked !== r.currency) return null;
  const period = payPeriod(question);
  // The question states its own range: one figure inside it (UAT 31 Oct 2026), never a range outside it.
  const stated = period === "year" ? statedRange(question) : null;
  const inside = stated ? figureInStated(r, stated) : null;
  if (inside != null) return String(inside);
  const lo = per(r.min, period), hi = per(r.max, period);
  // A number-only box, or a single figure: the plain number, as a person would type it.
  if (numeric || r.min === r.max) return String(per(Math.round((r.min + r.max) / 2), period));
  const fmt = (n: number) => (r.currency === "USD" ? "$" : "") + n.toLocaleString("en-US") + (r.currency === "USD" ? "" : ` ${r.currency}`);
  const unit = period === "year" ? "per year" : period === "month" ? "per month" : "per hour";
  return `${fmt(lo)}–${fmt(hi)} ${unit}`;
}

/** A list of pay bands ("$150,000 - $174,999", "150k+"): the band holding the middle of the candidate's range. */
export function salaryOption(p: Profile, question: string, options: string[]): number {
  const r = salaryRange(p);
  if (!r) return -1;
  const asked = questionCurrency(`${question} ${options.join(" ")}`);
  if (asked && asked !== r.currency) return -1;
  const period = payPeriod(question);
  const mid = per(Math.round((r.min + r.max) / 2), period);
  for (let i = 0; i < options.length; i++) {
    const o = options[i].toLowerCase();
    const nums = [...o.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k)?/g)].map((m) => money(m[1], !!m[2]));
    if (!nums.length) continue;
    const lo = nums[0], hi = nums.length > 1 ? nums[1] : null;
    if (hi != null && mid >= lo && mid <= hi) return i;
    if (hi == null && /\+|or more|and above|above|over/.test(o) && mid >= lo) return i;
    if (hi == null && /less than|under|below|up to/.test(o) && mid < lo) return i;
  }
  // A list of pay periods beside the amount ("Hourly" / "Annual Salary": Sysco's Workday, 8 Nov 2026): the profile's
  // figure is a year's, unless the question asks for another period.
  if (!options.some((o) => /\d/.test(o)) && period === "year") {
    const yearly = options.map((o, i) => (/\b(annual|annually|yearly|per year|a year|salary|salaried)\b/i.test(o) && !/hour|month|week|day/i.test(o) ? i : -1)).filter((i) => i >= 0);
    if (yearly.length === 1) return yearly[0];
  }
  return -1;
}
