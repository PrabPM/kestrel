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
    // A citizen is a U.S. person; nothing else about a candidate settles it.
    case "us_person": return v(p.eligibility.usPerson ?? (p.eligibility.usCitizen === "yes" ? "yes" : null));
    case "clearance": return v(p.eligibility.holdsClearance);
    case "citizenship": return v(p.eligibility.citizenship);
    case "non_compete": return v(p.standing.nonCompete);
    case "background_check": return v(p.standing.backgroundCheck);
    case "conviction": return v(p.standing.conviction);
    case "conflict_of_interest": return v(p.standing.conflictOfInterest);
    case "lgbtq": return v(p.demographics.lgbtq);
    case "transgender": return v(p.demographics.transgender);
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
    const hits = options.map((o, i) => (/^(yes|i (agree|acknowledge|consent|accept|confirm|understand|certify|attest|have read|do)|agree[ds]?|accept(ed|s)?|acknowledged?|confirm(ed)?|consent|understood)\b/i.test(o.trim()) && !/\b(do not|don'?t|not|decline|disagree)\b/i.test(o) ? i : -1)).filter((i) => i >= 0);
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
    if (exact >= 0) return exact;
    const family = sourceIndex(value, options, context.employer);
    if (family >= 0) return family;
    // No row for where the candidate found the role: "Other" says so truthfully, and is the row meant for it.
    const other = options.map((o, i) => (/^other\b/i.test(o.trim()) ? i : -1)).filter((i) => i >= 0);
    return other.length === 1 ? other[0] : -1;
  }

  if (key === "notice_period") return noticeIndex(value, options);

  return fuzzyIndex(value, options);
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
 * Lists that ask one of the profile's questions in their own words, where "yes" and "no" are not on
 * offer: a work-authorization status, "do you live here or will you move?", "are you based in the US
 * or Canada?". Each answer follows from what the candidate set, and only when exactly one row is
 * consistent with it. Returns -1 otherwise: the candidate is asked.
 */
export function resolveChoice(key: FieldKey, question: string, options: string[], p: Profile, ctx: { jobLocation?: string } = {}): number {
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
    const free = (x: string) => !NEEDS.test(x.replace(NO_NEED, " ")) && !OTHER_COUNTRY(x) && !/both countries|in both/.test(x);
    // A question about the right to work somewhere else is not one the profile answers.
    if (!mine.test(q) && OTHER_COUNTRY(q)) return -1;
    // Rows that only a citizen or permanent resident can pick are for those who said they are one.
    const citizenOnly = (x: string) => /\bcitizen|nationality|permanent (resident|residen|basis)|green card|passport/.test(x);
    const pool = o.map((x, i) => (x && free(x) ? i : -1)).filter((i) => i >= 0);
    if (pool.length === 1) return citizenOnly(o[pool[0]]) && !(p.eligibility.usCitizen === "yes" && usRole) ? -1 : pool[0];
    if (pool.length > 1 && p.eligibility.usCitizen === "yes" && usRole) {
      const citizen = pool.filter((i) => citizenOnly(o[i]));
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
    const stance = key === "onsite" ? p.standing.worksOnsite : p.extras.willingToRelocate;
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
