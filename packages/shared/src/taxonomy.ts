/**
 * Field taxonomy: maps the label of a form control to a canonical key.
 *
 * Rules are ordered — the first match wins — so the sensitive rules sit at the
 * top: "Are you legally authorized to work in the United States?" must be
 * classified as `work_authorization` before the word "States" can match the
 * `state` rule.
 */

export type FieldKey =
  // identity
  | "first_name" | "last_name" | "full_name" | "preferred_name" | "pronouns"
  | "email" | "phone" | "phone_country"
  // location
  | "address" | "city" | "state" | "postal_code" | "country" | "location"
  // links
  | "linkedin" | "github" | "portfolio" | "twitter"
  // work / education
  | "current_company" | "current_title" | "years_experience"
  | "school" | "degree" | "field_of_study" | "graduation_date" | "gpa"
  // documents
  | "resume" | "cover_letter"
  // extras
  | "salary" | "start_date" | "notice_period" | "how_heard" | "relocate" | "phone_type" | "today"
  // sensitive, answered from the profile only
  | "work_authorization" | "sponsorship" | "over_18" | "us_citizen"
  | "gender" | "race" | "hispanic" | "veteran" | "disability"
  // standing answers, also profile-only
  | "acknowledgement" | "previous_employee" | "employee_relations" | "marketing_consent" | "onsite" | "was_referred" | "referral_name"
  // sensitive, never filled by Kestrel
  | "restricted"
  // repeating blocks (Workday "My Experience", iCIMS, Taleo...) — indexed by section
  | "exp_title" | "exp_company" | "exp_location" | "exp_start" | "exp_end" | "exp_current" | "exp_description"
  | "edu_school" | "edu_degree" | "edu_field" | "edu_gpa" | "edu_start" | "edu_end"
  // free-form employer question
  | "custom";

/** Keys whose value comes only from an explicit user answer in the profile. */
export const SENSITIVE_KEYS: ReadonlySet<FieldKey> = new Set([
  "work_authorization", "sponsorship", "over_18", "us_citizen",
  "gender", "race", "hispanic", "veteran", "disability",
  "acknowledgement", "previous_employee", "employee_relations", "marketing_consent",
  "restricted",
]);

interface Rule {
  key: FieldKey;
  re: RegExp;
  not?: RegExp;
  /** For `restricted`: a short reason shown to the user. */
  why?: string;
}

const RULES: Rule[] = [
  // ---- never filled -------------------------------------------------------
  { key: "restricted", re: /social security|\bssn\b|national (id|insurance)|passport (number|no)|driver'?s? licen[sc]e (number|no)/, why: "Government ID" },
  { key: "restricted", re: /date of birth|birth ?date|\bdob\b|\bbirthday\b/, why: "Date of birth" },
  { key: "restricted", re: /convicted|criminal|felony|misdemeanor|background check|drug (test|screen)/, why: "Legal history" },
  { key: "restricted", re: /security clearance|clearance level|export control|\bitar\b|u\.?s\.? person/, why: "Clearance / export control" },
  { key: "restricted", re: /non-?compete|non-?solicit|restrictive covenant|conflict of interest/, why: "Legal agreement" },
  { key: "restricted", re: /sexual orientation|lgbtq|transgender/, why: "Voluntary self-identification" },
  { key: "restricted", re: /follow this link|db-?fiddle|hackerrank|codility|coderpad|take[- ]home|complete (the|this) (exercise|assessment|challenge|assignment)|answer the following \d+ questions|case study (below|attached)/, why: "Skills exercise — yours to do" },
  // Marketing / talent-community opt-ins are a preference, not a legal consent: answered from the profile.
  { key: "marketing_consent", re: /(receive|send (me|you)|opt(ing)?[- ]?in|contact(ed)? (me|you)|consent to).{0,80}(text messages?|sms|whatsapp|marketing|promotional|job alerts?|newsletter|recruiting (emails|messages|texts)|communications? about (other|future))|talent (community|network|pool)|(other|future) (job )?(opportunities|openings|roles)|permission to (text|sms|message) (you|me)|(use|using) my (phone|mobile|cell)( number)? .{0,60}(sms|text)/ },
  // Acknowledgements: ticked only when the candidate has said, in their profile, that Kestrel may.
  { key: "acknowledgement", re: /\b(i|you) (agree|acknowledge|consent|certify|confirm|understand|attest|affirm|accept)\b|\bi have read\b|privacy (policy|notice)|terms (of|and) (use|service|conditions)|by (checking|clicking|submitting)|electronic signature|\be?-?signature\b|^(acknowledge|confirm|agree|consent)\b/, not: /^(confirm|re-?enter|repeat|verify) (your )?(e-?mail|password|phone|mobile)|signature date|\bdate (of )?(e-?)?sign/, why: "Acknowledgement" },

  // ---- sensitive, profile-backed ------------------------------------------
  // Also asked without the word: "Will you require employer support to obtain or maintain authorization to work…?"
  // It must be caught here, before the authorization rule below reads it as "are you authorized?" and answers the opposite.
  { key: "sponsorship", re: /sponsor|(require|need).{0,60}(support|assistance|help).{0,80}(authori[sz]ation to work|work authori[sz]ation|employment authori[sz]ation|visa|work permit|immigration)|(obtain|maintain|extend|renew).{0,30}(authori[sz]ation to work|work authori[sz]ation|employment authori[sz]ation|visa status|work visa|work permit)/ },
  // U.S. citizenship only. Any other country's citizenship question falls through to "restricted" below.
  { key: "us_citizen", re: /(u\.?s\.?a?\.?|united states|american) (citizen|national)|citizen(ship)? of the (u\.?s\.?a?\.?|united states)|(u\.?s\.?|united states) citizenship/ },
  { key: "work_authorization", re: /(authori[sz]ed|eligible|legally able|legally permitted|legal right|right|permitted) to work|work authori[sz]ation|employment eligibility|eligib\w+ to work|authori[sz]ation to work/ },
  { key: "over_18", re: /(at least|over|above) (the age of )?(18|eighteen)|(18|eighteen) (years )?(of age |old )?or (older|over|above)|legal (working )?age/ },
  { key: "hispanic", re: /hispanic|latin[oax]\b|latine\b/ },
  { key: "race", re: /\brace\b|ethnic/ },
  { key: "gender", re: /\bgender\b|\bsex\b/ },
  { key: "veteran", re: /veteran|military (service|status)|armed forces/ },
  { key: "disability", re: /disabilit/ },
  { key: "previous_employee", re: /(previously|ever|formerly|currently|in the past) (been )?(worked|employed|work|an employee|a contractor)|former (employee|worker|contractor)|worked (for|at|with) .{0,50}(before|previously|in the past)|(are|were) you (a )?(current|former) .{0,30}employee/ },
  { key: "employee_relations", re: /relatives?\b|family members?|related to (anyone|any|an?\b)|(spouse|partner) .{0,20}(work|employ)/ },
  // After sponsorship / authorization on purpose: "…require sponsorship for employment visa status?" is a sponsorship question.
  { key: "restricted", re: /\bcitizen|nationality|immigration status|visa (status|type|category)|permanent resident|green card/, why: "Citizenship / immigration status" },

  // ---- documents ----------------------------------------------------------
  { key: "cover_letter", re: /cover ?letter/ },
  { key: "resume", re: /r[ée]sum[ée]|\bcv\b|curriculum vitae/ },

  // ---- links --------------------------------------------------------------
  { key: "linkedin", re: /linked ?in/ },
  { key: "github", re: /git ?hub/ },
  { key: "twitter", re: /twitter|\bx\.com\b|\bx (profile|handle|url)|^x$/ },
  { key: "portfolio", re: /portfolio|personal (web)?site|\bwebsite\b|\bblog\b|other (link|url|website)/ },

  // ---- identity -----------------------------------------------------------
  { key: "preferred_name", re: /preferred (first )?name|nickname|go(es)? by|what (would|should) (you like us|we) (to )?call you/ },
  { key: "pronouns", re: /\bpronouns?\b/ },
  // "Legal First and Last Name" is one box for the whole name, not a last-name field.
  { key: "full_name", re: /first (and|&|\/|or) last name|first,? (middle,? )?(and )?last name|full legal name/ },
  { key: "first_name", re: /first name|given name|forename|\bfname\b|first_name|firstname/ },
  { key: "last_name", re: /last name|family name|surname|\blname\b|last_name|lastname/ },
  { key: "email", re: /e-?mail/ },
  { key: "phone_type", re: /phone (device )?type|device type/ },
  // The dialling prefix that sits next to a phone number ("Country Phone Code", "Country dialing code").
  { key: "phone_country", re: /country (phone |dial(l?ing)? |calling )?code|(dial(l?ing)?|calling) code|phone (country )?code|country dial(l?ing)/ },
  { key: "today", re: /^(today'?s? )?date( signed)?$|^date \(mm\/dd\/yyyy\)$|signature date|\bdate (of )?(e-?)?sign(ature|ed|ing)/ },
  { key: "phone", re: /phone|mobile|\bcell\b|telephone|contact number/, not: /country code|extension|phone type|device type|preferred (contact|method)|contact method/ },
  { key: "full_name", re: /^(full |legal |your |candidate |applicant )*name\b|full name|legal name|^name$/, not: /company|employer|school|university|reference|recruiter|manager|referr|pronounc|pronunc|if different|maiden|former|previous/ },

  // ---- education ----------------------------------------------------------
  { key: "gpa", re: /\bgpa\b|\bg\.p\.a\.?|grade point/ },
  { key: "graduation_date", re: /graduat\w+ (date|year)|year of graduation|grad(uation)? year|expected graduation|when (do|did|will) you graduat/ },
  { key: "field_of_study", re: /field of study|\bmajor\b|discipline|area of study|concentration|course of study/ },
  { key: "degree", re: /\bdegree\b|level of education|education level|highest (level of )?education/ },
  { key: "school", re: /\bschool\b|university|college|institution|alma mater/, not: /high school diploma/ },

  // ---- work ---------------------------------------------------------------
  { key: "current_company", re: /(current|present|most recent|latest) (company|employer|organi[sz]ation)|^(company|employer|org|organi[sz]ation)( name)?$|current or (most recent|previous) (company|employer)/ },
  // "How are you using AI in your current role?" asks about the job, not for its title.
  { key: "current_title", re: /(current|present|most recent|latest) (job )?(title|role|position)|^(job )?title$/, not: /\b(in|within|at|during|for|about|from) (your|my|the) (current|present|most recent|latest)\b/ },
  { key: "years_experience", re: /^(total )?years of (relevant |professional |work |overall |total )?experience\??$|total years of experience|how many years of (professional |work |total |overall )experience do you have\??$/ },

  // ---- extras -------------------------------------------------------------
  { key: "salary", re: /salary|compensation|desired pay|pay (expectation|requirement|range)|expected (pay|ctc|base)|\bctc\b/ },
  { key: "notice_period", re: /notice period/ },
  { key: "start_date", re: /start date|when (can|could|would) you (be able to )?start|available to start|earliest (you can|start|date)|date available|^available from$|available from \(?(date|when)|availability date|earliest availability/ },
  { key: "how_heard", re: /how (did )?you (first )?(hear|heard|find|found|learn|learned|come across)|where did you (hear|find|learn|see)|how (were|was) you referred|source of (application|referral)/ },
  { key: "relocate", re: /relocat/ },
  { key: "onsite", re: /(willing|able|comfortable|open|prepared) to (work|commute|come|be|travel) .{0,60}(on-?site|in[- ]office|in[- ]person|hybrid|the office|our office)|(work|working) (on-?site|in[- ]office|in[- ]person|hybrid|from (the|our) .{0,20}office)|days? (a|per|each) week (in|at|from) (the|our|an?) .{0,20}office|commut/ },
  { key: "was_referred", re: /(were|are) you referred|did (someone|anyone|an? .{0,20}employee) refer|been referred|referred by (an?|someone|a current)/ },
  { key: "referral_name", re: /who referred you|referr(er|al)('s)? (full )?name|name of (the )?(person|employee) who referred|if (so|yes|referred).{0,40}(who|name)|referred by/ },

  // ---- location (last: the words are short and collide easily) ------------
  { key: "postal_code", re: /\bzip\b|postal ?code|postcode/ },
  { key: "address", re: /street address|address line ?1|^(home |mailing |street |current )?address$|address \(line 1\)/, not: /e-?mail/ },
  { key: "city", re: /\bcity\b|\btown\b/, not: /city.{0,12}(state|country)|ethnicity/ },
  { key: "state", re: /\bstate\b|province|\bregion\b/, not: /united states|statement|state of the|city.{0,12}state|country ?(\/|or) ?(region|territory)/ },
  { key: "country", re: /\bcountry\b/, not: /country code|countries/ },
  { key: "location", re: /^(current |your )?location|where are you (currently )?(located|based|living)|city.{0,12}(state|country)|current (city|residence)|based in\b|(from )?where do you (plan|intend|expect) (on|to) work(ing)?( from)?/ },
];

/** Controls whose `name`/`id`/`autocomplete` alone are trustworthy. */
const ATTR_RULES: Array<{ key: FieldKey; re: RegExp }> = [
  { key: "first_name", re: /^(first.?name|fname|given.?name|_systemfield_first_name)$|given-name/ },
  { key: "last_name", re: /^(last.?name|lname|family.?name|surname)$|family-name/ },
  { key: "full_name", re: /^(name|full.?name|_systemfield_name)$/ },
  { key: "email", re: /^(e.?mail|_systemfield_email)$/ },
  { key: "phone", re: /^(phone|tel|mobile|phone.?number)$/ },
  { key: "current_company", re: /^(org|company|employer|current.?company)$/ },
  { key: "linkedin", re: /linkedin/ },
  { key: "github", re: /github/ },
  { key: "portfolio", re: /portfolio|website/ },
  { key: "twitter", re: /twitter/ },
  { key: "location", re: /^(location|candidate.?location)$/ },
  { key: "postal_code", re: /^(zip|postal.?code|postcode)$|postal-code/ },
  { key: "resume", re: /^(resume|cv)$/ },
  { key: "cover_letter", re: /^cover.?letter$/ },
];

export interface Classification {
  key: FieldKey;
  /** 0..1 — how sure we are about the mapping. */
  confidence: number;
  /** Present for `restricted` fields. */
  why?: string;
}

export function normalizeLabel(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[*✱•:]+/g, " ")
    .replace(/\(required\)|\(optional\)|\brequired\b$/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function classifyField(input: {
  label: string;
  name?: string;
  id?: string;
  autocomplete?: string;
  type?: string;
  /** True for selects / radios / comboboxes: the options bound the answer, so long labels are safe to map. */
  choice?: boolean;
}): Classification {
  const label = normalizeLabel(input.label || "");

  if (label) {
    for (const r of RULES) {
      if (r.re.test(label) && !(r.not && r.not.test(label))) {
        // Long labels that merely mention a keyword ("Why do you want to work
        // at a company in the education sector?") are employer questions, not
        // profile fields. Sensitive rules are exempt: those questions are
        // usually long sentences.
        if (!input.choice && !SENSITIVE_KEYS.has(r.key) && r.key !== "how_heard" && r.key !== "start_date" && label.length > 70) break;
        return { key: r.key, confidence: 0.9, why: r.why };
      }
    }
  }

  const attrs = [input.autocomplete, input.name, input.id]
    .filter(Boolean)
    .map((a) => a!.toLowerCase());
  for (const a of attrs) {
    for (const r of ATTR_RULES) {
      if (r.re.test(a)) return { key: r.key, confidence: label ? 0.6 : 0.75 };
    }
  }

  if (input.type === "email") return { key: "email", confidence: 0.8 };
  if (input.type === "tel") return { key: "phone", confidence: 0.8 };

  return { key: "custom", confidence: label ? 0.5 : 0.1 };
}

/**
 * Some forms label a sensitive group generically ("Please check one of the
 * boxes below") and carry the meaning in the options. Only sensitive keys are
 * inferred this way, so the worst case is "we ask you" rather than "we guess".
 */
export function classifyByOptions(options: string[]): FieldKey | null {
  if (options.length < 2) return null;
  const all = options.join(" | ").toLowerCase();
  const share = (re: RegExp) => options.filter((o) => re.test(o.toLowerCase())).length / options.length;
  if (options.length >= 3 && options.some((o) => /^(u\.?s\.?|united states) citizen/i.test(o.trim()))) return "us_citizen";
  if (options.every((o) => /consent/i.test(o)) && /text messages?|sms/i.test(all)) return "marketing_consent";
  if (share(/disabilit/) >= 0.5) return "disability";
  if (share(/veteran/) >= 0.5) return "veteran";
  if (/\bmale\b/.test(all) && /\bfemale\b/.test(all)) return "gender";
  if (/asian/.test(all) && /white/.test(all) && /black|african/.test(all)) return "race";
  return null;
}

export const KEY_LABELS: Record<FieldKey, string> = {
  first_name: "First name", last_name: "Last name", full_name: "Full name",
  preferred_name: "Preferred name", pronouns: "Pronouns", email: "Email", phone: "Phone", phone_country: "Phone country code",
  address: "Address", city: "City", state: "State / region", postal_code: "Postal code",
  country: "Country", location: "Location", linkedin: "LinkedIn", github: "GitHub",
  portfolio: "Website", twitter: "Twitter / X", current_company: "Current company",
  current_title: "Current title", years_experience: "Years of experience", school: "School",
  degree: "Degree", field_of_study: "Field of study", graduation_date: "Graduation date",
  gpa: "GPA", resume: "Resume", cover_letter: "Cover letter", salary: "Salary expectation",
  start_date: "Start date", notice_period: "Notice period", how_heard: "How you heard",
  relocate: "Relocation", work_authorization: "Work authorization", sponsorship: "Sponsorship",
  over_18: "Age confirmation", gender: "Gender", race: "Race / ethnicity",
  hispanic: "Hispanic / Latino", veteran: "Veteran status", disability: "Disability status",
  restricted: "Sensitive question", custom: "Employer question", phone_type: "Phone type", today: "Today's date",
  us_citizen: "U.S. citizenship", previous_employee: "Previously employed here", employee_relations: "Relatives at the company",
  marketing_consent: "Marketing messages", onsite: "On-site / hybrid work", was_referred: "Referred", referral_name: "Referred by",
  acknowledgement: "Acknowledgement",
  exp_title: "Job title", exp_company: "Company", exp_location: "Job location", exp_start: "Start date",
  exp_end: "End date", exp_current: "Current role", exp_description: "Role description",
  edu_school: "School", edu_degree: "Degree", edu_field: "Field of study", edu_gpa: "GPA",
  edu_start: "Start year", edu_end: "End year",
};

export type SectionKind = "experience" | "education";

/** Which repeating block does a section heading ("Work Experience 2") describe? */
export function sectionKind(heading: string): SectionKind | null {
  const h = normalizeLabel(heading);
  if (/work experience|employment|professional experience|work history|^experience\b|job history/.test(h)) return "experience";
  if (/education|academic|school/.test(h)) return "education";
  return null;
}

const SECTION_RULES: Record<SectionKind, Array<{ key: FieldKey; re: RegExp }>> = {
  experience: [
    { key: "exp_current", re: /current(ly)? (work|employ)|i (currently )?work here|(current|present) (job|position|role|employer)|still (work|employ)/ },
    { key: "exp_title", re: /job title|\btitle\b|position|\brole\b(?! description)/ },
    { key: "exp_company", re: /company|employer|organi[sz]ation/ },
    { key: "exp_location", re: /location|city/ },
    { key: "exp_start", re: /^from\b|start/ },
    { key: "exp_end", re: /^to\b|end/ },
    { key: "exp_description", re: /description|responsibilit|duties|summary|accomplishment/ },
  ],
  education: [
    { key: "edu_school", re: /school|university|college|institution/ },
    { key: "edu_degree", re: /degree|qualification|level/ },
    { key: "edu_field", re: /field of study|major|discipline|area of study|concentration/ },
    { key: "edu_gpa", re: /gpa|g\.p\.a|grade|overall result/ },
    { key: "edu_start", re: /^from\b|start|first year/ },
    { key: "edu_end", re: /^to\b|end|graduat|last year/ },
  ],
};

export function classifySectionField(kind: SectionKind, label: string): FieldKey | null {
  const l = normalizeLabel(label);
  for (const r of SECTION_RULES[kind]) if (r.re.test(l)) return r.key;
  return null;
}
