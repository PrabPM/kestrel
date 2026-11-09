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
  | "salary" | "start_date" | "notice_period" | "how_heard" | "relocate" | "relocation_assistance" | "phone_type" | "today"
  // sensitive, answered from the profile only
  | "work_authorization" | "sponsorship" | "over_18" | "us_citizen" | "us_person" | "student_visa" | "immigration_pending" | "work_permit_kind" | "discharged" | "confidentiality" | "arbitration" | "ai_screening" | "ai_policy" | "drivers_license" | "sanctions" | "prefix" | "clearance" | "clearance_willing" | "citizenship" | "other_citizenship"
  | "gender" | "race" | "hispanic" | "veteran" | "disability" | "lgbtq" | "transgender" | "orientation" | "age" | "demographic_other"
  // legal questions a candidate may answer once, in their profile; never answered otherwise
  | "non_compete" | "background_check" | "conviction" | "conflict_of_interest" | "government_employee" | "regulatory_history"
  // standing answers, also profile-only
  | "acknowledgement" | "previous_employee" | "employee_relations" | "marketing_consent" | "onsite" | "remote" | "was_referred" | "referral_name"
  // sensitive, never filled by Kestrel
  | "restricted"
  // repeating blocks (Workday "My Experience", iCIMS, Taleo...) — indexed by section
  | "exp_title" | "exp_company" | "exp_location" | "exp_start" | "exp_end" | "exp_current" | "exp_description"
  | "edu_school" | "edu_degree" | "edu_field" | "edu_gpa" | "edu_start" | "edu_end"
  // free-form employer question
  | "custom";

/** Keys whose value comes only from an explicit user answer in the profile. */
export const SENSITIVE_KEYS: ReadonlySet<FieldKey> = new Set([
  "work_authorization", "sponsorship", "over_18", "us_citizen", "us_person", "student_visa", "immigration_pending", "work_permit_kind", "discharged", "confidentiality", "arbitration", "ai_screening", "ai_policy", "drivers_license", "sanctions", "prefix", "clearance", "clearance_willing", "citizenship",
  "gender", "race", "hispanic", "veteran", "disability", "lgbtq", "transgender", "orientation", "age", "demographic_other",
  "non_compete", "background_check", "conviction", "conflict_of_interest", "government_employee", "regulatory_history", "other_citizenship",
  "acknowledgement", "previous_employee", "employee_relations", "marketing_consent",
  "restricted",
]);

/** A promise about AI use ("…prohibits the use of any AI tools", "do not use ChatGPT", "our AI policy"): always the candidate's to make. */
export const AI_ATTESTATION = /\b(ai|a\.i\.|artificial intelligence|chat ?gpt|llms?|generative|gen ?ai)\b.{0,160}\b(prohibit\w*|not (be )?(permitted|allowed)|(must|may|should) not (be )?use|forbid\w*|banned)|\b(prohibit\w*|not (be )?(permitted|allowed)|refrain from|do not use|without (the )?(use|help|assistance) of)\b.{0,160}\b(ai|a\.i\.|artificial intelligence|chat ?gpt|llms?|generative|gen ?ai)\b|\b(ai|artificial intelligence)( use| usage)? polic(y|ies)\b|(attest|certify|confirm|affirm)\w*.{0,80}\b(no|not|without)\b.{0,40}\b(ai|artificial intelligence|chat ?gpt)\b/;

/**
 * An AI-use rule for the candidate's own conduct in interviews (or assessments), not for the application Kestrel is filling:
 * Santander's "Candidates are prohibited from recording interviews, using AI tools (… notetaking, question-answering…)"
 * (8 Nov 2026), Resonate's "…during the interview process. Do you agree?". Kestrel takes no interview, so the promise is
 * one the candidate keeps, and theirs to give once, as a standing answer (ai_policy). One that covers the application
 * itself stays a promise Kestrel could not keep: it fills the form with software (restricted, below).
 */
const INTERVIEW_SCOPE = /\brecord(ing|ed)? (of )?(the |any |your |all )?interviews?\b|\b(during|in|throughout|for) (the |any |all |your |our )?(live |virtual |video |phone |remote )?(interviews?|interview process|assessments?)\b/;
const APPLICATION_NOW = /\b(your|this|the|my|job|an|online) application( form| process| materials)?\b|\bapplying\b|\bresum[eé]s?\b|\bcover letters?\b|\bthis form\b|\bscreening questions\b|\b(written|application) (answers?|responses?)\b|\b(complete|write|draft|answer)\w* (the |your |these |this )?(application|questions|responses|answers)\b/;
const AI_POLICY = new RegExp(`^(?=.*(?:${AI_ATTESTATION.source}))(?=.*(?:${INTERVIEW_SCOPE.source}))`);
/** Is this (lower-case) text an AI-use rule for interviews only, which the candidate's standing answer may accept? */
export function interviewAiPolicy(text: string): boolean {
  const t = text.replace(/\s+/g, " ");
  return AI_POLICY.test(t) && !APPLICATION_NOW.test(t);
}

/**
 * A restrictive-agreement question in its usual, direct form: "Are you subject to a non-compete…?", "Do you have any
 * agreements with your current or former employer that could potentially prohibit or limit your employment with BD?"
 */
const NON_COMPETE_Q = /^non[- ]?compet(e|ition)( question)?\b|(are you|do you (currently )?have|have you (signed|entered into)).{0,80}(non[- ]?compet(e|ition)|non[- ]?solicit|restrictive covenant|(employment|confidentiality|separation) agreements?.{0,80}(restrict|prevent|limit|prohibit|preclude))|(subject|bound|party) to.{0,80}(non-?compete|non-?solicit|restrictive covenants?|(employment )?agreements? .{0,60}(restrict|prevent|limit|prohibit|preclude))|(do you have|are there|are you (a )?party to) (any )?(agreements?|contracts?|obligations?|covenants?)( with [^?]{0,60}?)? (that|which) (would|could|might|may)( potentially| possibly)? (restrict|prevent|limit|prohibit|preclude)|(subject to|bound by)( or (subject to|bound by))? (any )?(covenants?|agreements?|orders?|contracts?)\b.{0,120}\b(restrict|prevent|limit|prohibit|preclude)/;
/** Worded the other way round ("confirm that you are not subject to…"): a Yes would mean the opposite. */
const NON_COMPETE_REVERSED = /\bnot (currently )?(subject|bound|party)|confirm (that )?you are not|free (of|from)/;
/** Confidentiality or non-disclosure agreements named beside it: then it is both questions at once. */
const CONFIDENTIALITY_NAMED = /confidentiality|non-?disclosure|\bnda\b|confidential (agreement|obligation|covenant)s?/;

interface Rule {
  key: FieldKey;
  re: RegExp;
  not?: RegExp;
  /** For `restricted`: a short reason shown to the user. */
  why?: string;
}

const RULES: Rule[] = [
  // ---- never filled -------------------------------------------------------
  // ---- the candidate's standing answers to legal-sounding questions (8 Nov 2026), ahead of the rules that would refuse them
  // "We use an AI feature that helps compare… opt out?" (MSK), "consenting to the use of AI for evaluating my candidacy" (ClickHouse).
  // "Consent to use of Automated Employment Decision Tools" with Opt-In / Opt-Out (Urban Outfitters' iCIMS, 8 Nov 2026):
  // the same consent under the name New York's AEDT law gives it.
  { key: "ai_screening", re: /\b(we|company|employer|team) (use|uses|may use|will use)s? (an? )?(ai|artificial intelligence)( feature| tools?| technology| technologies| system)?.{0,120}(evaluat|screen|assess|review|compar|candidac|application)|consent\w* to (the )?use of (ai|artificial intelligence)|opt[- ]?out of (the )?(use of )?(ai|artificial intelligence)|automated (employment )?decision(-making| making)? (tools?|systems?|technolog\w+)|\baedts?\b/ },
  // "Please review and acknowledge Roblox's Candidate Arbitration Agreement".
  { key: "arbitration", re: /arbitration agreement|agree(ment)? to (binding )?arbitrat|binding arbitration/ },
  // "Have you ever been (involuntarily) discharged or asked to resign from a position?" (Sysco, Travelers).
  { key: "discharged", re: /(have you|were you)( ever)?( been)?.{0,30}\b(discharged|terminated|fired|dismissed|let go)\b|\b(asked|forced|requested|required) to resign\b/, not: /if (so|yes)|please (explain|describe|provide)/ },
  // "Do you have a valid driver's license?" (Belron). Its number stays a government ID, below.
  { key: "drivers_license", re: /(valid|current|active|unrestricted) driver'?s?'? licen[sc]e|(do|will) you (have|hold|possess|maintain) (a |an )?(valid |current )?driver'?s?'? licen[sc]e/, not: /number|expir|class [a-z]\b|state of issue|issuing state/ },
  // "…any active non-compete, non-solicit, confidentiality and/or non-disclosure agreements…" (Nokia, Acxiom, Real Chemistry):
  // answered no only when the candidate has neither kind (values.ts).
  { key: "confidentiality", re: /(do you have|are you (currently )?(bound|subject|party)|have you (signed|entered)|any (active|current|existing)).{0,160}(confidential\w*|non-?disclosure|\bnda\b)/, not: /keep .{0,30}confidential|will be (kept|treated) (as )?confidential|confidential (information|manner|basis)/ },
  // An agreement that only names the number as a requirement is not asking for it: Pennant's "I agree to submit the Employment
  // Verification Form (I-9) within three business days… A valid social security number is required…" (8 Nov 2026).
  { key: "restricted", re: /social security|\bssn\b|national (id|insurance)|passport (number|no)|driver'?s? licen[sc]e (number|no)/, not: /^i (agree|acknowledge|understand|accept|certify) (to|that)\b(?!.{0,40}\b(enter|provide|type|give|disclose)\b.{0,20}\b(my|your|the) (ssn|social security))/, why: "Government ID" },
  { key: "restricted", re: /date of birth|birth ?date|\bdob\b|\bbirthday\b/, why: "Date of birth" },
  { key: "restricted", re: /(country|place|city|state|town) of (your )?birth|birth ?(country|place)|where (were|was) you born|\bborn in\b/, why: "Place of birth" },
  // An attestation about AI use is the candidate's own promise. Resonate's "…strictly prohibits the use of any AI tools…
  // do you agree?" was ticked Yes as an acknowledgement (UAT 30 Oct 2026, Ishwarya). Questions asking how they use AI are not this.
  // One about interviews only is answered from the candidate's standing answer, never otherwise (AI_POLICY above).
  { key: "ai_policy", re: AI_POLICY, not: APPLICATION_NOW }, // interviewAiPolicy(), as a rule
  { key: "restricted", re: AI_ATTESTATION, why: "AI-use attestation" },
  // High-school details are not the candidate's degrees: Palantir's "High School Name" was given Georgia Tech (UAT 30 Oct 2026).
  // "Current degree start date / end date" asked in the middle of a screening form: the word "degree" took the degree name (Jane Street, UAT 31 Oct 2026).
  { key: "restricted", re: /(current|present) (degree|program).{0,20}(start|end|begin|completion|graduation) ?(date)?|degree.{0,10}(start|end) date/, why: "Degree dates" },
  // A school-issued address she does not have (Jane Street, UAT 31 Oct 2026): her Gmail is not a university email.
  { key: "restricted", re: /(university|school|college|campus|\.edu)\s*(e-?mail|address)|(e-?mail|address).{0,15}(\.edu|university|school)/, not: /^e-?mail( address)?$/, why: "School email" },
  { key: "restricted", re: /high school (name|graduation|attended|grad\b|year|city|state|country)|(graduate|graduated|graduating) (from )?(high|secondary) school|^(your )?(high|secondary) school$|(name|year|date) of (your )?high school|high school.{0,40}(graduat\w*|year|name)|secondary school (name|graduation|attended)/, not: /diploma or (its )?equivalent|do you have (a |an )?high school/, why: "High school details" },
  // ---- legal questions with one plain meaning: answered only from what the candidate set in their profile.
  // Each rule takes the question in its usual, direct form; anything worded the other way round ("confirm
  // that you are not subject to…"), or asking for more than a yes or a no, falls through to "never filled".
  // "Are you currently in a period of Optional Practical Training (OPT)?" (Cccis, 8 Nov 2026): a student visa's work period.
  { key: "student_visa", re: /optional practical training|curricular practical training|\b(are|is) you (currently )?(in|on) (a period of |an? )?(stem[- ])?(opt|cpt)\b|\b(stem[- ])?opt (ead|period|status|work authori[sz]ation)\b|\bf-?1 (visa|status|student)\b/ },
  // "Do you have a pending or approved immigration process?" (Acxiom, 8 Nov 2026): a petition or application of the candidate's own.
  { key: "immigration_pending", re: /\b(pending|approved|open|ongoing|active|current)( or (pending|approved|open|ongoing|active|current))? (u\.?s\.? )?(immigration|green card|permanent residen\w*|visa|i-?140|i-?485|perm) (process|petition|application|case|proceeding|filing)s?\b|\bimmigration (process|petition|application|case|proceeding)s? (pending|underway|in progress)\b/, not: /if (so|yes)|please (explain|describe|provide|specify|list)|what (type|kind)|\bwhich\b|details/ },
  // "Prefix" (Wex): Mr. / Ms., filled only where a form requires it (engine), from the gender the candidate gave for that case.
  { key: "prefix", re: /^(name )?prefix$|^salutation$|^honorific$|^title \(?(mr|ms|mrs)\b/ },
  { key: "us_person", re: /\b(are|is) you (a |an )?u\.?s\.? person\b|\bu\.?s\.? persons?\b.{0,400}\?|\bu\.?s\.? persons? \(|(u\.?s\.? citizen|citizen of the united states),? (a )?(lawful )?permanent resident.{0,120}(protected individual|asylee|refugee|1324b)/, not: /\bnot (a |an )?u\.?s\.? person/ },
  // "Have you ever held a security clearance?" (NGC, 8 Nov 2026): answered from the record only as values.ts allows.
  { key: "clearance", re: /\b(have|had|did) you (ever |previously )?(held|had|been granted|been issued|possessed|hold|have)( an?| any)? (u\.?s\.? )?(government |federal |dod )?(security )?clearance\??$|(hold|have|possess|maintain)\w*.{0,30}\b(active|current|valid)\b.{0,30}(security )?clearance|\b(do|does) you (currently )?(hold|have|possess) (a|an|any) (active |current )?(u\.?s\.? )?(government |federal )?(security )?clearance\??$|(active|current) (u\.?s\.? )?(government )?security clearance\??$/, not: /eligible|able to obtain|willing|level|type|which|what|describe|list/ },
  // Willing or eligible to obtain one: a different question from holding one, and answered from its own profile field.
  { key: "clearance_willing", re: /(willing|able|eligible|prepared|open)\w*.{0,20}(to )?(obtain|get|acquire|apply for|be granted|undergo|qualify for|pursue).{0,40}(security )?clearance|eligib\w+ (for|to (obtain|hold|receive)) (a |an )?(u\.?s\.? )?(government |federal |dod )?(personnel )?(security )?clearance/, not: /\b(currently|active|do you (hold|have)|level|type|which|what|describe|list|if (so|yes|no))\b/ },
  // "Are you also a citizen of another country?" (NGC), "Do you hold dual citizenship?": from the candidate's own answer only.
  // "If you hold citizenship in a second country, please select it below. Otherwise, select None." (TRM Labs, 8 Nov 2026).
  { key: "other_citizenship", re: /\b(dual|multiple) (citizenship|nationality|citizen)s?\b|\b(also|additionally) (a )?(citizen|national)\b|\bcitizen(ship)? (of|in) (another|any other|a second|other|more than one) (country|countries|nation)|\b(citizen(ship)?|nationalit(y|ies))\b.{0,40}\b(other than|besides|in addition to|apart from) (the )?(u\.?s\.?a?\.?|united states|america)\b|\b(other|additional|second) (citizenships?|nationalit(y|ies))\b/, not: /^(if (yes|so)\b|(which|what|list|name|specify|please (state|indicate|provide|list))\b)|renounc|relinquish/ },
  { key: "citizenship", re: /^(present |current |your )?(citizenship|nationality)$|(country|countries).{0,25}(of|you (hold|have)).{0,12}citizenship|citizenship.{0,20}(country|countries)|(indicate|state|select|what is) your (nationality|citizenship)|in which country.{0,40}(citizen|citizenship)/, not: /additional|other than|dual|second|iran|cuba|syria|north korea|since obtaining|permanent residen/ },
  // BDX's "Do you have any agreements with your current or former employer that could potentially prohibit or limit your
  // employment with BD? This would include… non-compete…" asks this too (8 Nov 2026). Where the label also names
  // confidentiality or non-disclosure agreements it is both questions, answered no only when neither applies (values.ts);
  // a mention of "confidential information" alone no longer sends a plain non-compete question to "never filled" (NCR, 8 Nov 2026).
  { key: "confidentiality", re: new RegExp(`^(?=.*(?:${NON_COMPETE_Q.source}))(?=.*(?:${CONFIDENTIALITY_NAMED.source}))`), not: NON_COMPETE_REVERSED },
  { key: "non_compete", re: NON_COMPETE_Q, not: new RegExp(`${CONFIDENTIALITY_NAMED.source}|${NON_COMPETE_REVERSED.source}`) },
  // Barclays' "If your application is successful Barclays undertakes people screening…, these include; criminal records, address
  // verification…" (8 Nov 2026): consent to the screening, when the sentence that asks is a consent. Anything else it asks
  // (a disclosure) is not this. The asking sentence may follow a dash: "…employment dates and employer references — are you
  // happy to continue with your application?" (Barclays' wording, read from its page, 8 Nov 2026).
  { key: "background_check", re: /\b(people|pre-?employment|employment|background|vetting) screening\b.*(^|[.;:?!]\s*|\s[-–—]+\s*)(do you|are you|will you|would you|can you|please (confirm|indicate|acknowledge)|i)\b[^.?!]{0,60}\b(consent|agree|accept|happy|willing|prepared|understand|acknowledge|authori[sz]e|comfortable|proceed)\b[^.?!]*[.?!]?\s*$|^background (check|screen(ing)?)( (consent|authori[sz]ation|acknowledg\w*))?\s*\*?$|(willing|consent|agree|able|prepared|acknowledge|understand).{0,160}(background (check|screen|investigation)|drug (test|screen))|(background (check|screen)|drug (test|screen)).{0,160}(willing|consent|acknowledge|agree|authori[sz]e)/, not: /(have you|were you|are you|do you have)( ever)?( been)?.{0,40}(convicted|criminal (record|conviction|charges?)|felony)|pending charges/ },
  { key: "conviction", re: /(have you|were you).{0,40}(convicted|pleaded? guilty|found guilty)|(have you|were you) ever.{0,80}\b(pled guilty|pleaded guilty|no contest|nolo contendere|deferred adjudication)\b|(do you have|any).{0,40}(criminal (record|convictions?)|felony convictions?)/, not: /if (so|yes)|please (list|explain|describe)|details/ },
  // Any yes/no about a conflict of interest, however the employer words it ("Conflict of Interest Question 1: HP Policy
  // prohibits…"): the candidate's standing answer. One asking for details stays theirs.
  // GSK's "Do you have any relationships or connections with an individual, business or organization (such as a board
  // position, personal relationship, or ownership…)" asks the same without the words (8 Nov 2026).
  { key: "conflict_of_interest", re: /conflict of interest|(do you|are you).{0,120}financial interest in|(relationships?|connections?)( or (relationships?|connections?))? with (an? |any )?(individual|person|business|company|organi[sz]ation|entity)\b.{0,160}(board (position|seat|member\w*)|ownership|personal relationship)/, not: /if (so|yes)|please (list|explain|describe|provide|specify)|describe|details/ },
  // Government service, a question US employers ask for procurement and ethics rules (HP, StepStone, Skydio: 30 Oct 2026).
  // Also "Do you now have personal and substantial responsibility on behalf of a U.S. Government federal agency for a matter…"
  // (HD Supply) and "…have you been: An employee of non-U.S. government or state-owned…" (Boeing, read as a veteran question), 8 Nov 2026.
  { key: "government_employee", re: /(employed|worked|served|work(ing)?) (by|for|with|in) (the |a |any )?(u\.?s\.? |united states |federal |state |local |foreign )*(government|federal agency|government agency)|(federal|u\.?s\.?|state|local) government (employee|employment|official|service)|government employ|(congressional|government) staffer|public official|military or (a )?(federal|government)|former government official|\ban? employee of (a |an |any |the )?(non-u\.?s\.? |foreign |u\.?s\.? |united states |federal |state |local )*government\b|responsib\w+ (on behalf of|for) (a |an |any |the )?(u\.?s\.? |united states |federal |state |local )*(government|federal agency|government agency)/, not: /if (so|yes)|please (list|explain|describe|provide|specify)|which agency|what agency|describe|details/ },
  { key: "transgender", re: /transgender/ },
  { key: "orientation", re: /sexual orientation|(identify|describe) your (sexuality|orientation)/ },
  { key: "lgbtq", re: /lgbtq|2slgbtq/ },
  { key: "age", re: /\bage (range|group|bracket|band)\b|what is your (current )?age\b|how old are you/ },
  // Voluntary survey questions with no slot of their own (age band, communities): declined when the candidate declines the rest.
  { key: "demographic_other", re: /(which|what) (of the following )?communit(y|ies)|neurodiver|first[- ]generation (college|student|professional)|socio-?economic background|(are you|identify as) (a )?(parent|caregiver)\b/ },
  { key: "restricted", re: /convicted|criminal|felony|misdemeanor|background check|drug (test|screen)/, why: "Legal history" },
  // "Has the Federal Reserve Bank or any other regulatory agency prohibited you from working at any financial institution?"
  // (Santander, 8 Nov 2026), read as a school question for its "institution". A regulator's ban is the candidate's to state.
  // Answered from the candidate's own standing answer only (owner, 8 Nov 2026: "no regulatory history"); a request for details is theirs.
  { key: "regulatory_history", re: /\b(regulator(y|s)?|federal reserve|finra|\bsec\b|fdic|\bocc\b|cfpb|\bfca\b|banking (department|regulator|authority))\b.{0,120}\b(prohibit\w*|barred|banned|suspend\w*|sanction\w*|disciplin\w*|censur\w*|expelled|revok\w*)|\b(prohibit\w*|barred|banned|suspended)\b.{0,40}\bfrom (working|employment|serving|being employed)\b.{0,60}\b(financial institutions?|banks?|broker|insured depository)|\b(investigat\w*|disciplin\w*|caution\w*|censur\w*|sanction\w*|fined)\b.{0,60}\bby (a |any |the )?(financial )?(regulator(s)?|regulatory (body|bodies|authority|authorities|agency|agencies))\b/, not: /^(if (yes|so)\b|please (explain|describe|provide|give|list|detail)|provide (details|an explanation)|(explain|describe|details)\b)/ },
  { key: "restricted", re: /\b(regulator(y|s)?|federal reserve|finra|\bsec\b|fdic|\bocc\b|cfpb|\bfca\b)\b.{0,120}\b(prohibit\w*|barred|banned|suspend\w*|sanction\w*|disciplin\w*|censur\w*|investigat\w*|fined)\b/, why: "Regulatory history" },
  { key: "restricted", re: /security clearance|clearance level|export (control|regulation|licen[sc]|complian)|\bitar\b|u\.?s\.? person/, why: "Clearance / export control" },
  { key: "restricted", re: /non-?compete|non-?solicit|restrictive covenant|conflict of interest/, why: "Legal agreement" },
  { key: "restricted", re: /follow this link|db-?fiddle|hackerrank|codility|coderpad|take[- ]home|complete (the|this) (exercise|assessment|challenge|assignment)|answer the following \d+ questions|case study (below|attached)/, why: "Skills exercise — yours to do" },
  // Marketing / talent-community opt-ins are a preference, not a legal consent: answered from the profile.
  { key: "marketing_consent", re: /(receive|send (me|you)|opt(ing)?[- ]?in|contact(ed)? (me|you)|consent to).{0,80}(text messages?|sms|whatsapp|marketing|promotional|job alerts?|newsletter|recruiting (emails|messages|texts)|communications? about (other|future))|talent (community|network|pool)|(other|future) (job )?(opportunities|openings|roles)|permission to (text|sms|message) (you|me)|(use|using) my (phone|mobile|cell)( number)? .{0,60}(sms|text)|ok(ay)? to text me|text me (updates|about)|^(use|allow) (sms|text( messages?)?|texting) (for|as) (communications?|contact|updates)\b/ },
  // Acknowledgements: ticked only when the candidate has said, in their profile, that Kestrel may.
  { key: "acknowledgement", re: /\b(i|you) (agree|acknowledge|consent|certify|confirm|understand|attest|affirm|accept)\b|\bi have (read|reviewed)\b|privacy (policy|notice)|terms (of|and) (use|service|conditions)|by (checking|clicking|submitting)|electronic signature|\be?-?signature\b|^(acknowledge|confirm|agree|consent)\b|^please (acknowledge|confirm) (that )?(you|you've|you have|your understanding)\b|do you (acknowledge|agree|consent|understand)\b|^please (select|tick|check|mark) the (tick ?box|check ?box|box)( below| above)? to (continue|proceed)|\b(you )?must (agree|accept|acknowledge|consent)( to (this|these|the) [a-z ]{1,30})? (in order )?to (proceed|continue)\b/, not: /^(confirm|re-?enter|repeat|verify) (your )?(e-?mail|password|phone|mobile)|signature date|\bdate (of )?(e-?)?sign/, why: "Acknowledgement" },

  // ---- sensitive, profile-backed ------------------------------------------
  // Also asked without the word: "Will you require employer support to obtain or maintain authorization to work…?"
  // It must be caught here, before the authorization rule below reads it as "are you authorized?" and answers the opposite.
  { key: "sponsorship", re: /sponsor|(are you|do you) (currently )?(on|hold(ing)?|have) (an? |any )?(\w+[ ,/-]+){0,8}(visa|\bopt\b|\bead\b|h-?1-?b)\b(?!.{0,20}\b(number|type|category|expir))|(do|will|would) you (now or in the future |currently |ever )?(require|need) (any |a )?(work|employment) (authori[sz]ation|permit|visa)|(require|need).{0,60}(support|assistance|help).{0,80}(authori[sz]ation to work|work authori[sz]ation|employment authori[sz]ation|visa|work permit|immigration)|(obtain|maintain|extend|renew).{0,30}(authori[sz]ation to work|work authori[sz]ation|employment authori[sz]ation|visa status|work visa|work permit)|(need|require)\w* (a |an )?(work )?(visa|work permit)\b/ },
  // U.S. citizenship only. Any other country's citizenship question falls through to "restricted" below.
  { key: "us_citizen", re: /(u\.?s\.?a?\.?|united states|american) (citizen|national)|citizen(ship)? of the (u\.?s\.?a?\.?|united states)|(u\.?s\.?|united states) citizenship/, not: /renounc|relinquish|revok|give up|gave up|lost|former(ly)?|dual|other than|in addition to|another country|naturali[sz]|by birth|how (did|long)|when did|date/ },
  // "Are you legally permitted to reside and work in the United States…?" (Cambium Learning, 8 Nov 2026).
  // "I am legally authorized for employment in the United States and understand my employment will be contingent on proper
  // documentation…" with Yes / No (Northwest, 8 Nov 2026).
  // "If you are eligible, please select the status that allows you to work and live in that Country" over "I am a citizen /
  // permanent resident of the country where I plan to live/work from" and visa / sponsorship rows: read as the Country
  // box, it stopped Camunda (9 Nov 2026). Only a status, visa or permit that allows it: "does your schedule allow you to
  // work weekends?" is not this question.
  { key: "work_authorization", re: /(status|visa|permit|documentation|authori[sz]ation) (that |which )?(allows?|permits?|entitles?) you to ((live|reside) and )?work|(authori[sz]ed|eligible|legally able|legally permitted|legally allowed|allowed|legal right|right|permitted) to ((live|reside) and )?work|work authori[sz]ation|employment eligibility|eligib\w+ to work|authori[sz]ation to work|(legally |lawfully )?(eligible|authori[sz]ed|permitted) for employment/ },
  { key: "over_18", re: /(at least|over|above) (the age of )?(18|eighteen)|(18|eighteen) (years )?(of age |old )?\(?or (older|over|above)|legal (working )?age|(be|are) (18|eighteen) years (of age|old)/ },
  { key: "hispanic", re: /hispanic|latin[oax]\b|latine\b/ },
  { key: "race", re: /\brace\b|ethnic/ },
  // "What are your preferred gender pronouns?" asks for pronouns, not a gender ("Female" was typed: Brex, UAT 30 Oct 2026).
  { key: "gender", re: /\bgender\b|\bsex\b/, not: /pronoun/ },
  { key: "veteran", re: /veteran|military (service|status)|armed forces/ },
  { key: "disability", re: /disabilit/ },
  // "What degree are you currently working toward?" is not about working here (USAFacts, 8 Nov 2026): the verb ends where the word does.
  // "…or by an agency representing AlphaSense?" still asks about AlphaSense: only an agency in its own right is someone else's question.
  { key: "previous_employee", re: /(previously|ever|formerly|currently|in the past) (been )?(worked|employed|work|an employee|a contractor)\b|(former|prior) (employee|worker|contractor)|worked (for|at|with) .{0,50}(before|previously|in the past)|(are|were) you (a )?(current|former|previous|past|prior) .{0,30}employee|(have|had) (you )?(been|ever been) employed (by|with|at)/, not: /\b(for|by|with|at|of) (a |an |any |one of )?(our |its |the company's |\w+'s )?(clients?|customers?|partners?|competitors?|vendors?|suppliers?|government|public (official|office)|regulators?|agency(?! represent| acting for| on behalf)|agencies(?! represent| acting for| on behalf))\b|which country|what country|where do you|employee (id|number|#)|\bid (number|#)\b|(?<!\bif (so|yes)\b.*)e-?mail/ },
  // "Does anyone with whom you have a Personal Relationship work for BCBSAZ…?" (8 Nov 2026).
  // "Do you have a family or close personal relationship with any current Q2 employee…?" (Q2's anti-nepotism policy, 8 Nov 2026).
  { key: "employee_relations", re: /relatives?\b|family members?|related to (anyone|any|an?\b)|\b(family|close|personal|romantic|intimate)( or (close )?(personal|family|romantic|intimate))?( personal)? relationships? with (any|an?|anyone)( current| present)? .{0,30}\b(employees?|staff|workers?|team members?)\b|(spouse|partner) .{0,20}(work|employ)|(anyone|someone|any (person|individual)) with whom you have a (\w+ )?relationship (currently )?(work|works|is employed|are employed)\b/ },
  // After sponsorship / authorization on purpose: "…require sponsorship for employment visa status?" is a sponsorship question.
  { key: "restricted", re: /\bcitizen|nationality|immigration status|visa (status|type|category)|permanent resident|green card/, why: "Citizenship / immigration status" },

  // ---- documents ----------------------------------------------------------
  { key: "cover_letter", re: /cover ?letter/ },
  { key: "resume", re: /r[ée]sum[ée]|\bcv\b|curriculum vitae/ },

  // ---- links --------------------------------------------------------------
  { key: "linkedin", re: /linked ?in/ },
  // Oracle Recruiting's "Links" block, "Link 1", required at Jefferies, Hilton and Nokia (8 Nov 2026): the first link is the LinkedIn profile.
  { key: "linkedin", re: /^link ?1$/ },
  { key: "github", re: /git ?hub/ },
  { key: "twitter", re: /twitter|\bx\.com\b|\bx (profile|handle|url)|^x$/ },
  // "What is the most interesting paper or blog post you read this month?" (Netic, 9 Nov 2026) asks for reading, not a link.
  { key: "portfolio", re: /portfolio|personal (web)?site|\bwebsite\b|\bblog\b|other (link|url|website)/, not: /\b(read|reading|listen\w*|favou?rite|interesting)\b/ },

  // ---- identity -----------------------------------------------------------
  { key: "preferred_name", re: /preferred (first )?name|nickname|go(es)? by|what (would|should) (you like us|we) (to )?call you/ },
  { key: "pronouns", re: /\bpronouns?\b/ },
  // "Legal First and Last Name" is one box for the whole name, not a last-name field.
  { key: "full_name", re: /first (and|&|\/|or) last name|first,? (middle,? )?(and )?last name|full legal name/ },
  { key: "first_name", re: /first name|given name|forename|\bfname\b|first_name|firstname/ },
  { key: "last_name", re: /last name|family name|surname|\blname\b|last_name|lastname/ },
  // Someone else's address ("Capco employee email address", the referrer's, a reference's) is not the candidate's (UAT 30 Oct 2026).
  { key: "email", re: /e-?mail/, not: /\b(employee|referr\w*|referee|references?|recruiter|manager|supervisor|colleague|friend|their|his|her)('s)? (work |business |company )?e-?mail|e-?mail (address )?of (the |your )?(employee|referr\w*|reference|recruiter|manager)/ },
  // iCIMS's new-candidate profile asks for a "Login" beside "Email": the sign-in name, which its email step took from the
  // email box (named css_loginName). IDEMIA's was left for the candidate as an unknown question (8 Nov 2026).
  // CAPTRUST's iCIMS calls the same box "Username" (8 Nov 2026). Only the bare name: "GitHub username" is not this.
  { key: "email", re: /^(login|log-?in name|login id|user ?name)$/ },
  { key: "phone_type", re: /phone (device )?type|device type/ },
  // iCIMS's phone block: "Type" (Mobile / Home / Email) beside a bare "Number" (Intercontinental Exchange, 8 Nov 2026).
  { key: "phone", re: /^(phone )?number$/ },
  // The dialling prefix that sits next to a phone number ("Country Phone Code", "Country dialing code").
  { key: "phone_country", re: /country (phone |dial(l?ing)? |calling )?code|(dial(l?ing)?|calling) code|phone (country )?code|country dial(l?ing)/ },
  { key: "today", re: /^(today'?s? )?date( signed)?$|^date \(mm\/dd\/yyyy\)$|signature date|\bdate (of )?(e-?)?sign(ature|ed|ing)/ },
  { key: "phone", re: /phone|mobile|\bcell\b|telephone|contact number/, not: /country code|extension|phone type|device type|preferred (contact|method)|contact method|mobile (app|application|product|experience|game|platform|develop|design|team)|apps?\b|metrics|consent|text messages?|\bsms\b|whatsapp/ },
  { key: "full_name", re: /^(full |legal |your |candidate |applicant )*name\b|full name|legal name|^name$/, not: /company|employer|school|university|reference|recruiter|manager|referr|\brefer\b|their (full )?name|pronounc|pronunc|if different|maiden|former|previous/ },

  // ---- education ----------------------------------------------------------
  { key: "gpa", re: /\bgpa\b|\bg\.p\.a\.?|grade point/ },
  // "…verify your highest level of education completed… Please indicate your highest degree obtained. Future graduation
  // dates do not apply." (Tsys, 9 Nov 2026) asks for the degree, its rows GED to Doctorate.
  { key: "graduation_date", re: /graduat\w+ (date|year)|year of graduation|grad(uation)? year|expected graduation|when (do|did|will) you graduat/, not: /graduation dates? (do|does) not apply|completed, not attended/ },
  { key: "field_of_study", re: /field of study|\bmajor\b|discipline|area of study|concentration|course of study/ },
  // "What is your highest level of completed education?" (Gemini, 8 Nov 2026). A degree still being studied for is not the profile's.
  { key: "degree", re: /\bdegree\b|level of (completed )?education|education level|highest (level of )?(completed )?education/, not: /currently (working )?(toward|towards|pursuing|enrolled)|working toward|pursuing|in progress|anticipated|expected (to )?(graduat|complet)/ },
  { key: "school", re: /\bschool\b|university|college|institution|alma mater/, not: /high school diploma/ },

  // ---- work ---------------------------------------------------------------
  // "May we contact your current employer?" asks for leave, not for the employer's name.
  { key: "current_company", re: /(current|present|most recent|latest) (company|employer|organi[sz]ation)|current (or|\/) (previous|most recent|past|last) (company|employer)|^(company|employer|org|organi[sz]ation)( name)?$|current \(?or (most recent|previous)\)? (company|employer)/, not: /\b(contact|reach out to|call|notify|inform|tell)\b.{0,30}(current|present|most recent|latest) (company|employer)|\b(leav(e|ing)|left|notice)\b/ },
  // "How are you using AI in your current role?" asks about the job, not for its title.
  { key: "current_title", re: /(current|present|most recent|latest) (job )?(title|role|position)|current (or|\/) (previous|most recent|past|last) (job )?(title|role|position)|^(job )?title$/, not: /\b(in|within|at|during|for|about|from) (your|my|the) (current|present|most recent|latest)\b/ },
  { key: "years_experience", re: /^(total )?years of (relevant |professional |work |overall |total )?experience\??$|total years of experience|how many years of (professional |work |total |overall )experience do you have\??$/ },

  // ---- extras -------------------------------------------------------------
  { key: "salary", re: /salary|compensation|(desired|expected|target|requested) (annual |yearly |base )?pay\b|pay (expectation|requirement|range)|expected (pay|ctc|base)|\bctc\b/ },
  // "From the point of an offer, how much time would you need before you're able to start?" (Q2, 8 Nov 2026).
  { key: "notice_period", re: /notice period|how (much time|long|many (days|weeks))( would| will| do)? you (need|require)\b.{0,40}\b(start|join|begin)\b|(from|after) (the point of )?(an |the )?offer\b.{0,60}\b(time|long|weeks|days)\b.{0,40}\b(start|join|begin)\b/ },
  { key: "start_date", re: /start date|when (can|could|would) you (be able to )?start|available to start|earliest (you (can|could|would)|start|date)|date available|^available from$|available from \(?(date|when)|availability date|earliest availability/ },
  { key: "how_heard", re: /how (did )?you (first |initially |originally )?(hear|heard|find|found|learn|learned|come across)|where did you (first |initially |originally )?(hear|find|learn|see)|how (were|was) you referred|source of (application|referral)/ },
  // Before "relocate": asking for help with a move is not the same question as being willing to make one.
  // …unless the question is the willingness one and the help is only mentioned beside it: "Are you willing to relocate to the
  // posted location if you are not local? Relocation assistance is provided." was answered from "needs assistance: No" (RVO Health).
  { key: "relocation_assistance", re: /relocation (assistance|package|support|benefits?|stipend|reimbursement|allowance|expenses?|costs?|bonus|help)|(assistance|help|support|reimburse\w*|stipend|package) (with|for|in|towards?) (your |the |a )?relocat|relocat\w* .{0,40}(assistance|support|reimburs|package|stipend|be (paid|covered)|expenses)/, not: /\b(are|would|will) you (be )?(willing|open|able|prepared|interested) to (relocate|move)\b[^?]*\?(?![^?]*\b(need|require|requir\w*|want|request)\b[^?]*\?)/ },
  // Oracle's "Length of Willing to Relocate" wants a number and "Relocation Reason" words: neither is the yes / no (Photon, 8 Nov 2026).
  { key: "relocate", re: /relocat/, not: /\b(length|how long|duration|reason|why)\b/ },
  { key: "remote", re: /(willing|able|comfortable|open|prepared|interested|happy) (to work|working|in working|with working|with) (a )?(fully |100% |completely |entirely )?remote(ly)?\b|(willing|able|comfortable|open) to (a |an )?(fully )?remote (role|position|job|arrangement|work)|(work|working) remotely\?$/, not: /\b(not|outside|from (which|what|where)|where|which|state|country|location|located)\b/ },
  { key: "onsite", re: /(willing|able|comfortable|open|prepared) to (work|commute|come|be|travel) .{0,60}(on-?site|in[- ]office|in[- ]person|hybrid|the office|our office)|(work|working) (on-?site|in[- ]office|in[- ]person|hybrid|from (the|our|\S+) .{0,24}offices?)|days? (a|per|each) week (in|at|from) (the|our|an?) .{0,20}office|(be|work) in (the|our|an) office|in[- ]office (work|requirement|expectation|presence)|(being|be|working|work) on-?site .{0,40}(days?|week|headquarters|office)|requires (being |working )?(on-?site|in[- ]office|in the office)|commut/ },
  { key: "was_referred", re: /(were|are) you referred|did (someone|anyone|an? .{0,20}employee) refer|been referred|referred by (an?|someone|a current)/ },
  { key: "referral_name", re: /who referred you|referr(er|al)('s)? (full )?name|name of (the )?(person|employee) who referred|if (so|yes|referred).{0,40}(who|name)|referred by/ },

  // ---- location (last: the words are short and collide easily) ------------
  { key: "postal_code", re: /\bzip ?(code)?\b|postal ?code|post ?code/ },
  // "Current Mailing Address" (two qualifiers) was left empty (MSBA, UAT 30 Oct 2026).
  { key: "address", re: /street address|address line ?1|^address ?1$|^(your )?((home|mailing|street|current|legal|permanent|residential|physical|postal) )*address( 1)?$|address \(line 1\)|first line of (your |the )?address/, not: /e-?mail/ },
  { key: "city", re: /\bcity\b|\btown\b/, not: /city.{0,12}(state|country)|ethnicity/ },
  // "Is the position you are applying to within the state of Maryland?" is about the posting (F.N.B., 8 Nov 2026).
  { key: "state", re: /\bstate\b|province|\bregion\b/, not: /united states|statement|state of the|city.{0,12}state|country ?(\/|or) ?(region|territory)|\b(position|role|job|opening)\b.{0,60}\bstate\b/ },
  { key: "country", re: /\bcountry\b/, not: /country code|countries/ },
  { key: "location", re: /^(current |your )?location|where are (you )?(currently )?(located|based|living)|where do you (currently )?(live|reside)|city.{0,12}(state|country)|current (city|residence)|based in\b|(from )?where do you (plan|intend|expect) (on|to) work(ing)?( from)?/ },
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

/**
 * Keys that name a thing the candidate has (a country, a school, an email address). A question that
 * can only be answered yes or no is never asking for one, however many of these words it mentions:
 * "In the past 5 years, have you been employed by any government body (federal, state…)?" is not
 * asking which state the candidate lives in.
 */
const VALUE_KEYS: ReadonlySet<FieldKey> = new Set<FieldKey>([
  "country", "state", "city", "postal_code", "address", "school", "degree", "field_of_study", "gpa", "graduation_date", "email", "phone", "phone_country",
  "salary", "resume", "cover_letter", "current_company", "current_title", "linkedin", "github", "portfolio", "twitter", "first_name", "last_name", "full_name",
  "preferred_name", "citizenship", "notice_period", "years_experience", "today",
]);
/** Keys whose answer is a yes or a no: a control offering a list of countries is not asking one of these. */
const YES_NO_KEYS: ReadonlySet<FieldKey> = new Set<FieldKey>(["previous_employee", "employee_relations", "over_18", "was_referred", "us_person", "student_visa", "immigration_pending", "clearance", "clearance_willing", "remote", "non_compete", "background_check", "conviction", "conflict_of_interest", "discharged", "confidentiality", "drivers_license"]);

/** "Do you have a LinkedIn profile?": a yes / no that the link itself settles (values.ts matchOption). */
const HAS_LINK = /^(do|does) you (have|maintain|own) (a |an )?(public )?(linkedin|github|twitter|x|portfolio|personal website)( (profile|account|page|url|link))?\s*\??$/;

const WH_OPENING = /^(what|which|where|when|who|whom|whose|why|how|in (which|what)|from (which|what)|at (which|what)|to (which|what)|please (list|select|provide|specify|indicate|tell|describe|share|enter|choose|state|name|give|add|attach|upload)|list|select|provide|specify|indicate|describe|enter|name)\b/;
const AUX_QUESTION = /(^|[,.;:)]\s+|\b(and|or|so|therefore|then)\s+)(are|were|do|does|did|have|has|had|is|was|will|would|can|could|should|may|might) (you|your|we|there|this|that|it|any)\b/;

/** Is this the wording of a question that expects a yes or a no? ("Are you…", "…, have you been…") */
export function isYesNoQuestion(labelText: string): boolean {
  const l = normalizeLabel(labelText);
  return !WH_OPENING.test(l) && AUX_QUESTION.test(l);
}

/** Do these options amount to yes and no (perhaps with "not sure" or "n/a" beside them)? */
export function isYesNoOptions(options: string[]): boolean {
  const o = options.map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (o.length < 2 || o.length > 5) return false;
  const yes = o.filter((x) => /^(yes|y|true)\b/.test(x)).length;
  const no = o.filter((x) => /^(no|n|false)\b/.test(x)).length;
  return yes >= 1 && no >= 1;
}

/** The voluntary self-identification questions. */
const SURVEY_KEYS = new Set<FieldKey>(["transgender", "orientation", "lgbtq", "hispanic", "race", "gender", "veteran", "disability"]);

/**
 * A survey question often quotes the equal-opportunity statement, which names every topic ("…race, color, sex, sexual
 * orientation… protected veteran status"). The question's own topic is the one it names first: Workday's "An Armed Forces
 * Service Medal Veteran means…" was read as a question about sexual orientation (Tsys, 30 Oct 2026).
 */
function surveyTopic(label: string, matched: FieldKey): FieldKey {
  let best = matched, at = Infinity;
  for (const r of RULES) {
    if (!SURVEY_KEYS.has(r.key)) continue;
    const m = r.re.exec(label);
    if (m && m.index < at && !(r.not && r.not.test(label))) { at = m.index; best = r.key; }
  }
  return best;
}

export function classifyField(input: {
  label: string;
  name?: string;
  id?: string;
  autocomplete?: string;
  type?: string;
  /** True for selects / radios / comboboxes: the options bound the answer, so long labels are safe to map. */
  choice?: boolean;
  /** What the control offers, when that is known: it settles what kind of question this can be. */
  options?: string[];
}): Classification {
  const label = normalizeLabel(input.label || "");
  const opts = (input.options ?? []).filter((o) => o.trim());
  // A yes-or-no question: by its options when they are on the page, otherwise (a list that loads when opened) by its wording.
  const yesNo = opts.length ? isYesNoOptions(opts) : !!input.choice && isYesNoQuestion(label);
  const listed = opts.length >= 3 && !opts.some((o) => /^(yes|no|y|n|true|false)\b/i.test(o.trim()));

  if (label) {
    for (const r of RULES) {
      if (r.re.test(label) && !(r.not && r.not.test(label))) {
        // …except "Do you have a LinkedIn profile?", which the profile's link answers (CSI, 8 Nov 2026: left on both CSI forms).
        if (yesNo && VALUE_KEYS.has(r.key) && !HAS_LINK.test(label)) continue;
        // "The compensation is $30 per hour. Does this work for you?" asks yes or no about the employer's figure, in a text box:
        // a salary range typed there answers nothing (StepStone, UAT 30 Oct 2026).
        if (r.key === "salary" && isYesNoQuestion(label)) continue;
        if (listed && YES_NO_KEYS.has(r.key)) continue;
        // Long labels that merely mention a keyword ("Why do you want to work
        // at a company in the education sector?") are employer questions, not
        // profile fields. Sensitive rules are exempt: those questions are
        // usually long sentences.
        // A long label that opens with the question is still that question: "What is your preferred name/nickname? Please feel
        // free to include phonetic pronunciation" was left as a free-text one (Myriad360, UAT 30 Oct 2026).
        const opens = r.key === "preferred_name" && (r.re.exec(label)?.index ?? 99) < 30;
        if (!input.choice && !opens && !SENSITIVE_KEYS.has(r.key) && r.key !== "how_heard" && r.key !== "start_date" && r.key !== "notice_period" && r.key !== "current_company" && label.length > 70) break;
        if (SURVEY_KEYS.has(r.key)) return { key: surveyTopic(label, r.key), confidence: 0.9, why: r.why };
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
  // "Citizen or permanent resident of Cuba, Iran, North Korea, or Syria" … "None of the above" (Databricks).
  if (/none of the above/.test(all) && /\b(cuba|iran|north korea|syria|crimea)\b/.test(all)) return "sanctions";
  // "None / Public Trust / Confidential / Secret / Top Secret" (Defense Unicorns): which clearance is held.
  if (options.some((o) => /^none$/i.test(o.trim())) && options.some((o) => /\b(top secret|secret|public trust|ts\/sci)\b/i.test(o))) return "clearance";
  // "I have an active temporary work permit" / "I am authorized to work permanently in the country" (Recar, 8 Nov 2026):
  // the follow-up to a work-authorization yes, whatever its label says.
  if (options.length <= 6 && options.some((o) => /\bpermanent(ly)?\b/i.test(o)) && options.some((o) => /\btemporar|work permit|\bvisa\b|sponsor/i.test(o))) return "work_permit_kind";
  if (share(/disabilit/) >= 0.5) return "disability";
  if (share(/veteran/) >= 0.5) return "veteran";
  if (/\bmale\b/.test(all) && /\bfemale\b/.test(all)) return "gender";
  if (/asian/.test(all) && /white/.test(all) && /black|african/.test(all)) return "race";
  // "Type": Mobile / Home / Email — the kind of phone number beside it (iCIMS).
  if (options.length <= 6 && options.some((o) => /^(mobile|cell)( phone)?$/i.test(o.trim())) && options.some((o) => /^home( phone)?$/i.test(o.trim()))) return "phone_type";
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
  relocate: "Relocation", relocation_assistance: "Relocation assistance", work_authorization: "Work authorization", sponsorship: "Sponsorship",
  over_18: "Age confirmation", gender: "Gender", race: "Race / ethnicity",
  hispanic: "Hispanic / Latino", veteran: "Veteran status", disability: "Disability status",
  restricted: "Sensitive question", custom: "Employer question", phone_type: "Phone type", today: "Today's date",
  us_person: "U.S. person (export control)", student_visa: "On OPT / CPT (student visa)", immigration_pending: "Pending or approved immigration process", ai_policy: "AI-use rules for interviews", work_permit_kind: "Permanent or temporary work authorization", discharged: "Ever discharged or asked to resign", confidentiality: "Confidentiality / non-disclosure agreement", arbitration: "Arbitration agreement", ai_screening: "AI screening of the application", drivers_license: "Valid driver's license", sanctions: "Sanctioned-country ties (export control)", prefix: "Name prefix (Mr. / Ms.)", clearance: "Security clearance", clearance_willing: "Willing to obtain a clearance", remote: "Remote work", citizenship: "Citizenship", lgbtq: "LGBTQ+ self-identification", transgender: "Transgender self-identification", orientation: "Sexual orientation", age: "Age range", demographic_other: "Other voluntary self-identification",
  non_compete: "Non-compete agreement", background_check: "Background check", conviction: "Criminal history", conflict_of_interest: "Conflict of interest", government_employee: "Government employment",
  regulatory_history: "Regulatory history", other_citizenship: "Citizenship of another country",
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
  // A block is named in a few words ("Work Experience 2"). A question that only mentions employment
  // ("Are you subject to a non-compete…?", with a paragraph of policy) is not a block heading.
  if (h.length > 60 || /\?/.test(heading)) return null;
  // "Equal Employment Opportunity", "Voluntary Self-Identification": a block of the candidate's own, not of their work history.
  // Taken as one, "Select your ethnicity:" was read as a job's city (ethni-city, Acxiom, 8 Nov 2026).
  if (/equal (employment )?opportunit|\beeo\b|self[- ]?identif|voluntary|disclosure|diversity|demographic/.test(h)) return null;
  if (/work experience|employment|professional experience|work history|^experience\b|job history/.test(h)) return "experience";
  if (/education|academic|school/.test(h)) return "education";
  return null;
}

const SECTION_RULES: Record<SectionKind, Array<{ key: FieldKey; re: RegExp }>> = {
  experience: [
    { key: "exp_current", re: /current(ly)? (work|employ)|i (currently )?work here|(current|present) (job|position|role|employer)|still (work|employ)/ },
    { key: "exp_title", re: /job title|\btitle\b|position|\brole\b(?! description)/ },
    { key: "exp_company", re: /company|employer|organi[sz]ation/ },
    // Whole words: "ethnicity" holds "city", "gender" holds "end".
    { key: "exp_location", re: /location|\bcity\b/ },
    { key: "exp_start", re: /^from\b|\bstart/ },
    { key: "exp_end", re: /^to\b|\bend(ed|ing)?\b/ },
    { key: "exp_description", re: /description|responsibilit|duties|summary|accomplishment/ },
  ],
  education: [
    { key: "edu_school", re: /school|university|college|institution/ },
    { key: "edu_degree", re: /degree|qualification|level/ },
    { key: "edu_field", re: /field of study|major|discipline|area of study|concentration/ },
    { key: "edu_gpa", re: /gpa|g\.p\.a|grade|overall result/ },
    { key: "edu_start", re: /^from\b|\bstart|first year/ },
    { key: "edu_end", re: /^to\b|\bend(ed|ing)?\b|graduat|last year/ },
  ],
};

export function classifySectionField(kind: SectionKind, label: string): FieldKey | null {
  const l = normalizeLabel(label);
  for (const r of SECTION_RULES[kind]) if (r.re.test(l)) return r.key;
  return null;
}
