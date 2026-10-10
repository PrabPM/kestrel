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

/** The row a list shows when nothing has been chosen. */
const NO_CHOICE = /^(no selection|not selected|none selected|nothing selected|select( one| an option)?|please select|choose( one)?|[-–—\s]*(select|choose|none)?[-–—\s]*)$/i;
const DECLINE = /decline|prefer not|rather not|choose not|do not wish|don'?t wish|not wish|do not want|don'?t want|not to (say|answer|disclose|identify|specify|self)|no answer|not specified/i;
const NEGATED = /\b(not|no|don'?t|do not|never|none|neither)\b/i;

export type Resolved =
  | { kind: "value"; value: string }
  | { kind: "empty" } // profile has nothing for this key
  | { kind: "none" }; // not a profile-backed key

/** The free-text value for a key (used for text inputs and as the needle for choices). */
export function resolveValue(key: FieldKey, p: Profile): Resolved {
  const b = p.basics;
  const cur = p.experience.find((e) => e.current) ?? p.experience[0];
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
    case "portfolio": return v(b.portfolio);
    case "twitter": return v(b.twitter);
    case "current_company": return v(p.extras.currentCompany || cur?.company);
    case "current_title": return v(p.extras.currentTitle || cur?.title);
    case "years_experience": return v(p.extras.yearsExperience != null ? String(p.extras.yearsExperience) : "");
    case "school": return v(edu?.school);
    case "degree": return v(edu?.degree);
    case "field_of_study": return v(edu?.field);
    case "graduation_date": return v(edu?.endDate);
    case "gpa": return v(edu?.gpa);
    case "salary": return v(p.extras.salaryExpectation);
    case "start_date": return v(p.extras.earliestStart);
    case "notice_period": return v(p.extras.noticePeriod);
    case "how_heard": return v(p.extras.howHeard);
    case "phone_type": return v(p.basics.phone ? "Mobile" : "");
    case "today": { const d = new Date(); return v(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`); }
    case "relocate": return v(p.extras.willingToRelocate);
    case "work_authorization": return v(p.eligibility.authorizedToWork);
    case "sponsorship": return v(p.eligibility.needsSponsorship);
    case "over_18": return v(p.eligibility.over18);
    case "us_citizen": return v(p.eligibility.usCitizen);
    // Only ever "yes": declining an acknowledgement is not something to do on someone's behalf.
    case "acknowledgement": return v(p.standing.acknowledge === "yes" ? "yes" : "");
    case "previous_employee": return v(p.standing.previouslyEmployed);
    case "employee_relations": return v(p.standing.relatedToEmployee);
    case "marketing_consent": return v(p.standing.acceptsMarketing);
    case "onsite": return v(p.standing.worksOnsite);
    case "referral_name": return v(p.standing.referredBy);
    case "was_referred": return v(p.standing.referredBy ? (/^(n\/?a|none|no|nil|-)$/i.test(p.standing.referredBy.trim()) ? "no" : "yes") : "");
    case "gender": return v(p.demographics.gender);
    case "race": return v(p.demographics.race);
    case "hispanic": return v(p.demographics.hispanic);
    case "veteran": return v(p.demographics.veteran);
    case "disability": return v(p.demographics.disability);
    default: return { kind: "none" };
  }
}

/** Value for a field inside the Nth repeating block ("Work Experience 2" → index 1). */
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

function yesNoIndex(value: string, options: string[]): number {
  const yes: number[] = [];
  const no: number[] = [];
  options.forEach((o, i) => {
    const n = norm(o);
    if (!n || DECLINE.test(n)) return; // blank placeholder rows are not answers
    if (/^(yes|y|true)\b/.test(n)) yes.push(i);
    else if (/^(no|n|false)\b/.test(n)) no.push(i);
    else if (NEGATED.test(n)) no.push(i);
    else yes.push(i);
  });
  const pool = value === "yes" ? yes : no;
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
  [/master|m\.?s\.?c?\b|m\.?a\b|m\.?eng/i, /master|\bm\.?s\.?c?\b|graduate degree/i],
  // Whole words on the form's side: "MBA" ends in "BA".
  [/bachelor|b\.?s\.?c?\b|b\.?a\b|b\.?tech|b\.?e\b|undergrad/i, /bachelor|\bb\.?s\.?c?\b|\bb\.?a\.?\b|undergraduate/i],
  [/associate/i, /associate/i],
  [/high school|ged|secondary/i, /high school|ged|secondary/i],
];

/**
 * "How did you hear about us?" lists name the same few sources in different words
 * ("Company Website", "Career Site", "Our careers page"). A saved answer and an option match
 * when they fall in the same family.
 */
const SOURCE_FAMILIES: RegExp[] = [
  /careers? ?(site|page|website|portal)|(company|corporate|employer|our|organi[sz]ation'?s?) (careers? )?(web ?)?(site|page)|^(web ?site|company web ?page)$/i,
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

const COMPANY_NOISE = /^(inc|corp|corporation|company|group|holdings|limited|careers?|jobs|international|global|technolog(y|ies)|solutions|services|united|states|america)$/;

function sourceIndex(value: string, options: string[], employer = ""): number {
  const family = SOURCE_FAMILIES.find((re) => re.test(value.trim()));
  if (!family) return -1;
  const hits = options.map((o, i) => (o && family.test(o.trim()) ? i : -1)).filter((i) => i >= 0);
  // Two rows of the same family ("Employee Referral", "Friend or Family Member") is the form being finer than the answer: ask.
  if (hits.length) return hits.length === 1 ? hits[0] : -1;
  // "The company's careers page" is also the row that simply names the employer or its site ("ACME.COM").
  if (family === SOURCE_FAMILIES[0] && employer) {
    const words = employer.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !COMPANY_NOISE.test(w) && !/^\d+$/.test(w));
    const own = options.map((o, i) => (o && words.some((w) => o.toLowerCase().includes(w)) ? i : -1)).filter((i) => i >= 0);
    if (own.length === 1) return own[0];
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
  // "No Selection" is the list's empty row, not a way of saying no.
  options = options.map((o) => (NO_CHOICE.test(o.trim()) ? "" : o));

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

  if (key === "acknowledgement") {
    // The affirmative option: "Yes", "I agree", "I acknowledge", "Accept". Never the refusal.
    const hits = options.map((o, i) => (/^(yes|i (agree|acknowledge|consent|accept|confirm|understand|certify)|agree|accept|acknowledge|confirm)\b/i.test(o.trim()) && !/\b(do not|don'?t|not)\b/i.test(o) ? i : -1)).filter((i) => i >= 0);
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
    return i >= 0 ? i : fuzzyIndex(full, options);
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
        const i = options.findIndex((o) => theirs.test(o));
        if (i >= 0) return i;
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
    return exact >= 0 ? exact : sourceIndex(value, options, context.employer);
  }

  return fuzzyIndex(value, options);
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
